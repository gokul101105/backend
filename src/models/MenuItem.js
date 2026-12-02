import mongoose from 'mongoose'

const menuItemSchema = new mongoose.Schema({
  label: { type: String, required: true, trim: true },
  link: { type: String, required: true, trim: true },
  order: { type: Number, default: 0 },
  active: { type: Boolean, default: true }
}, { timestamps: true })

export default mongoose.model('MenuItem', menuItemSchema)
