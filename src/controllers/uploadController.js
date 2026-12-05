import { getImage, saveImage } from '../services/imageStore.js'

export async function uploadImage(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose an image file to upload.' })
    const id = await saveImage(req.file)
    res.status(201).json({ url: `/uploads/${id}` })
  } catch (error) { next(error) }
}

export async function serveImage(req, res, next) {
  try {
    const image = await getImage(req.params.id)
    if (!image) return res.status(404).end()
    res.set('Content-Type', image.mime)
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Cache-Control', 'public, max-age=31536000, immutable')
    res.send(image.bytes.buffer ?? image.bytes)
  } catch (error) { next(error) }
}
