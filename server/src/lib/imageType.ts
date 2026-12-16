export type ImageType = 'jpeg' | 'png' | 'webp' | 'gif';

/**
 * Identify an image by its first bytes ("magic numbers"), not by its file name or the
 * Content-Type the client sent: both are chosen by the client and can be lies (e.g. an HTML
 * file named photo.jpg). Every real image format starts with a fixed signature.
 */
export function detectImageType(data: Buffer): ImageType | null {
  // JPEG: FF D8 FF
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A  ("\x89PNG\r\n\x1a\n")
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (data.length >= 8 && png.every((byte, i) => data[i] === byte)) return 'png';
  // GIF: "GIF87a" or "GIF89a"
  const head6 = data.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'gif';
  // WebP: "RIFF" <4-byte size> "WEBP"
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString('ascii') === 'RIFF' &&
    data.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}
