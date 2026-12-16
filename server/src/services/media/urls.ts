/**
 * Cloudinary delivery URLs with transformations (ADR 0013). The transformation is part of the
 * URL; Cloudinary resizes on the first request and caches the result on its CDN.
 *
 *   c_fill,g_face,w_96,h_96  crop to exactly 96x96, centred on a detected face
 *   c_limit,w_1080           shrink to at most 1080 px wide, never enlarge
 *   f_auto                   best format the browser accepts (AVIF/WebP/JPEG)
 *   q_auto                   compression picked per image to look the same to the eye
 *
 * Delivery transformations also drop the photo's metadata (EXIF), e.g. the GPS location a phone
 * camera stores, so it is not published to everyone who views the image.
 */
export const IMAGE_VARIANTS = {
  avatarSmall: 'c_fill,g_face,w_96,h_96,f_auto,q_auto',
  avatarLarge: 'c_fill,g_face,w_320,h_320,f_auto,q_auto',
  thumb: 'c_fill,w_320,h_320,f_auto,q_auto',
  feed: 'c_limit,w_1080,f_auto,q_auto',
  full: 'c_limit,w_2048,f_auto,q_auto',
  // Portrait phone screen: fit inside 1080x1920 without cropping.
  story: 'c_limit,w_1080,h_1920,f_auto,q_auto',
} as const;

export type ImageVariant = keyof typeof IMAGE_VARIANTS;

export interface AvatarUrls {
  small: string;
  large: string;
}

/** One post image at three sizes: grid thumbnail, feed width, full-screen viewer. */
export interface PostImageUrls {
  thumb: string;
  feed: string;
  full: string;
}

/** Builds URLs for one Cloudinary account. With no cloud name configured, every URL is null. */
export function createImageUrls(cloudName: string | undefined) {
  function url(publicId: string | null | undefined, variant: ImageVariant): string | null {
    if (!cloudName || !publicId) return null;
    return `https://res.cloudinary.com/${cloudName}/image/upload/${IMAGE_VARIANTS[variant]}/${publicId}`;
  }
  return {
    url,
    avatar(publicId: string | null | undefined): AvatarUrls | null {
      const small = url(publicId, 'avatarSmall');
      const large = url(publicId, 'avatarLarge');
      return small && large ? { small, large } : null;
    },
    postImage(publicId: string): PostImageUrls | null {
      const thumb = url(publicId, 'thumb');
      const feed = url(publicId, 'feed');
      const full = url(publicId, 'full');
      return thumb && feed && full ? { thumb, feed, full } : null;
    },
  };
}

export type ImageUrls = ReturnType<typeof createImageUrls>;
