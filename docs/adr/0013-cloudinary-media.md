# 0013. Cloudinary for images, uploaded through the API

- Status: Accepted
- Date: 2026-12-16

## Context

Avatars, post images, stories and chat images need storage, a CDN, and resizing for different
places (40 px avatar thumbnails vs. full-screen view). Serving original photos everywhere wastes
bandwidth, especially on mobile.

## Decision

- Store and serve images with **Cloudinary** (free plan: 25 monthly credits shared between storage,
  bandwidth and transformations, checked 2026-12-16).
- **Upload through our API** with `multer` in-memory storage, streamed to Cloudinary. The API enforces
  limits before anything is stored: max file size, allowed types checked by the file's magic bytes
  (not just the client-supplied MIME type), and a per-user upload rate limit.
- Save the Cloudinary `public_id` (not a full URL) in MongoDB; build delivery URLs with transforms
  per context, for example `c_fill,w_96,h_96,f_auto,q_auto` for avatars and `c_limit,w_1080,f_auto,q_auto`
  for feed images. `f_auto` serves WebP/AVIF where supported; `q_auto` picks a visually
  acceptable compression.
- The payload reduction will be measured over a fixed image set (M7); no number is claimed before that.

## Alternatives considered

- **Direct browser-to-Cloudinary signed uploads.** Rejected (for now): saves our server bandwidth,
  but size/type limits then depend on Cloudinary upload-preset settings rather than code we test,
  and it is harder to show in tests. Reasonable to switch to at scale.
- **S3 + an image CDN / Lambda resizing.** Rejected: more pieces to configure (bucket, CDN, resize
  function, IAM) and no comparable free tier for transformations.
- **Local disk storage.** Rejected: free hosts have ephemeral disks (files vanish on redeploy) and
  multiple instances would not share files.

## Consequences

- Upload bandwidth passes through our API (fine at demo scale; noted as a scaling limit).
- Secrets `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.
- Tests mock the Cloudinary client at the boundary so CI needs no Cloudinary account.

## How I would explain this in an interview

"Images go to Cloudinary through my API, so size and type limits are enforced in code I test,
including checking magic bytes. I store only the public_id and generate URLs with per-context
transforms, like a small square crop for avatars, plus f_auto and q_auto so each browser gets the
smallest format it supports."
