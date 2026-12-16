import type { MediaStore, UploadedImage } from '../../src/services/media/index.js';

/** In-memory stand-in for Cloudinary: records what was uploaded and deleted. */
export class FakeMediaStore implements MediaStore {
  readonly uploads: { publicId: string; bytes: number }[] = [];
  readonly destroyed: string[] = [];
  private counter = 0;

  async upload(data: Buffer, options: { folder: string }): Promise<UploadedImage> {
    this.counter += 1;
    const publicId = `${options.folder}/fake-${this.counter}`;
    this.uploads.push({ publicId, bytes: data.length });
    return { publicId, bytes: data.length, width: 100, height: 100, format: 'png' };
  }

  async destroy(publicId: string): Promise<void> {
    this.destroyed.push(publicId);
  }
}

/** Bytes that start with the PNG signature: enough for our magic-byte check (the fake never decodes). */
export function fakePng(size = 200): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, Buffer.alloc(Math.max(0, size - signature.length), 1)]);
}
