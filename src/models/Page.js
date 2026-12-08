import mongoose from 'mongoose'

const pageSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true, trim: true },
  title: { type: String, required: true, trim: true },
  body: { type: String, default: '' }
}, { timestamps: true })

export default mongoose.model('Page', pageSchema)
