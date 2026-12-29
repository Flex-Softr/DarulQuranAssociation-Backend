/**
 * Accounts created for donors before December 2026 got a password derived from their own
 * contact, e.g. "User" + last 6 phone digits + "!". Anyone who knows the contact can guess
 * it, so login refuses these and the donor sets a new one with the reset link.
 */
export const isLegacyDonorPassword = (
  password: string,
  user: { email?: string | null; phone?: string | null }
): boolean => {
  if (user.phone) {
    const digits = user.phone.replace(/\D/g, '');
    if (password === `User${digits.slice(-6)}!`) return true;
  }
  if (user.email) {
    const letters = user.email.split('@')[0].replace(/[^a-zA-Z]/g, '') || 'user';
    const base = letters.slice(0, 1).toUpperCase() + letters.slice(1, 6).toLowerCase();
    // The digits came from the address, or were 4 random ones
    if (password.startsWith(base) && /^\d{1,4}!$/.test(password.slice(base.length))) return true;
  }
  return false;
};
