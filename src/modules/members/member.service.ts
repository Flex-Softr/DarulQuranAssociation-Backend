import crypto from 'crypto';
import { FilterQuery } from 'mongoose';
import { MemberApplication, IMemberApplication } from './member.model';
import {
  CompleteMemberPaymentInput,
  InitiateMemberPaymentInput,
  SubmitMemberApplicationInput,
} from './member.schema';
import { config } from '../../config';
import { ApiError } from '../common/middleware/error.middleware';
import { HTTP_STATUS } from '../../constants';
import { logger } from '../common/utils/logger';
import { escapeRegex } from '../common/utils/regex';
import { paymentMatches, validateSslPayment } from '../common/utils/sslcommerz';
import { sendMemberApplicationStatusEmail } from '../common/utils/email';

export interface MemberApplicationFilters {
  applicationStatus?: 'pending_approval' | 'approved' | 'rejected';
  paymentStatus?: 'pending' | 'completed' | 'pending_verification' | 'failed' | 'cancel';
  type?: 'lifetime' | 'donor';
  searchTerm?: string;
}

export interface PaginationOptions {
  page?: number;
  limit?: number;
}

export interface PaginatedMemberApplications {
  data: IMemberApplication[];
  pagination: {
    currentPage: number;
    totalPages: number;
    totalItems: number;
    itemsPerPage: number;
  };
}

interface SSLGatewayResponse {
  status?: string;
  failedreason?: string;
  error?: string;
  GatewayPageURL?: string;
  sessionkey?: string;
  [key: string]: unknown;
}

interface SSLValidationResponse {
  status?: string;
  tran_id?: string;
  amount?: string | number;
  currency?: string;
  [key: string]: unknown;
}

export class MemberService {
  async getMemberApplications(
    filters: MemberApplicationFilters,
    pagination: PaginationOptions
  ): Promise<PaginatedMemberApplications> {
    const query: FilterQuery<IMemberApplication> = {};

    if (filters.applicationStatus) {
      query.applicationStatus = filters.applicationStatus;
    }

    if (filters.paymentStatus) {
      query.paymentStatus = filters.paymentStatus;
    }

    if (filters.type) {
      query.type = filters.type;
    }

    if (filters.searchTerm) {
      const searchRegex = { $regex: escapeRegex(filters.searchTerm), $options: 'i' };
      query.$or = [
        { name: searchRegex },
        { email: searchRegex },
        { mobile: searchRegex },
        { transactionId: searchRegex },
      ];
    }

    const totalItems = await MemberApplication.countDocuments(query);
    const page = pagination.page && pagination.page > 0 ? pagination.page : 1;
    const limit = pagination.limit && pagination.limit > 0 ? Math.min(pagination.limit, 100) : 10;
    const skip = (page - 1) * limit;

    const applications = await MemberApplication.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit);

    return {
      data: applications,
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(totalItems / limit) || 1,
        totalItems,
        itemsPerPage: limit,
      },
    };
  }

  async getMemberApplicationById(id: string): Promise<IMemberApplication> {
    const application = await MemberApplication.findById(id);
    if (!application) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Member application not found');
    }
    return application;
  }

  async initiateOnlinePayment(input: InitiateMemberPaymentInput): Promise<IMemberApplication> {
   
    const member = await MemberApplication.create(input);
    return member
  }
  /**
   * Verify an online membership payment with SSLCommerz and mark it completed.
   * Checks status, tran_id, amount and currency. Idempotent.
   */
  async confirmOnlinePayment(tranId: string, valId?: string): Promise<boolean> {
    const member = await MemberApplication.findOne({ tran_id: tranId });
    if (!member) {
      logger.warn(`Member payment for unknown tran_id ${tranId}`);
      return false;
    }
    if (member.paymentStatus === 'completed') {
      return true;
    }
    const data = await validateSslPayment(valId);
    if (!data || !paymentMatches(data, { tranId, amount: member.amount })) {
      logger.warn(`Member payment ${tranId}: could not be validated or amount mismatch`);
      return false;
    }
    member.paymentStatus = 'completed';
    member.transactionId = member.transactionId || tranId;
    member.sslcommerzValId = valId;
    member.sslcommerzData = data as Record<string, unknown>;
    await member.save();
    return true;
  }

  /**
   * Mark a still-pending online payment as failed/cancelled (never downgrades a completed one)
   */
  async markOnlinePaymentUnsuccessful(tranId: string, status: 'failed' | 'cancel'): Promise<void> {
    await MemberApplication.updateOne({ tran_id: tranId, paymentStatus: 'pending' }, { paymentStatus: status });
  }

  /**
   * Used by the frontend /payment/member-success page.
   * Returns the application once its payment is confirmed.
   */
  async completeOnlinePayment(input: CompleteMemberPaymentInput): Promise<IMemberApplication> {
    const tranId = input.transactionId;
    const existing = await MemberApplication.findOne({ tran_id: tranId });
    if (!existing) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Transaction not found');
    }
    if (existing.paymentStatus === 'completed') {
      return existing;
    }
    const ok = await this.confirmOnlinePayment(tranId, input.valId);
    const confirmed = ok ? await MemberApplication.findOne({ tran_id: tranId }) : null;
    if (!confirmed) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Payment has not been confirmed');
    }
    return confirmed;
  }

  async submitBankApplication(
    input: SubmitMemberApplicationInput,
    paymentDocumentUrl: string
  ): Promise<IMemberApplication> {
    if (!paymentDocumentUrl) {
      throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'Payment document is required');
    }

    const application = await MemberApplication.create({
      ...input,
      paymentMethod: input.paymentMethod,
      paymentDocumentUrl,
      paymentStatus: 'pending_verification',
      applicationStatus: 'pending_approval',
    });

    return application;
  }

  async updateMemberApplicationStatus(
    id: string,
    status: 'pending_approval' | 'approved' | 'rejected'
  ): Promise<IMemberApplication> {
    // Get the current application to check if status changed
    const currentApplication = await MemberApplication.findById(id);
    if (!currentApplication) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Member application not found');
    }

    const application = await MemberApplication.findByIdAndUpdate(
      id,
      { applicationStatus: status },
      { new: true, runValidators: true }
    );

    if (!application) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Member application not found');
    }

    // Send email notification if status changed and email exists
    if (
      application.email &&
      currentApplication.applicationStatus !== status
    ) {
      try {
        await sendMemberApplicationStatusEmail(
          application.email,
          application.name,
          'application',
          status,
          {
            type: application.type,
            amount: application.amount,
            transactionId: application.transactionId,
          }
        );
      } catch (error) {
        // Log error but don't fail the update
        logger.error('Failed to send application status email:', {
          applicationId: id,
          email: application.email,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return application;
  }
  async updateMemberApplicationPaymentStatus(
    id: string,
    paymentStatus: 'pending' | 'completed' | 'cancel' | 'failed' | 'pending_verification'
  ): Promise<IMemberApplication> {
    // Get the current application to check if status changed
    const currentApplication = await MemberApplication.findById(id);
    if (!currentApplication) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Member application not found');
    }

    const application = await MemberApplication.findByIdAndUpdate(
      id,
      { paymentStatus: paymentStatus },
      { new: true, runValidators: true }
    );
    if (!application) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Member application not found');
    }

    // Send email notification if status changed and email exists
    if (
      application.email &&
      currentApplication.paymentStatus !== paymentStatus
    ) {
      try {
        await sendMemberApplicationStatusEmail(
          application.email,
          application.name,
          'payment',
          paymentStatus,
          {
            type: application.type,
            amount: application.amount,
            transactionId: application.transactionId,
          }
        );
      } catch (error) {
        // Log error but don't fail the update
        logger.error('Failed to send payment status email:', {
          applicationId: id,
          email: application.email,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return application;
  } 

  async deleteMemberApplication(id: string): Promise<IMemberApplication> {
    const application = await MemberApplication.findById(id);
    if (!application) {
      throw new ApiError(HTTP_STATUS.NOT_FOUND, 'Member application not found');
    }

    if (application.applicationStatus === 'approved') {
      throw new ApiError(
        HTTP_STATUS.FORBIDDEN,
        'Cannot delete approved applications. Please reject the application instead.'
      );
    }

    await application.deleteOne();
    return application;
  }

  private generateTransactionId(): string {
    const uuid = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    return `MEM-${Date.now()}-${uuid.replace(/-/g, '').slice(0, 12)}`;
  }
}

export const memberService = new MemberService();


