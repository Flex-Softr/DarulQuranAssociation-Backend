import mongoose, { Schema, Document, Model } from 'mongoose';
import { ROLES, Role } from '../../constants';

export interface IUser extends Document {
  fullName: string;
  email?: string;
  phone?: string;
  passwordHash: string;
  role: Role;
  refreshTokenHash?: string; // For single device, use array for multi-device
  resetPasswordTokenHash?: string;
  resetPasswordExpires?: Date;
  // avatar?: string;
  // address?: string;
  pictures: string[];
  // companyName?: string;
  // fullAddress?: string;
  // images?: string[];
  // isDeleted?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IUserModel extends Model<IUser> {
  // Add static methods here if needed
}

const userSchema = new Schema<IUser>(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters'],
      maxlength: [100, 'Full name must not exceed 100 characters'],
    },
    email: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address'],
    },
    phone: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required'],
      select: false, // Don't include password hash in queries by default
    },
    role: {
      type: String,
      enum: Object.values(ROLES),
      default: ROLES.DONORS,
    },
    refreshTokenHash: {
      type: String,
      select: false, // Don't include refresh token hash in queries by default
    },
    resetPasswordTokenHash: {
      type: String,
      select: false,
    },
    resetPasswordExpires: {
      type: Date,
      select: false,
    },
    // avatar: {
    //   type: String,
    //   default: '',
    // },
    // address: {
    //   type: String,
    //   default: '',
    //   trim: true,
    //   maxlength: [255, 'Address must not exceed 255 characters'],
    // },
    // pictures: {
    //   type: [String],
    //   default: [],
    // },
    // companyName: {
    //   type: String,
    //   default: '',
    //   trim: true,
    //   maxlength: [255, 'Company name must not exceed 255 characters'],
    // },
    // fullAddress: {
    //   type: String,
    //   default: '',
    //   trim: true,
    //   maxlength: [500, 'Full address must not exceed 500 characters'],
    // },
    // images: {
    //   type: [String],
    //   default: [],
    // },
    // isDeleted: {
    //   type: Boolean,
    //   default: false,
    // },
  },
  {
    timestamps: true, // Automatically adds createdAt and updatedAt
  }
);

// Indexes for faster queries
userSchema.index({ email: 1 }, { sparse: true });
userSchema.index({ phone: 1 }, { sparse: true });
userSchema.index({ isDeleted: 1 });
userSchema.index({ role: 1 });

// Use mongoose-unique-validator for better duplicate key error messages
// Note: This is already in package.json, uncomment if needed
// userSchema.plugin(require('mongoose-unique-validator'));

export const User: IUserModel =
  (mongoose.models.User as IUserModel) ||
  mongoose.model<IUser, IUserModel>('User', userSchema);

