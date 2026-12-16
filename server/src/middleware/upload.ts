import multer from 'multer';
import type { RequestHandler } from 'express';
import { AppError, badRequest } from '../lib/errors.js';
import { detectImageType, type ImageType } from '../lib/imageType.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Uploads use multipart/form-data (not JSON): the body is split into "parts", each with its own
 * headers, so binary files travel as raw bytes instead of a ~33% larger base64 string.
 *
 * multer parses it. memoryStorage keeps each file in a Buffer (never written to disk: free hosts'
 * disks are temporary, and we forward it to Cloudinary anyway). The limits make multer stop
 * reading as soon as a file passes 5 MB, so an attacker cannot make us buffer 1 GB.
 */
function parser(maxFiles: number) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES, files: maxFiles, fields: 5, parts: maxFiles + 5 },
  });
}

/** Throws 415 unless the bytes really are one of the allowed image types. */
function assertImage(file: Express.Multer.File, allowed: readonly ImageType[]): void {
  const type = detectImageType(file.buffer);
  if (!type || !allowed.includes(type)) {
    // 415 Unsupported Media Type
    throw new AppError(415, 'UNSUPPORTED_IMAGE_TYPE', `Allowed image types: ${allowed.join(', ')}`);
  }
}

/** Exactly one image in the multipart field `field` (avatars, stories). */
export function singleImage(field: string, allowed: readonly ImageType[]): RequestHandler[] {
  const checkType: RequestHandler = (req, _res, next) => {
    if (!req.file) throw badRequest('FILE_REQUIRED', `Attach an image in the "${field}" field`);
    assertImage(req.file, allowed);
    next();
  };
  // Returning an array of middleware: Express runs them in order when spread into a route.
  return [parser(1).single(field), checkType];
}

/**
 * Zero to `max` images in the field `field` (posts). Text fields of the same form end up in
 * req.body. A JSON request (no files) passes through untouched: multer only acts on multipart.
 */
export function optionalImages(
  field: string,
  max: number,
  allowed: readonly ImageType[],
): RequestHandler[] {
  const checkTypes: RequestHandler = (req, _res, next) => {
    const files = Array.isArray(req.files) ? req.files : [];
    for (const file of files) assertImage(file, allowed);
    next();
  };
  return [parser(max).array(field, max), checkTypes];
}
