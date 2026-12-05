import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'

// Uploaded images live as binary documents in their own Mongo collection —
// not on local disk — so they survive a redeploy/restart on any host and
// don't depend on the app server's local filesystem.
const collection = () => mongoose.connection.db.collection('uploaded_images')

const extensions = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
])

export async function saveImage(file) {
  const id = randomUUID() + (extensions.get(file.mimetype) ?? '')
  await collection().insertOne({
    _id: id,
    mime: file.mimetype,
    bytes: file.buffer,
    createdAt: new Date(),
  })
  return id
}

export const getImage = (id) => collection().findOne({ _id: id })

export const deleteImage = (id) => collection().deleteOne({ _id: id })
