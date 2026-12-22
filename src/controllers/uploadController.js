import { getImage, saveImage } from '../services/imageStore.js'
import { toWebDisplayImage } from '../services/imageProcessing.js'

export async function uploadImage(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose an image file to upload.' })
    const { buffer, mimetype } = await toWebDisplayImage(req.file.buffer)
    const id = await saveImage({ ...req.file, buffer, mimetype })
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
    if (req.query.download === '1') res.attachment(req.params.id)
    res.send(image.bytes.buffer ?? image.bytes)
  } catch (error) { next(error) }
}
