import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import type { MediaStore, UploadedImage } from './types.js';

export class CloudinaryMediaStore implements MediaStore {
  constructor(options: { cloudName: string; apiKey: string; apiSecret: string }) {
    cloudinary.config({
      cloud_name: options.cloudName,
      api_key: options.apiKey,
      api_secret: options.apiSecret,
      secure: true,
    });
  }

  /**
   * upload_stream takes the file as a stream; we already hold it in memory (multer memory
   * storage), so we write the whole buffer and end the stream. The SDK reports the result
   * through a callback, which we wrap in a Promise so callers can await it.
   */
  upload(data: Buffer, options: { folder: string }): Promise<UploadedImage> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: options.folder,
          resource_type: 'image',
          // A second check on Cloudinary's side, after our magic-byte check.
          allowed_formats: ['jpg', 'png', 'webp', 'gif'],
        },
        (error, result?: UploadApiResponse) => {
          if (error || !result) {
            reject(new Error(`Cloudinary upload failed: ${error?.message ?? 'no result'}`));
            return;
          }
          resolve({
            publicId: result.public_id,
            bytes: result.bytes,
            width: result.width,
            height: result.height,
            format: result.format,
          });
        },
      );
      stream.end(data);
    });
  }

  async destroy(publicId: string): Promise<void> {
    // invalidate: also purge cached copies from the CDN, so the old image stops being served.
    await cloudinary.uploader.destroy(publicId, { invalidate: true });
  }
}
