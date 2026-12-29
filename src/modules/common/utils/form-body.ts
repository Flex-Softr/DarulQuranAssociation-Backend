import { config } from '../../../config';

/**
 * Multipart forms send everything as text. These helpers turn such a body into
 * what the Zod schemas expect.
 */
const NUMBER_LISTS = new Set(['daily', 'monthly', 'amount']);
const TEXT_LISTS = new Set(['beneficiary', 'expenseCategory', 'projectGoalsAndObjectives', 'activities']);
const IMAGE_LISTS = new Set(['images', 'media']);
const FILE_FIELDS = ['thumbnail', 'images', 'media'];

const isHttpUrl = (value: string): boolean => /^https?:\/\//.test(value);

/** '/uploads/a.jpg' becomes a full URL when the API's public address is configured */
const toFullUrl = (value: unknown): unknown => {
  if (typeof value !== 'string' || !value.startsWith('/')) return value;
  return `${config.upload.backendUrl?.replace(/\/$/, '') || ''}${value}`;
};

const toNumber = (value: unknown): unknown => {
  const number = Number(value);
  return Number.isNaN(number) ? value : number;
};

/** A list from a JSON array or from comma-separated text */
const parseList = (text: string): unknown[] => {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return text.split(',').map((item) => item.trim()).filter(Boolean);
  }
};

const normalizeField = (key: string, value: unknown): unknown => {
  if (NUMBER_LISTS.has(key)) {
    if (Array.isArray(value)) return value.map(toNumber);
    if (typeof value !== 'string') return value;
    // "amount" is also a single number in the payment forms; their schemas read it themselves
    if (key === 'amount' && !Number.isNaN(Number(value))) return value;
    const list = parseList(value).map(toNumber);
    return list.length > 0 ? list : null;
  }
  if (TEXT_LISTS.has(key)) return typeof value === 'string' ? parseList(value).map(String) : value;
  if (key === 'thumbnail') return typeof value === 'string' ? toFullUrl(value) : undefined;
  if (IMAGE_LISTS.has(key)) {
    if (Array.isArray(value)) return value.every((item) => typeof item === 'string') ? value.map(toFullUrl) : undefined;
    if (typeof value !== 'string') return undefined;
    if (isHttpUrl(value) && key === 'media') return value;
    const list = parseList(value).map(toFullUrl);
    return list.length > 0 ? list : undefined;
  }
  return value;
};

/**
 * @param uploadedFields names of the fields that arrived as files; the controller reads those, not the body
 * @param clearable fields where an emptied input means "remove the value" and must reach the controller as null
 */
export const normalizeFormBody = (
  body: Record<string, unknown>,
  uploadedFields: ReadonlySet<string> = new Set(),
  clearable: ReadonlyArray<string> = []
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (FILE_FIELDS.includes(key) && uploadedFields.has(key)) continue;
    if (value === '' || value === null || value === undefined) {
      if (value !== undefined && clearable.includes(key)) result[key] = null;
      // null removes the amounts, e.g. when switching from daily to one-time donations
      else if (value === null && NUMBER_LISTS.has(key)) result[key] = null;
      continue;
    }
    const normalized = normalizeField(key, value);
    if (normalized !== undefined) result[key] = normalized;
  }
  return result;
};
