import type { Env } from '../../config/env.js';
import { CloudinaryMediaStore } from './cloudinary.js';
import type { MediaStore } from './types.js';

export type { MediaStore, UploadedImage } from './types.js';

/** Cloudinary if configured, otherwise null (uploads then answer 503). */
export function createMediaStore(env: Env): MediaStore | null {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    return null;
  }
  return new CloudinaryMediaStore({
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    apiSecret: env.CLOUDINARY_API_SECRET,
  });
}
