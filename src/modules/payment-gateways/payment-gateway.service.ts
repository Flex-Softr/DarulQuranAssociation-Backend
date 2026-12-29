import { config } from '../../config';
import { HTTP_STATUS } from '../../constants';
import { ApiError } from '../common/middleware/error.middleware';
import { logger } from '../common/utils/logger';
import { decryptSecret, encryptSecret } from '../common/utils/secret-box';
import { GATEWAY_KEYS, GATEWAY_NAMES, GATEWAYS, GatewayKey, PaymentGateway } from './payment-gateway.model';
import { UpdateGatewayInput } from './payment-gateway.schema';

export interface GatewayCredentials {
  key: GatewayKey;
  enabled: boolean;
  isLive: boolean;
  merchantId: string;
  password: string;
  payWithCharge: boolean;
}

/** SSLCommerz settings from env, used until the gateway is saved from the dashboard */
const envCredentials = (key: GatewayKey): GatewayCredentials | null => {
  const { storeId, storePassword, isLive } = config.sslcommerz;
  if (key !== GATEWAYS.SSLCOMMERZ || !storeId || !storePassword || storeId.startsWith('your_')) return null;
  return { key, enabled: true, isLive, merchantId: storeId, password: storePassword, payWithCharge: false };
};

class PaymentGatewayService {
  /**
   * Credentials whether or not the gateway is enabled, so payments that were started
   * before it was switched off can still be verified. Null when not configured.
   */
  async getCredentials(key: GatewayKey): Promise<GatewayCredentials | null> {
    const saved = await PaymentGateway.findOne({ key }).select('+passwordEnc');
    if (!saved) return envCredentials(key);
    const password = decryptSecret(saved.passwordEnc);
    if (!password) {
      logger.error(`Stored ${key} password cannot be decrypted; enter it again in the dashboard`);
      return null;
    }
    return {
      key,
      enabled: saved.enabled,
      isLive: saved.isLive,
      merchantId: saved.merchantId,
      password,
      payWithCharge: saved.payWithCharge,
    };
  }

  /** Credentials for starting a new payment */
  async requireEnabled(key: GatewayKey): Promise<GatewayCredentials> {
    const credentials = await this.getCredentials(key);
    if (!credentials?.enabled) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, `${GATEWAY_NAMES[key]} is not available right now`);
    }
    return credentials;
  }

  async listPublic() {
    const all = await Promise.all(GATEWAY_KEYS.map((key) => this.getCredentials(key)));
    return all
      .filter((g): g is GatewayCredentials => Boolean(g?.enabled))
      .map((g) => ({ key: g.key, name: GATEWAY_NAMES[g.key] }));
  }

  /** Settings for the dashboard. Passwords are never included. */
  async listForAdmin() {
    return Promise.all(
      GATEWAY_KEYS.map(async (key) => {
        const saved = await PaymentGateway.findOne({ key });
        const credentials = await this.getCredentials(key);
        const current = saved || credentials;
        return {
          key,
          name: GATEWAY_NAMES[key],
          enabled: Boolean(credentials?.enabled),
          isLive: Boolean(current?.isLive),
          merchantId: current?.merchantId || '',
          hasPassword: Boolean(credentials),
          payWithCharge: Boolean(current?.payWithCharge),
          source: saved ? 'dashboard' : credentials ? 'environment' : 'none',
          updatedAt: saved?.updatedAt,
          ipnUrl:
            key === GATEWAYS.PAYSTATION
              ? `${config.urls.backend}/api/v1/donations/payment/paystation/ipn`
              : `${config.urls.backend}/api/v1/donations/payment/ipn`,
        };
      })
    );
  }

  async update(key: GatewayKey, input: UpdateGatewayInput, updatedBy?: string) {
    const current = await this.getCredentials(key);
    // A password belongs to one merchant account, so a new ID always needs its own password
    const password = input.password || (current?.merchantId === input.merchantId ? current.password : undefined);
    if (!password) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Enter the password for this store / merchant ID');
    }
    await PaymentGateway.findOneAndUpdate(
      { key },
      {
        key,
        enabled: input.enabled,
        isLive: input.isLive,
        merchantId: input.merchantId,
        passwordEnc: encryptSecret(password),
        ...(input.payWithCharge !== undefined && { payWithCharge: input.payWithCharge }),
        updatedBy,
      },
      { upsert: true, new: true, runValidators: true }
    );
    logger.info(`Payment gateway ${key} updated`, { by: updatedBy, enabled: input.enabled, isLive: input.isLive });
    return (await this.listForAdmin()).find((g) => g.key === key);
  }
}

export const paymentGatewayService = new PaymentGatewayService();
