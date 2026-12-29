import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { donationService } from './donation.service';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { DonationStatus, DonationPurpose, DONATION_STATUS, Donation } from './donation.model';
import { ApiError } from '../common/middleware/error.middleware';
import { config } from '../../config';
import { logger } from '../common/utils/logger';
import {
  paymentMatches,
  redirectPage,
  sslCallbackUrls,
  validateSslPayment,
} from '../common/utils/sslcommerz';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SSLCommerzPayment = require('sslcommerz-lts');

type CallbackOutcome = 'success' | 'fail' | 'cancel';

const pickTranId = (req: Request): string | undefined => {
  const value = req.body?.tran_id ?? req.query?.tran_id;
  return typeof value === 'string' && value.length <= 100 ? value : undefined;
};

export class DonationController {
  /**
   * Confirm a donation as completed after verifying it with SSLCommerz
   * (validated status, same tran_id, same amount and currency). Idempotent.
   */
  private async confirmDonation(tranId: string, valId: string | undefined): Promise<boolean> {
    const donation = await Donation.findOne({ tran_id: tranId });
    if (!donation) {
      logger.warn(`Donation callback for unknown tran_id ${tranId}`);
      return false;
    }
    if (donation.status === DONATION_STATUS.COMPLETED) {
      return true;
    }
    const data = await validateSslPayment(valId);
    if (!data || !paymentMatches(data, { tranId, amount: donation.amount })) {
      logger.warn(`Donation ${tranId}: payment could not be validated or amount mismatch`);
      return false;
    }
    donation.status = DONATION_STATUS.COMPLETED;
    await donation.save();
    return true;
  }

  /**
   * Mark a still-pending donation as failed. A completed donation is never downgraded.
   */
  private async failDonation(tranId: string): Promise<void> {
    await Donation.updateOne(
      { tran_id: tranId, status: DONATION_STATUS.PENDING },
      { status: DONATION_STATUS.FAILED }
    );
  }

  /** ------------------ CREATE DONATION + SSLCOMMERZ SESSION ------------------ **/
  createDonation = asyncHandler(async (req: Request, res: Response) => {
    const { purpose, contact, amount, name, behalf } = req.body;

    if (!contact || !amount) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Contact and amount are required');
    }

    const tran_id = new mongoose.Types.ObjectId().toString();

    const sslData = {
      total_amount: amount,
      currency: 'BDT',
      tran_id,
      ...sslCallbackUrls('donations'),
      cus_name: name || 'Donor',
      cus_email: contact,
      cus_add1: 'Dhaka',
      cus_city: 'Dhaka',
      cus_country: 'Bangladesh',
      cus_phone: contact,
      shipping_method: 'NO',
      product_name: purpose || 'Donation',
      product_category: 'Donation',
      product_profile: 'non-physical',
    };

    const sslcz = new SSLCommerzPayment(
      config.sslcommerz.storeId,
      config.sslcommerz.storePassword,
      config.sslcommerz.isLive
    );

    let apiResponse: { status?: string; failedreason?: string; GatewayPageURL?: string };
    try {
      apiResponse = await sslcz.init(sslData);
    } catch (err) {
      logger.error('SSLCommerz init error', err instanceof Error ? err.message : err);
      throw new ApiError(HTTP_STATUS.INTERNAL_ERROR, 'Payment gateway initialization failed');
    }

    if (apiResponse?.status === 'FAILED' || apiResponse?.failedreason || !apiResponse?.GatewayPageURL) {
      logger.error('SSLCommerz init failed', apiResponse?.failedreason);
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Payment gateway initialization failed');
    }

    const donation = await donationService.createDonation({
      purpose,
      contact,
      amount,
      name,
      behalf,
      tran_id,
    });

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      data: {
        id: donation.id,
        url: apiResponse.GatewayPageURL,
      },
    });
  });

  /** ------------------ SSLCOMMERZ BROWSER CALLBACKS ------------------ **/
  private handleCallback = (outcome: CallbackOutcome) =>
    asyncHandler(async (req: Request, res: Response) => {
      const tranId = pickTranId(req);
      const frontend = config.urls.frontend;
      let target = `${frontend}/payment/unsuccessfull`;
      let title = 'Payment cancelled';

      if (tranId) {
        try {
          if (outcome === 'success') {
            const ok = await this.confirmDonation(tranId, req.body?.val_id);
            if (ok) {
              target = `${frontend}/payment/success?tran_id=${encodeURIComponent(tranId)}`;
              title = 'Payment successful';
            } else {
              target = `${frontend}/payment/fail`;
              title = 'Payment could not be verified';
            }
          } else {
            await this.failDonation(tranId);
            if (outcome === 'fail') {
              target = `${frontend}/payment/fail`;
              title = 'Payment failed';
            }
          }
        } catch (err) {
          logger.error('Donation callback error', err instanceof Error ? err.message : err);
          target = `${frontend}/payment/fail`;
          title = 'Payment failed';
        }
      } else if (outcome !== 'cancel') {
        target = `${frontend}/payment/fail`;
        title = 'Payment failed';
      }

      // Always send the user back to the site (never leave them on a JSON error)
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(HTTP_STATUS.OK).send(redirectPage(target, title));
    });

  sslSuccess = this.handleCallback('success');
  sslFail = this.handleCallback('fail');
  sslCancel = this.handleCallback('cancel');

  /**
   * SSLCommerz IPN (server-to-server). Confirms the payment even if the user
   * closed the browser before being redirected.
   */
  sslIpn = asyncHandler(async (req: Request, res: Response) => {
    const tranId = pickTranId(req);
    const status = String(req.body?.status || '').toUpperCase();
    if (!tranId) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false });
    }
    if (status === 'VALID' || status === 'VALIDATED') {
      const ok = await this.confirmDonation(tranId, req.body?.val_id);
      return res.status(HTTP_STATUS.OK).json({ success: ok });
    }
    if (status === 'FAILED' || status === 'CANCELLED' || status === 'EXPIRED') {
      await this.failDonation(tranId);
    }
    return res.status(HTTP_STATUS.OK).json({ success: true });
  });

  /** ------------------ ADMIN FUNCTIONS BELOW ------------------ **/
  getAllDonations = asyncHandler(async (req: Request, res: Response) => {
    const page = req.query.page ? parseInt(req.query.page as string, 10) || 1 : 1;
    const limit = req.query.limit ? Math.min(parseInt(req.query.limit as string, 10) || 10, 100) : 10;
    const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);
    const tran_id = str(req.query.tran_id);
    const purpose = str(req.query.purpose) as DonationPurpose | undefined;
    const contact = str(req.query.contact);
    const startDate = str(req.query.startDate) ? new Date(req.query.startDate as string) : undefined;
    const endDate = str(req.query.endDate) ? new Date(req.query.endDate as string) : undefined;

    // Completed donations only, unless another status (or "all") is asked for
    const requested = str(req.query.status);
    const isStatus = (v?: string): v is DonationStatus =>
      Object.values<string>(DONATION_STATUS).includes(v ?? '');
    if (requested && requested !== 'all' && !isStatus(requested)) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'status must be completed, pending, failed or all');
    }
    const status = isStatus(requested) ? requested : requested === 'all' ? undefined : DONATION_STATUS.COMPLETED;
    const search = str(req.query.search)?.trim();

    const filters = {
      ...(search && { search }),
      ...(tran_id && { tran_id }),
      ...(purpose && { purpose }),
      ...(contact && { contact }),
      ...(startDate && !Number.isNaN(startDate.getTime()) && { startDate }),
      ...(endDate && !Number.isNaN(endDate.getTime()) && { endDate }),
    };

    const [result, statusCounts, totalDonationAmount] = await Promise.all([
      donationService.getAllDonations({ ...filters, status }, { page, limit }),
      donationService.countByStatus(filters),
      // Money received: pending and failed donations never count
      donationService.getTotalDonationAmount({ ...filters, status: DONATION_STATUS.COMPLETED }),
    ]);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.data,
      pagination: result.pagination,
      statusCounts,
      totalDonationAmount,
    });
  });

  getDonationById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const donation = await donationService.getDonationById(id);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: donation,
    });
  });

  getMyDonations = asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) {
      throw new ApiError(HTTP_STATUS.UNAUTHORIZED, 'Not authenticated');
    }

    const contacts: string[] = [];
    if (req.user.email) contacts.push(req.user.email);
    if (req.user.phone) contacts.push(req.user.phone);

    const filtered = await donationService.getDonationsByContacts(contacts);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: filtered,
    });
  });
}

export const donationController = new DonationController();
