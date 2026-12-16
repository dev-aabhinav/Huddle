import multer from 'multer';
import type { RequestHandler } from 'express';
import { AppError, badRequest } from '../lib/errors.js';
import { detectImageType, type ImageType } from '../lib/imageType.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Accept exactly one image file in the multipart field `field`.
 *
 * Uploads use multipart/form-data (not JSON): the body is split into "parts", each with its own
 * headers, so binary files travel as raw bytes instead of a ~33% larger base64 string.
 *
 * multer parses it. memoryStorage keeps the file in a Buffer (never written to disk: free hosts'
 * disks are temporary, and we forward it to Cloudinary anyway). The limits make multer stop
 * reading as soon as a file passes 5 MB, so an attacker cannot make us buffer 1 GB.
 */
export function singleImage(field: string, allowed: readonly ImageType[]): RequestHandler[] {
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 5, parts: 10 },
  }).single(field);

  const checkType: RequestHandler = (req, _res, next) => {
    if (!req.file) throw badRequest('FILE_REQUIRED', `Attach an image in the "${field}" field`);
    const type = detectImageType(req.file.buffer);
    if (!type || !allowed.includes(type)) {
      // 415 Unsupported Media Type
      throw new AppError(
        415,
        'UNSUPPORTED_IMAGE_TYPE',
        `Allowed image types: ${allowed.join(', ')}`,
      );
    }
    next();
  };

  // Returning an array of middleware: Express runs them in order when spread into a route.
  return [parse, checkType];
}
