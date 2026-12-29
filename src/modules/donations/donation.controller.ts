import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { donationService } from './donation.service';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { DonationStatus, DonationPurpose, DONATION_STATUS, Donation } from './donation.model';
import { ApiError } from '../common/middleware/error.middleware';
import { config } from '../../config';
import { logger } from '../common/utils/logger';
import { getPayStationStatus, initPayStationPayment, PayStationStatus } from '../common/utils/paystation';
import { initSslPayment, paymentMatches, redirectPage, validateSslPayment } from '../common/utils/sslcommerz';
import { GATEWAYS, GatewayKey } from '../payment-gateways/payment-gateway.model';
import { paymentGatewayService } from '../payment-gateways/payment-gateway.service';

type CallbackOutcome = 'success' | 'fail' | 'cancel';

const pickTranId = (req: Request): string | undefined => {
  const value = req.body?.tran_id ?? req.query?.tran_id;
  return typeof value === 'string' && value.length <= 100 ? value : undefined;
};

const pickInvoice = (req: Request): string | undefined => {
  const value = req.body?.invoice_number ?? req.query?.invoice_number;
  return typeof value === 'string' && value.length <= 100 ? value : undefined;
};

export class DonationController {
  /**
   * Confirm a donation as completed after verifying it with SSLCommerz
   * (validated status, same tran_id, same amount and currency). Idempotent.
   */
  private async confirmDonation(tranId: string, valId: string | undefined): Promise<boolean> {
    const donation = await Donation.findOne({ tran_id: tranId, gateway: { $ne: GATEWAYS.PAYSTATION } });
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
    if (typeof data.bank_tran_id === 'string') donation.gatewayTrxId = data.bank_tran_id;
    if (typeof data.card_type === 'string') donation.gatewayMethod = data.card_type;
    await donation.save();
    void donationService.ensureDonorAccount(donation);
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

  /**
   * Settle a PayStation donation from PayStation's own status API.
   * Idempotent, and never downgrades a completed donation.
   */
  private async settlePayStation(tranId: string): Promise<PayStationStatus['state']> {
    const donation = await Donation.findOne({ tran_id: tranId, gateway: GATEWAYS.PAYSTATION });
    if (!donation) {
      logger.warn(`PayStation callback for unknown invoice ${tranId}`);
      return 'failed';
    }
    if (donation.status === DONATION_STATUS.COMPLETED) return 'success';

    const credentials = await paymentGatewayService.getCredentials(GATEWAYS.PAYSTATION);
    if (!credentials) return 'unknown';

    const result = await getPayStationStatus(credentials, tranId);
    if (result.state === 'success') {
      // The paid amount can be higher when the donor also pays the gateway fee, never lower
      if (!(Number(result.amount) >= donation.amount)) {
        logger.error(`Donation ${tranId}: PayStation amount ${result.amount} is below ${donation.amount}`);
        return 'failed';
      }
      donation.status = DONATION_STATUS.COMPLETED;
      donation.gatewayTrxId = result.trxId;
      donation.gatewayMethod = result.method;
      await donation.save();
      void donationService.ensureDonorAccount(donation);
    } else if (result.state === 'failed') {
      await this.failDonation(tranId);
    }
    return result.state;
  }

  /** ------------------ CREATE DONATION + CHECKOUT SESSION ------------------ **/
  createDonation = asyncHandler(async (req: Request, res: Response) => {
    const { purpose, contact, amount, name, behalf } = req.body;
    const gateway: GatewayKey = req.body.gateway || GATEWAYS.SSLCOMMERZ;

    const credentials = await paymentGatewayService.requireEnabled(gateway);
    const tran_id = new mongoose.Types.ObjectId().toString();
    const order = { tranId: tran_id, amount, contact, name, product: purpose };

    const url =
      gateway === GATEWAYS.PAYSTATION
        ? await initPayStationPayment(credentials, order)
        : await initSslPayment(credentials, { ...order, module: 'donations', category: 'Donation' });

    const donation = await donationService.createDonation({
      purpose,
      contact,
      amount,
      name,
      behalf,
      tran_id,
      gateway,
      isTest: !credentials.isLive,
    });

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      data: {
        id: donation.id,
        url,
      },
    });
  });

  /** ------------------ PAYSTATION ------------------ **/
  /** The donor's browser returns here after checkout. Its parameters are not trusted. */
  payStationCallback = asyncHandler(async (req: Request, res: Response) => {
    const frontend = config.urls.frontend;
    const tranId = pickInvoice(req);
    if (!tranId) return res.redirect(303, `${frontend}/payment/fail`);

    let state: PayStationStatus['state'] = 'unknown';
    try {
      state = await this.settlePayStation(tranId);
    } catch (err) {
      logger.error('PayStation callback error', err instanceof Error ? err.message : err);
    }
    if (state === 'success') {
      return res.redirect(303, `${frontend}/payment/success?tran_id=${encodeURIComponent(tranId)}`);
    }
    // PayStation has no final answer yet: use its hint only to choose which page to show
    const hint = String(req.query?.status ?? req.body?.status ?? '').toLowerCase();
    if (hint.startsWith('cancel')) return res.redirect(303, `${frontend}/payment/unsuccessfull`);
    if (state === 'failed' || hint.startsWith('fail')) return res.redirect(303, `${frontend}/payment/fail`);
    return res.redirect(303, `${frontend}/payment/fail?status=pending&tran_id=${encodeURIComponent(tranId)}`);
  });

  /**
   * PayStation IPN (server-to-server, successful payments only). It is unsigned, so it only
   * triggers a status lookup. A non-2xx answer makes PayStation retry.
   */
  payStationIpn = asyncHandler(async (req: Request, res: Response) => {
    const tranId = pickInvoice(req);
    if (!tranId) return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false });
    const state = await this.settlePayStation(tranId);
    const retry = state === 'unknown' || state === 'pending';
    return res.status(retry ? 503 : HTTP_STATUS.OK).json({ success: state === 'success' });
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

    // Always filter by status 'completed'
    const filters = {
      status: DONATION_STATUS.COMPLETED as DonationStatus,
      ...(tran_id && { tran_id }),
      ...(purpose && { purpose }),
      ...(contact && { contact }),
      ...(startDate && !Number.isNaN(startDate.getTime()) && { startDate }),
      ...(endDate && !Number.isNaN(endDate.getTime()) && { endDate }),
    };

    const result = await donationService.getAllDonations(filters, { page, limit });
    const totalDonationAmount = await donationService.getTotalDonationAmount(filters);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.data,
      pagination: result.pagination,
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
