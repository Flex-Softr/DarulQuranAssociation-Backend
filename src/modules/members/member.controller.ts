import { Request, Response } from 'express';
import { memberService } from './member.service';
import { asyncHandler } from '../common/middleware/async.handler';
import { HTTP_STATUS } from '../../constants';
import { ApiError } from '../common/middleware/error.middleware';
import {
  deleteUploadedFile,
  getPrivateDocumentUrl,
  privateUploadDir,
  resolveUploadPath,
} from '../uploads/upload.middleware';
import { ensureFileOnDisk } from '../uploads/file-store';
import { redirectPage, sslCallbackUrls } from '../common/utils/sslcommerz';
import { config } from '../../config';
import { GetMemberApplicationsQueryInput } from './member.schema';
import { logger } from '../common/utils/logger';
const SSLCommerzPayment = require("sslcommerz-lts");
import mongoose from 'mongoose';
import { MemberPaymentStatus } from './member.model';


const pickTranId = (req: Request): string | undefined => {
  const value = req.body?.tran_id ?? req.query?.tran_id;
  return typeof value === 'string' && value.length <= 100 ? value : undefined;
};

type CallbackOutcome = 'success' | 'fail' | 'cancel';

export class MemberController {
  getMemberApplications = asyncHandler(async (req: Request, res: Response) => {
    const query = req.query as GetMemberApplicationsQueryInput;
    const result = await memberService.getMemberApplications(
      {
        applicationStatus: query.status,
       // paymentStatus: query.paymentStatus as MemberPaymentStatus,
       paymentStatus: query.paymentStatus !== "cancel" ? query.paymentStatus : undefined,
        type: query.type,
        searchTerm: query.searchTerm,
      },
      {
        page: query.page,
        limit: query.limit,
      }
    );

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.data,
      pagination: result.pagination,
    });
  });

  getMemberApplicationById = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const application = await memberService.getMemberApplicationById(id);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: application,
    });
  });

  initiatePayment = asyncHandler(async (req: Request, res: Response) => {
    const { amount, name, mobile, type } = req.body;

    if (!name || !mobile || !amount) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'name, mobile, and amount are required');
    }

    const tran_id = new mongoose.Types.ObjectId().toString();

    const sslData = {
      total_amount: amount,
      currency: 'BDT',
      tran_id,
      ...sslCallbackUrls('members'),
      cus_name: name,
      cus_email: req.body.email || mobile,
      cus_add1: 'Dhaka',
      cus_city: 'Dhaka',
      cus_country: 'Bangladesh',
      cus_phone: mobile,
      shipping_method: 'NO',
      product_name: type,
      product_category: 'Membership',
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

    await memberService.initiateOnlinePayment({
      ...req.body,
      paymentMethod: 'online',
      tran_id,
    });

    return res.status(HTTP_STATUS.OK).json({
      success: true,
      data: {
        url: apiResponse.GatewayPageURL,
      },
    });
  });

  /** ------------------ SSLCOMMERZ BROWSER CALLBACKS ------------------ **/
  private handleCallback = (outcome: CallbackOutcome) =>
    asyncHandler(async (req: Request, res: Response) => {
      const tranId = pickTranId(req);
      const frontend = config.urls.frontend;
      let target = `${frontend}/payment/member-failed`;
      let title = outcome === 'cancel' ? 'Payment cancelled' : 'Payment failed';

      if (tranId) {
        try {
          if (outcome === 'success') {
            const valId = typeof req.body?.val_id === 'string' ? req.body.val_id : undefined;
            const ok = await memberService.confirmOnlinePayment(tranId, valId);
            if (ok) {
              const qs = new URLSearchParams({ tran_id: tranId, status: 'VALID', ...(valId ? { val_id: valId } : {}) });
              target = `${frontend}/payment/member-success?${qs.toString()}`;
              title = 'Payment successful';
            } else {
              title = 'Payment could not be verified';
            }
          } else {
            await memberService.markOnlinePaymentUnsuccessful(tranId, outcome === 'cancel' ? 'cancel' : 'failed');
          }
        } catch (err) {
          logger.error('Member payment callback error', err instanceof Error ? err.message : err);
        }
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(HTTP_STATUS.OK).send(redirectPage(target, title));
    });

  sslSuccess = this.handleCallback('success');
  sslFail = this.handleCallback('fail');
  sslCancel = this.handleCallback('cancel');

  /**
   * SSLCommerz IPN (server-to-server)
   */
  sslIpn = asyncHandler(async (req: Request, res: Response) => {
    const tranId = pickTranId(req);
    const status = String(req.body?.status || '').toUpperCase();
    if (!tranId) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false });
    }
    if (status === 'VALID' || status === 'VALIDATED') {
      const ok = await memberService.confirmOnlinePayment(tranId, req.body?.val_id);
      return res.status(HTTP_STATUS.OK).json({ success: ok });
    }
    if (status === 'FAILED' || status === 'EXPIRED') {
      await memberService.markOnlinePaymentUnsuccessful(tranId, 'failed');
    } else if (status === 'CANCELLED') {
      await memberService.markOnlinePaymentUnsuccessful(tranId, 'cancel');
    }
    return res.status(HTTP_STATUS.OK).json({ success: true });
  });

  /**
   * Serve a private payment document (admin only)
   */
  getPaymentDocument = asyncHandler(async (req: Request, res: Response) => {
    const filePath = resolveUploadPath(req.params.filename, privateUploadDir);
    if (!filePath || !(await ensureFileOnDisk(filePath))) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Document not found');
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    return res.sendFile(filePath);
  });

  completePayment = asyncHandler(async (req: Request, res: Response) => {
    const application = await memberService.completeOnlinePayment(req.body);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: {
        id: application.id,
        type: application.type,
        status: application.applicationStatus,
        transactionId: application.transactionId,
      },
      message: 'Member application submitted successfully',
    });
  });

  submitApplication = asyncHandler(async (req: Request, res: Response) => {
    const paymentDocument = req.file as Express.Multer.File | undefined;

    if (!paymentDocument) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Payment document is required');
    }

    const paymentDocumentUrl = getPrivateDocumentUrl(paymentDocument.filename);

    const application = await memberService.submitBankApplication(req.body, paymentDocumentUrl);

    res.status(HTTP_STATUS.CREATED).json({
      success: true,
      data: {
        id: application.id,
        type: application.type,
        status: application.applicationStatus,
        paymentMethod: application.paymentMethod,
      },
      message: 'Application submitted successfully',
    });
  });

  updateMemberApplicationStatus = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const { status } = req.body;
 //   console.log("req.body", req.params);
    const application = await memberService.updateMemberApplicationStatus(id, status);

    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: application,
      message: 'Application status updated successfully',
    });
  });
  updateMemberApplicationPaymentStatus = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
  //  console.log("req.body", req.params);
    const { paymentStatus } = req.body;
 //   console.log("id", req.body);
 //   console.log("paymentStatus", paymentStatus);
    const application = await memberService.updateMemberApplicationPaymentStatus(id, paymentStatus);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: application,
      message: 'Application payment status updated successfully',
    });
  });

  deleteMemberApplication = asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;

    const application = await memberService.deleteMemberApplication(id);

    if (application.paymentDocumentUrl) {
      const isPrivate = application.paymentDocumentUrl.includes('/members/documents/');
      deleteUploadedFile(application.paymentDocumentUrl, isPrivate ? privateUploadDir : undefined);
    }

    res.status(HTTP_STATUS.OK).json({
      success: true,
      message: 'Member application deleted successfully',
    });
  });
}

export const memberController = new MemberController();


