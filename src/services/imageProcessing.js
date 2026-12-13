import sharp from 'sharp'

// Admin-uploaded catalogue/banner/category photos only need to look good at
// web display sizes — the largest place one is ever shown full-bleed is the
// hero banner (CSS min-height caps out around 630px tall on an ultra-wide
// screen), so there's no reason to ship a multi-megapixel camera/export
// straight to every browser. This is NOT used for customer-submitted custom
// design artwork (customRequestController.js calls saveImage directly) —
// that needs to keep its original resolution/quality for the print vendor.
const MAX_DIMENSION = 1600
const WEBP_QUALITY = 82

export async function toWebDisplayImage(buffer) {
  const webp = await sharp(buffer)
    .rotate() // apply EXIF orientation before stripping metadata
    .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer()
  return { buffer: webp, mimetype: 'image/webp' }
}
