import fs from 'fs';
import path from 'path';
import { Worker } from 'worker_threads';
import { ApiError } from '../common/middleware/error.middleware';
import { HTTP_STATUS } from '../../constants';
import { logger } from '../common/utils/logger';

/**
 * Only Safari can show HEIC, so iPhone photos are stored as JPEG.
 * Decoding takes seconds of CPU; a worker thread keeps the API answering meanwhile.
 */
const WORKER_CODE = `
  const { parentPort, workerData } = require('worker_threads');
  const convert = require(workerData.modulePath);
  convert({ buffer: Buffer.from(workerData.input), format: 'JPEG', quality: 0.85 })
    .then((output) => parentPort.postMessage(new Uint8Array(output)));
`;
const TIMEOUT_MS = 60_000;
const MAX_PIXELS = 50_000_000;

const convertInWorker = (input: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_CODE, {
      eval: true,
      execArgv: [],
      workerData: { input, modulePath: require.resolve('heic-convert') },
    });
    const timer = setTimeout(() => {
      reject(new Error('HEIC conversion took too long'));
      void worker.terminate();
    }, TIMEOUT_MS);
    worker.once('message', (output: Uint8Array) => resolve(Buffer.from(output)));
    worker.once('error', reject);
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('HEIC conversion stopped without a result'));
    });
  });

// One photo at a time: a decoded photo takes up to 200 MB of memory
let queue: Promise<unknown> = Promise.resolve();
const convertInTurn = (input: Buffer): Promise<Buffer> => {
  const result = queue.then(() => convertInWorker(input));
  queue = result.catch(() => undefined);
  return result;
};

/** Largest picture size named in the file ("ispe" boxes), read without decoding anything */
const largestPixelCount = (input: Buffer): number => {
  let largest = 0;
  for (let at = input.indexOf('ispe'); at !== -1 && at + 16 <= input.length; at = input.indexOf('ispe', at + 4)) {
    largest = Math.max(largest, input.readUInt32BE(at + 8) * input.readUInt32BE(at + 12));
  }
  return largest;
};

const isJpeg = (input: Buffer): boolean => input.length > 3 && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff;

/** Replace an uploaded .heic/.heif file by a JPEG. Other files are left alone. */
export const convertHeicUpload = async (file: Express.Multer.File): Promise<void> => {
  if (!/\.hei[cf]$/i.test(file.filename)) return;

  const input = await fs.promises.readFile(file.path);
  let output: Buffer;
  try {
    if (largestPixelCount(input) > MAX_PIXELS) throw new Error('Picture is too large');
    // iPhones sometimes keep the .heic name on a photo that is already a JPEG
    output = isJpeg(input) ? input : await convertInTurn(input);
  } catch (error) {
    logger.warn(`Could not convert ${file.filename}: ${error instanceof Error ? error.message : error}`);
    throw new ApiError(HTTP_STATUS.BAD_REQUEST, 'This HEIC photo could not be read. Please upload it as JPG.');
  }

  const original = file.path;
  file.filename = file.filename.replace(/\.hei[cf]$/i, '.jpg');
  file.path = path.join(path.dirname(original), file.filename);
  file.mimetype = 'image/jpeg';
  file.size = output.length;
  await fs.promises.writeFile(file.path, output);
  await fs.promises.rm(original, { force: true });
};
