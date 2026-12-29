import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { HTTP_STATUS } from '../../constants';
import { asyncHandler } from '../common/middleware/async.handler';
import { ApiError } from '../common/middleware/error.middleware';
import { initPayStationPayment } from '../common/utils/paystation';
import { initSslPayment } from '../common/utils/sslcommerz';
import { GATEWAYS, GatewayKey } from './payment-gateway.model';
import { paymentGatewayService } from './payment-gateway.service';

export class PaymentGatewayController {
  /** Gateways a donor can choose from */
  listPublic = asyncHandler(async (_req: Request, res: Response) => {
    res.status(HTTP_STATUS.OK).json({ success: true, data: await paymentGatewayService.listPublic() });
  });

  list = asyncHandler(async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(HTTP_STATUS.OK).json({ success: true, data: await paymentGatewayService.listForAdmin() });
  });

  update = asyncHandler(async (req: Request, res: Response) => {
    const data = await paymentGatewayService.update(req.params.key as GatewayKey, req.body, req.user?.id);
    res.status(HTTP_STATUS.OK).json({ success: true, data });
  });

  /**
   * Check the saved credentials by opening a 10 BDT checkout session that nobody pays.
   */
  test = asyncHandler(async (req: Request, res: Response) => {
    const credentials = await paymentGatewayService.getCredentials(req.params.key as GatewayKey);
    if (!credentials) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Save the store / merchant ID and password first');
    }
    const order = {
      tranId: `test${new mongoose.Types.ObjectId().toString()}`,
      amount: 10,
      name: 'Connection test',
      product: 'Connection test',
    };
    if (credentials.key === GATEWAYS.PAYSTATION) {
      await initPayStationPayment(credentials, order);
    } else {
      await initSslPayment(credentials, { ...order, category: 'Donation', module: 'donations' });
    }
    res.status(HTTP_STATUS.OK).json({
      success: true,
      message: `Connected in ${credentials.isLive ? 'live' : 'sandbox'} mode`,
    });
  });
}

export const paymentGatewayController = new PaymentGatewayController();
