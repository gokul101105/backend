import mongoose from 'mongoose'

const designSideSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  imageUrls: { type: [String], default: [] }
}, { _id: false })

const customRequestSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  address: { type: String, default: '' },
  city: { type: String, default: '' },
  category: { type: String, default: '' },
  size: { type: String, default: '' },
  color: { type: String, default: '' },
  qty: { type: Number, default: 1 },
  placement: { type: String, default: '' },
  sides: { type: [designSideSchema], default: [] },
  orderId: { type: String, default: '' },
  status: { type: String, enum: ['draft', 'ordered'], default: 'draft' }
}, { timestamps: true })

export default mongoose.model('CustomRequest', customRequestSchema)
