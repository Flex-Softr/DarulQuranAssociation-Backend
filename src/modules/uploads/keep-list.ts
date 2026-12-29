import { ApiError } from '../common/middleware/error.middleware';
import { HTTP_STATUS } from '../../constants';

/** '/uploads/a.jpg' from any address that points at the upload folder; other addresses stay as they are */
export const toUploadsPath = (url: string): string => {
  const index = url.indexOf('/uploads/');
  return index >= 0 ? url.slice(index) : url;
};

/**
 * The stored images an edit wants to keep, sent as a list or as JSON text.
 * Images left out of it are deleted, so unreadable input is refused instead of being taken as "keep none".
 */
export const parseKeepList = (value: unknown, field: string): string[] => {
  let list: unknown = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      list = undefined;
    }
  }
  if (value === undefined) return [];
  if (!Array.isArray(list)) throw new ApiError(HTTP_STATUS.BAD_REQUEST, `${field} must be a list of image addresses`);
  return list.filter((url): url is string => typeof url === 'string' && url.trim() !== '').map(toUploadsPath);
};
