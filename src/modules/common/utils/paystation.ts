import axios from 'axios';
import { config } from '../../../config';
import { HTTP_STATUS } from '../../../constants';
import type { GatewayCredentials } from '../../payment-gateways/payment-gateway.service';
import { ApiError } from '../middleware/error.middleware';
import { customerContact } from './customer-contact';
import { logger } from './logger';

/** Docs: https://paystation.com.bd/documentation */
const baseUrl = (isLive: boolean) =>
  isLive ? 'https://api.paystation.com.bd' : 'https://sandbox.paystation.com.bd';

export const initPayStationPayment = async (
  credentials: GatewayCredentials,
  order: { tranId: string; amount: number; contact?: string; name?: string; product?: string }
): Promise<string> => {
  const customer = customerContact(order.contact);
  const body = new URLSearchParams({
    merchantId: credentials.merchantId,
    password: credentials.password,
    invoice_number: order.tranId,
    currency: 'BDT',
    payment_amount: String(order.amount),
    pay_with_charge: credentials.payWithCharge ? '1' : '0',
    reference: order.product || 'Donation',
    cust_name: order.name || 'Donor',
    cust_phone: customer.phone,
    cust_email: customer.email,
    cust_address: 'Dhaka',
    checkout_items: order.product || 'Donation',
    callback_url: `${config.urls.backend}/api/v1/donations/payment/paystation/callback`,
  });

  let data: { status_code?: string | number; status?: string; message?: string; payment_url?: string };
  try {
    ({ data } = await axios.post(`${baseUrl(credentials.isLive)}/initiate-payment`, body, { timeout: 20000 }));
  } catch (error) {
    logger.error('PayStation init error', error instanceof Error ? error.message : error);
    throw new ApiError(HTTP_STATUS.INTERNAL_ERROR, 'PayStation could not be reached');
  }
  if (String(data?.status_code) !== '200' || !data.payment_url) {
    logger.error('PayStation init failed', data?.status_code, data?.message);
    throw new ApiError(HTTP_STATUS.BAD_REQUEST, `PayStation rejected the request: ${data?.message || 'unknown error'}`);
  }
  return data.payment_url;
};

export interface PayStationStatus {
  /** unknown = PayStation could not be asked or gave no usable answer */
  state: 'success' | 'failed' | 'pending' | 'unknown';
  amount?: number;
  trxId?: string;
  method?: string;
}

/**
 * Ask PayStation for the real state of an invoice. The browser callback and the IPN are
 * unsigned, so this lookup is the only thing that may mark a payment as completed.
 */
export const getPayStationStatus = async (
  credentials: GatewayCredentials,
  tranId: string
): Promise<PayStationStatus> => {
  try {
    const { data } = await axios.post(
      `${baseUrl(credentials.isLive)}/transaction-status`,
      new URLSearchParams({ invoice_number: tranId }),
      { headers: { merchantId: credentials.merchantId }, timeout: 15000 }
    );
    const trx = data?.data;
    if (String(data?.status_code) !== '200' || !trx || String(trx.invoice_number) !== tranId) {
      logger.warn(`PayStation status for ${tranId}: ${data?.status_code} ${data?.message}`);
      return { state: 'unknown' };
    }
    const status = String(trx.trx_status || '').toLowerCase();
    // The docs say "Success", the API answers "successful"
    const state = ['success', 'successful'].includes(status)
      ? 'success'
      : ['failed', 'refund'].includes(status)
        ? 'failed'
        : 'pending';
    return { state, amount: Number(trx.payment_amount), trxId: trx.trx_id, method: trx.payment_method };
  } catch (error) {
    logger.error('PayStation status request failed', error instanceof Error ? error.message : error);
    return { state: 'unknown' };
  }
};
