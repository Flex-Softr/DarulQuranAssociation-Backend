/**
 * Escape user input before using it inside a MongoDB $regex
 * (prevents regex injection / catastrophic backtracking).
 */
export const escapeRegex = (value: string): string =>
  String(value).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
