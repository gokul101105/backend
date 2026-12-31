import mongoose from 'mongoose'

const designSideSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  imageUrls: { type: [String], default: [] }
}, { _id: false })

const previewImageSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  url: { type: String, required: true, trim: true }
}, { _id: false })

const customRequestSchema = new mongoose.Schema({
  // Draft custom designs are created before checkout, so contact details are
  // intentionally empty until the normal cart checkout flow supplies them.
  name: { type: String, default: '', trim: true },
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '' },
  city: { type: String, default: '' },
  category: { type: String, default: '' },
  size: { type: String, default: '' },
  color: { type: String, default: '' },
  qty: { type: Number, default: 1 },
  placement: { type: String, default: '' },
  sides: { type: [designSideSchema], default: [] },
  previewImages: { type: [previewImageSchema], default: [] },
  orderId: { type: String, default: '' },
  status: { type: String, enum: ['draft', 'ordered'], default: 'draft' }
}, { timestamps: true })

export default mongoose.model('CustomRequest', customRequestSchema)
