import { deleteImage, getImage, saveImage } from '../services/imageStore.js'
import { toWebDisplayImage } from '../services/imageProcessing.js'
import { clearCollectionImage, getCollectionImageId, setCollectionImage } from '../operations/services/storefrontCatalogue.js'

// Upsert: handles both "no image yet" (create) and "replace the existing
// one" (update) the same way, since setCollectionImage always overwrites
// whatever imageId was there and hands back the previous one to clean up.
export async function uploadCollectionImage(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose an image file to upload.' })
    const { buffer, mimetype } = await toWebDisplayImage(req.file.buffer)
    const imageId = await saveImage({ ...req.file, buffer, mimetype })
    const { previousImageId } = await setCollectionImage(req.params.slug, imageId)
    if (previousImageId) await deleteImage(previousImageId).catch(() => {})
    res.status(201).json({ imageUrl: `/api/collections/${req.params.slug}/image` })
  } catch (error) { next(error) }
}

export async function deleteCollectionImage(req, res, next) {
  try {
    const { previousImageId } = await clearCollectionImage(req.params.slug)
    if (previousImageId) await deleteImage(previousImageId).catch(() => {})
    res.status(204).end()
  } catch (error) { next(error) }
}

// Public, unauthenticated — mirrors serveImage/uploadController.js so
// storefront <img> tags can load it without an admin session.
export async function getCollectionImage(req, res, next) {
  try {
    const imageId = await getCollectionImageId(req.params.slug)
    const image = imageId ? await getImage(imageId) : null
    if (!image) return res.status(404).end()
    res.set('Content-Type', image.mime)
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Cache-Control', 'public, max-age=31536000, immutable')
    res.send(image.bytes.buffer ?? image.bytes)
  } catch (error) { next(error) }
}
