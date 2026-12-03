import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'

const collection = () => mongoose.connection.db.collection('private_order_artwork')
const allowed = new Map([
  ['image/jpeg', bytes => bytes.length > 3 && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))],
  ['image/png', bytes => bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))],
  ['image/webp', bytes => bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP']
])

export const initArtwork = () => collection().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export async function saveArtwork(file, ownerId) {
  if (!file || !allowed.get(file.mimetype)?.(file.buffer)) {
    throw Object.assign(new Error('Choose a valid JPG, PNG, or WEBP image.'), { status: 400 })
  }
  const id = randomUUID()
  const name = file.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 150) || 'Artwork'
  await collection().insertOne({
    _id: id, name, mime: file.mimetype, bytes: file.buffer, ownerId,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
  })
  return { id, name }
}

export const getArtwork = (id, ownerId) => collection().findOne({
  _id: id, $or: [{ orderId: { $exists: true } }, { ownerId, expiresAt: { $gt: new Date() } }]
})

export async function attachArtwork(id, orderId, ownerId, session) {
  return collection().findOneAndUpdate({
    _id: id, ownerId, orderId: { $exists: false }, expiresAt: { $gt: new Date() }
  }, { $set: { orderId }, $unset: { expiresAt: '' } }, {
    session, projection: { name: 1 }
  })
}
