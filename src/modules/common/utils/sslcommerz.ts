import axios from 'axios';
import { config } from '../../../config';
import { logger } from './logger';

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
  try {
    const { data } = await axios.get<SSLValidationData>(config.sslcommerz.endpoints.validate, {
      params: {
        val_id: valId,
        store_id: config.sslcommerz.storeId,
        store_passwd: config.sslcommerz.storePassword,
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
