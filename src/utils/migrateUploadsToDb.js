import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { connectDB } from '../config/db.js'
import mongoose from 'mongoose'

const mimeByExt = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
const uploadsDir = path.join(process.cwd(), 'uploads')

async function run() {
  await connectDB()
  const collection = mongoose.connection.db.collection('uploaded_images')
  const files = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : []
  let migrated = 0
  for (const filename of files) {
    const ext = path.extname(filename).toLowerCase()
    const mime = mimeByExt[ext]
    if (!mime) continue
    const bytes = fs.readFileSync(path.join(uploadsDir, filename))
    await collection.updateOne(
      { _id: filename },
      { $setOnInsert: { _id: filename, mime, bytes, createdAt: new Date() } },
      { upsert: true }
    )
    migrated++
    console.log('Migrated', filename, `(${bytes.length} bytes)`)
  }
  console.log(`Done. Migrated ${migrated} of ${files.length} files into MongoDB.`)
  process.exit(0)
}

run().catch((error) => {
  console.error('Migration failed:', error)
  process.exit(1)
})
