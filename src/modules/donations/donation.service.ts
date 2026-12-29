import crypto from 'crypto';
import { FilterQuery } from 'mongoose';
import { Donation, IDonation, DonationStatus, DonationPurpose } from './donation.model';
import { ApiError } from '../common/middleware/error.middleware';
import { HTTP_STATUS, ROLES } from '../../constants';
import { userService } from '../users/user.service';
import { sendDonorWelcomeEmail } from '../common/utils/email';
import { logger } from '../common/utils/logger';
import { GatewayKey } from '../payment-gateways/payment-gateway.model';

export interface DonationFilters {
  status?: DonationStatus;
  tran_id?: string;
  purpose?: DonationPurpose;
  contact?: string;
  startDate?: Date;
  endDate?: Date;
}

export interface PaginationOptions {
  page: number;
  limit: number;
}

export interface PaginatedResult<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class DonationService {
  /**
   * Check if contact is email or phone
   */
  private isEmail(contact: string): boolean {
    return /^\S+@\S+\.\S+$/.test(contact);
  }

  /**
   * Create a pending donation
   */
  async createDonation(input: {
    name?: string;
    behalf?: string;
    tran_id: string;
    purpose: DonationPurpose;
    contact: string;
    amount: number;
    gateway?: GatewayKey;
    isTest?: boolean;
  }): Promise<IDonation> {
    return Donation.create(input);
  }

  /**
   * Give a first-time donor an account once their payment is confirmed.
   * The password is random and nobody sees it: the donor sets their own with the reset link.
   * Never throws, because the donation itself is already complete.
   */
  async ensureDonorAccount(donation: IDonation): Promise<void> {
    if (donation.isTest) return;
    try {
      const { contact } = donation;
      if (await userService.findByIdentifier(contact)) return;

      const isEmail = this.isEmail(contact);
      const fullName =
        donation.name ||
        (isEmail
          ? contact
              .split('@')[0]
              .replace(/[._-]/g, ' ')
              .replace(/\b\w/g, (l) => l.toUpperCase())
          : `User ${contact.slice(-4)}`);

      const user = await userService.createUser({
        fullName,
        ...(isEmail ? { email: contact.toLowerCase() } : { phone: contact }),
        password: crypto.randomBytes(32).toString('base64url'),
        role: ROLES.DONORS,
      });
      logger.info('Donor account created', { userId: user.id, donationId: donation.id });

      if (isEmail) await sendDonorWelcomeEmail(contact.toLowerCase(), fullName);
    } catch (error) {
      logger.error('Could not create donor account', {
        donationId: donation.id,
        error: error instanceof Error ? error.message : error,
      });
    }
  }

  /**
   * Get all donations with optional filters and pagination
   */
  async getAllDonations(
    filters?: DonationFilters,
    pagination?: PaginationOptions
  ): Promise<PaginatedResult<IDonation>> {
    const query: FilterQuery<IDonation> = {};

    if (filters?.status) {
      query.status = filters.status;
    }

    if (filters?.tran_id) {
      query.tran_id = filters.tran_id;
    }

    if (filters?.purpose) {
      query.purpose = filters.purpose;
    }

    if (filters?.contact) {
      query.contact = filters.contact;
    }

    if (filters?.startDate || filters?.endDate) {
      query.createdAt = {};
      if (filters.startDate) {
        query.createdAt.$gte = filters.startDate;
      }
      if (filters.endDate) {
        query.createdAt.$lte = filters.endDate;
      }
    }

    const total = await Donation.countDocuments(query);

    let donationsQuery = Donation.find(query).sort({ createdAt: -1 });

    if (pagination) {
      const skip = (pagination.page - 1) * pagination.limit;
      donationsQuery = donationsQuery.skip(skip).limit(pagination.limit);
    }

    const data = await donationsQuery;

    const result: PaginatedResult<IDonation> = {
      data,
      pagination: pagination
        ? {
            page: pagination.page,
            limit: pagination.limit,
            total,
            totalPages: Math.ceil(total / pagination.limit),
          }
        : {
            page: 1,
            limit: total,
            total,
            totalPages: 1,
          },
    };

    return result;
  }

  /**
   * Get total donation amount with filters
   */
  async getTotalDonationAmount(filters?: DonationFilters): Promise<number> {
    const query: FilterQuery<IDonation> = { isTest: { $ne: true } };

    if (filters?.status) {
      query.status = filters.status;
    }

    if (filters?.tran_id) {
      query.tran_id = filters.tran_id;
    }

    if (filters?.purpose) {
      query.purpose = filters.purpose;
    }

    if (filters?.contact) {
      query.contact = filters.contact;
    }

    if (filters?.startDate || filters?.endDate) {
      query.createdAt = {};
      if (filters.startDate) {
        query.createdAt.$gte = filters.startDate;
      }
      if (filters.endDate) {
        query.createdAt.$lte = filters.endDate;
      }
    }

    const result = await Donation.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalAmount: { $sum: '$amount' },
        },
      },
    ]);

    return result.length > 0 ? result[0].totalAmount : 0;
  }

  /**
   * Get donation by ID
   */
  async getDonationById(id: string): Promise<IDonation> {
    const donation = await Donation.findById(id);
    if (!donation) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Donation not found');
    }
    return donation;
  }

  /**
   * Get donations for a list of contacts (email/phone), sorted desc by createdAt
   */
  async getDonationsByContacts(contacts: string[]): Promise<IDonation[]> {
    if (!contacts.length) return [];
    return Donation.find({ contact: { $in: contacts } }).sort({ createdAt: -1 });
  }

  /**
   * Update donation by tran_id (transaction ID from SSLCommerz)
   */
  async updateDonation(
    tran_id: string,
    updates: Partial<{
      purpose: DonationPurpose;
      contact: string;
      amount: number;
      status: DonationStatus;
      tran_id: string;
    }>
  ): Promise<IDonation> {
    // Find by tran_id field (not _id) since SSLCommerz sends tran_id in callbacks
    const donation = await Donation.findOneAndUpdate(
      { tran_id: tran_id },
      updates,
      { new: true, runValidators: true }
    );

    if (!donation) {
      logger.error(`Donation not found with tran_id: ${tran_id}`);
      throw new ApiError(HTTP_STATUS.NOT_FOUND, `Donation not found with transaction ID: ${tran_id}`);
    }

    return donation;
  }

  /**
   * Delete donation
   */
  async deleteDonation(id: string): Promise<void> {
    const donation = await Donation.findByIdAndDelete(id);
    if (!donation) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Donation not found');
    }
  }

  async updateDonationStatus(id: string, status: DonationStatus) {
    return this.updateDonation(id, { status });
  }
  
}


export const donationService = new DonationService();

