import 'dotenv/config'
import { connectDB } from '../config/db.js'
import mongoose from 'mongoose'
import { toWebDisplayImage } from '../services/imageProcessing.js'
import CustomRequest from '../models/CustomRequest.js'

const DRY_RUN = process.argv.includes('--dry-run')

function idFromUploadUrl(url) {
  const match = /^\/uploads\/(.+)$/.exec(url ?? '')
  return match ? match[1] : null
}

// One-time backfill: re-encodes already-uploaded images down to web display
// size (see imageProcessing.js) in place. The _id (the "/uploads/<id>" path
// every product/category/banner/collection record already stores) never
// changes, so nothing that references it needs updating — only the stored
// bytes/mime shrink.
//
// saveImage() (services/imageStore.js) is called from exactly two places:
// uploadController.js (admin catalogue/banner/category photos — these are
// what this script should shrink) and customRequestController.js (a
// customer's own print artwork, which must keep its original resolution for
// the print vendor — this script must never touch those). Since those are
// the only two writers, anything NOT referenced by a CustomRequest's
// imageUrls is safe to reprocess by elimination.
async function run() {
  await connectDB()
  const collection = mongoose.connection.db.collection('uploaded_images')

  const customRequests = await CustomRequest.find({}, { sides: 1 }).lean()
  const printArtworkIds = new Set()
  for (const request of customRequests) {
    for (const side of request.sides ?? []) {
      for (const url of side.imageUrls ?? []) {
        const id = idFromUploadUrl(url)
        if (id) printArtworkIds.add(id)
      }
    }
  }
  console.log(`Excluding ${printArtworkIds.size} print-artwork image(s) referenced by custom orders.`)
  if (DRY_RUN) console.log('--dry-run: no writes will be made.')

  const cursor = collection.find({})
  let processed = 0
  let savedBytes = 0
  let skipped = 0

  while (await cursor.hasNext()) {
    const doc = await cursor.next()
    if (printArtworkIds.has(doc._id)) { skipped++; continue }
    const originalBytes = doc.bytes?.buffer ?? doc.bytes
    if (!originalBytes || !originalBytes.length) { skipped++; continue }
    try {
      const { buffer, mimetype } = await toWebDisplayImage(originalBytes)
      if (buffer.length >= originalBytes.length) { skipped++; continue }
      if (!DRY_RUN) await collection.updateOne({ _id: doc._id }, { $set: { bytes: buffer, mime: mimetype } })
      savedBytes += originalBytes.length - buffer.length
      processed++
      console.log(`${doc._id}: ${(originalBytes.length / 1024).toFixed(0)}KB -> ${(buffer.length / 1024).toFixed(0)}KB`)
    } catch (error) {
      console.warn(`${doc._id}: skipped (${error.message})`)
      skipped++
    }
  }

  console.log(`Done. Re-encoded ${processed}, skipped ${skipped}. Saved ${(savedBytes / 1024 / 1024).toFixed(2)} MB.`)
  process.exit(0)
}

run().catch((error) => {
  console.error('Optimization failed:', error)
  process.exit(1)
})
