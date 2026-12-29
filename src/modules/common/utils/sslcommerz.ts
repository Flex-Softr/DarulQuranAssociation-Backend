import axios from 'axios';
import { config } from '../../../config';
import { HTTP_STATUS } from '../../../constants';
import { GATEWAYS } from '../../payment-gateways/payment-gateway.model';
import { GatewayCredentials, paymentGatewayService } from '../../payment-gateways/payment-gateway.service';
import { ApiError } from '../middleware/error.middleware';
import { customerContact } from './customer-contact';
import { logger } from './logger';

// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
const SSLCommerzPayment = require('sslcommerz-lts');

export interface SSLValidationData {
  status?: string;
  tran_id?: string;
  amount?: string | number;
  currency?: string;
  currency_type?: string;
  currency_amount?: string | number;
  [key: string]: unknown;
}

/**
 * Ask SSLCommerz to validate a val_id. Returns null if the payment is not VALID/VALIDATED
 * or the validation call fails.
 */
export const validateSslPayment = async (valId: string | undefined): Promise<SSLValidationData | null> => {
  if (!valId || typeof valId !== 'string') return null;
  const credentials = await paymentGatewayService.getCredentials(GATEWAYS.SSLCOMMERZ);
  if (!credentials) return null;
  const host = credentials.isLive ? 'securepay' : 'sandbox';
  const url = `https://${host}.sslcommerz.com/validator/api/validationserverAPI.php`;
  try {
    const { data } = await axios.get<SSLValidationData>(url, {
      params: {
        val_id: valId,
        store_id: credentials.merchantId,
        store_passwd: credentials.password,
        format: 'json',
      },
      timeout: 15000,
    });
    if (!data || !['VALID', 'VALIDATED'].includes(String(data.status || ''))) {
      logger.warn(`SSLCommerz validation returned status ${data?.status}`);
      return null;
    }
    return data;
  } catch (error) {
    logger.error('SSLCommerz validation request failed', error instanceof Error ? error.message : error);
    return null;
  }
};

/**
 * Check that the validated payment matches what we expected to be paid.
 */
export const paymentMatches = (
  data: SSLValidationData,
  expected: { tranId: string; amount: number; currency?: string }
): boolean => {
  if (data.tran_id !== expected.tranId) return false;
  const currency = String(data.currency_type || data.currency || '').toUpperCase();
  if (currency && currency !== (expected.currency || 'BDT')) return false;
  const paid = Number(data.currency_amount ?? data.amount);
  if (Number.isNaN(paid)) return false;
  return Math.abs(paid - Number(expected.amount)) < 1;
};

const escapeAttr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * SSLCommerz sends the browser here with a form POST, so answer with a small HTML page
 * that forwards to the frontend.
 */
export const redirectPage = (url: string, title: string): string => {
  const safe = escapeAttr(url);
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>${escapeAttr(title)}</title>
    <meta http-equiv="refresh" content="0;url=${safe}">
  </head>
  <body>
    <p>${escapeAttr(title)}. Redirecting...</p>
    <p>If you are not redirected, <a href="${safe}">click here</a>.</p>
  </body>
</html>`;
};

export const sslCallbackUrls = (module: 'donations' | 'members') => {
  const base = `${config.urls.backend}/api/v1/${module}/payment`;
  return {
    success_url: `${base}/success`,
    fail_url: `${base}/fail`,
    cancel_url: `${base}/cancel`,
    ipn_url: `${base}/ipn`,
  };
};

/** Open an SSLCommerz checkout session and return the page to send the payer to */
export const initSslPayment = async (
  credentials: GatewayCredentials,
  order: {
    tranId: string;
    amount: number;
    module: 'donations' | 'members';
    category: string;
    product?: string;
    name?: string;
    contact?: string;
    phone?: string;
  }
): Promise<string> => {
  const customer = customerContact(order.contact);
  const sslcz = new SSLCommerzPayment(credentials.merchantId, credentials.password, credentials.isLive);

  let response: { status?: string; failedreason?: string; GatewayPageURL?: string };
  try {
    response = await sslcz.init({
      total_amount: order.amount,
      currency: 'BDT',
      tran_id: order.tranId,
      ...sslCallbackUrls(order.module),
      cus_name: order.name || 'Donor',
      cus_email: customer.email,
      cus_add1: 'Dhaka',
      cus_city: 'Dhaka',
      cus_postcode: '1000',
      cus_country: 'Bangladesh',
      cus_phone: order.phone || customer.phone,
      shipping_method: 'NO',
      product_name: order.product || 'Donation',
      product_category: order.category,
      product_profile: 'non-physical',
    });
  } catch (err) {
    logger.error('SSLCommerz init error', err instanceof Error ? err.message : err);
    throw new ApiError(HTTP_STATUS.INTERNAL_ERROR, 'SSLCommerz could not be reached');
  }

  // sslcommerz-lts returns network errors instead of throwing them
  if (response instanceof Error) {
    logger.error('SSLCommerz init error', response.message);
    throw new ApiError(HTTP_STATUS.INTERNAL_ERROR, 'SSLCommerz could not be reached');
  }
  if (response?.status === 'FAILED' || !response?.GatewayPageURL) {
    logger.error('SSLCommerz init failed', response?.failedreason);
    throw new ApiError(
      HTTP_STATUS.BAD_REQUEST,
      `SSLCommerz rejected the request: ${response?.failedreason || 'unknown error'}`
    );
  }
  return response.GatewayPageURL;
};
