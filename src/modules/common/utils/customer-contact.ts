import { config } from '../../../config';

// The organisation's public contact details (same as on the website)
const ORG_EMAIL = 'info@darulquranbd.org';
const ORG_PHONE = '01712583080';

/**
 * Donors give an e-mail OR a phone number, but gateways require both.
 * The missing one is filled with the organisation's own contact.
 */
export const customerContact = (contact?: string): { email: string; phone: string } => {
  const isEmail = Boolean(contact?.includes('@'));
  return {
    email: (isEmail && contact) || config.contactEmail || ORG_EMAIL,
    phone: (!isEmail && contact) || ORG_PHONE,
  };
};
