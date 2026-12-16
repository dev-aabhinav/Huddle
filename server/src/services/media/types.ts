export interface UploadedImage {
  publicId: string;
  bytes: number;
  width: number;
  height: number;
  format: string;
}

/**
 * Where uploaded images are stored. Production uses Cloudinary; tests use an in-memory fake
 * (test/helpers/fakeMedia.ts), so CI needs no Cloudinary account.
 */
export interface MediaStore {
  upload(data: Buffer, options: { folder: string }): Promise<UploadedImage>;
  destroy(publicId: string): Promise<void>;
}
