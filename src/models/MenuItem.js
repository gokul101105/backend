import mongoose from 'mongoose'

const menuItemSchema = new mongoose.Schema({
  label: { type: String, required: true, trim: true },
  link: { type: String, required: true, trim: true },
  order: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  // null = an ordinary nav/footer link; a preset id (e.g. 'new-arrivals') or
  // 'custom' = a homepage Section item, rendered on Home instead of the nav.
  section: { type: String, default: null }
}, { timestamps: true })

export default mongoose.model('MenuItem', menuItemSchema)
