import mongoose, { Schema, Document, Model } from 'mongoose';

export const GATEWAYS = {
  SSLCOMMERZ: 'sslcommerz',
  PAYSTATION: 'paystation',
} as const;

export type GatewayKey = (typeof GATEWAYS)[keyof typeof GATEWAYS];

export const GATEWAY_KEYS = Object.values(GATEWAYS) as [GatewayKey, ...GatewayKey[]];

export const GATEWAY_NAMES: Record<GatewayKey, string> = {
  sslcommerz: 'SSLCommerz',
  paystation: 'PayStation',
};

export interface IPaymentGateway extends Document {
  key: GatewayKey;
  enabled: boolean;
  isLive: boolean;
  /** SSLCommerz store ID / PayStation merchant ID */
  merchantId: string;
  /** Encrypted, see common/utils/secret-box. Never sent to the browser. */
  passwordEnc: string;
  /** PayStation only: the donor pays the gateway fee on top of the donation */
  payWithCharge: boolean;
  updatedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const paymentGatewaySchema = new Schema<IPaymentGateway>(
  {
    key: { type: String, enum: GATEWAY_KEYS, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    isLive: { type: Boolean, default: false },
    merchantId: { type: String, required: true, trim: true },
    passwordEnc: { type: String, required: true, select: false },
    payWithCharge: { type: Boolean, default: false },
    updatedBy: { type: String },
  },
  { timestamps: true }
);

export const PaymentGateway: Model<IPaymentGateway> =
  (mongoose.models.PaymentGateway as Model<IPaymentGateway>) ||
  mongoose.model<IPaymentGateway>('PaymentGateway', paymentGatewaySchema);
