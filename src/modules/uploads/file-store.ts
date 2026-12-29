import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { pipeline } from 'stream/promises';
import { Request, Response, NextFunction } from 'express';
import { config } from '../../config';
import { logger } from '../common/utils/logger';
import { convertHeicUpload } from './heic';

/**
 * Durable copy of every uploaded file, kept in MongoDB (GridFS).
 *
 * The upload folder lives inside the container, so without a mounted volume it is
 * emptied by every deploy while the records that point at the files stay in the
 * database. Files are therefore also stored in GridFS and put back on disk the
 * first time they are requested after a deploy.
 */
const uploadDir = path.resolve(process.cwd(), config.upload.dir);
const BUCKET = 'uploads';

const getBucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET });

/** 'abc.jpg' for public files, 'private/abc.pdf' for payment documents */
const toKey = (absolutePath: string): string => path.relative(uploadDir, absolutePath).split(path.sep).join('/');

const isEnabled = (): boolean => config.upload.dbBackup && mongoose.connection.readyState === 1;

const usedBytes = async (): Promise<number> => {
  const [row] = await mongoose.connection.db
    .collection(`${BUCKET}.files`)
    .aggregate<{ total: number }>([{ $group: { _id: null, total: { $sum: '$length' } } }])
    .toArray();
  return row?.total ?? 0;
};

/**
 * Copy one file from disk to GridFS. Never throws: the file on disk still works.
 * Stops at UPLOAD_DB_MAX_MB so that images can never fill up the database and
 * block other writes such as donations.
 */
const storeFile = async (absolutePath: string): Promise<void> => {
  const key = toKey(absolutePath);
  try {
    const { size } = await fs.promises.stat(absolutePath);
    if ((await usedBytes()) + size > config.upload.dbMaxBytes) {
      logger.error(`Upload ${key} was NOT copied to the database: UPLOAD_DB_MAX_MB reached. Mount a volume on the upload folder.`);
      return;
    }
    await pipeline(fs.createReadStream(absolutePath), getBucket().openUploadStream(key));
  } catch (error) {
    logger.error(`Could not copy upload ${key} to the database:`, error);
  }
};

/** Every file that multer stored for this request */
export const uploadedFiles = (req: Request): Express.Multer.File[] => [
  ...(req.file ? [req.file] : []),
  ...(Array.isArray(req.files) ? req.files : Object.values(req.files ?? {}).flat()),
];

/** Express middleware: run after multer (and validation), before the controller answers */
export const persistUploads = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const files = uploadedFiles(req);
  for (const file of files) await convertHeicUpload(file);
  if (isEnabled()) {
    for (const file of files) {
      await storeFile(file.path);
    }
  }
  next();
};

/**
 * Make sure a file is on disk, restoring it from GridFS when it is missing.
 * Returns false when it exists in neither place.
 */
export const ensureFileOnDisk = async (absolutePath: string): Promise<boolean> => {
  if (fs.existsSync(absolutePath)) return fs.statSync(absolutePath).isFile();
  if (!isEnabled()) return false;

  const key = toKey(absolutePath);
  const [stored] = await getBucket().find({ filename: key }).limit(1).toArray();
  if (!stored) return false;

  // Write to a temporary name first so that nobody is served a half-written file
  const temporary = `${absolutePath}.${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`;
  try {
    await fs.promises.mkdir(path.dirname(absolutePath), { recursive: true });
    await pipeline(getBucket().openDownloadStream(stored._id), fs.createWriteStream(temporary));
    await fs.promises.rename(temporary, absolutePath);
    return true;
  } catch (error) {
    await fs.promises.rm(temporary, { force: true });
    logger.error(`Could not restore upload ${key} from the database:`, error);
    return false;
  }
};

/** Remove the GridFS copy (best effort) */
export const removeStoredFile = async (absolutePath: string): Promise<void> => {
  if (!isEnabled()) return;
  const key = toKey(absolutePath);
  try {
    const bucket = getBucket();
    const copies = await bucket.find({ filename: key }).toArray();
    for (const copy of copies) await bucket.delete(copy._id);
  } catch (error) {
    logger.error(`Could not delete upload ${key} from the database:`, error);
  }
};

/** On start: copy files that are on disk but not in the database yet (uploads made before this existed) */
export const backfillStoredFiles = async (): Promise<void> => {
  if (!isEnabled()) return;
  try {
    let copied = 0;
    for (const dir of [uploadDir, path.join(uploadDir, 'private')]) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith('.') || entry.name.endsWith('.tmp')) continue;
        const full = path.join(dir, entry.name);
        const [existing] = await getBucket().find({ filename: toKey(full) }).limit(1).toArray();
        if (existing) continue;
        await storeFile(full);
        copied += 1;
      }
    }
    if (copied > 0) logger.info(`Processed ${copied} existing uploads for the database copy`);
  } catch (error) {
    logger.error('Copying existing uploads to the database failed:', error);
  }
};
