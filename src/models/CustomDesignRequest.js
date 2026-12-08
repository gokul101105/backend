import mongoose from 'mongoose'

const designSideSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  imageUrls: { type: [String], default: [] }
}, { _id: false })

const customDesignRequestSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  category: { type: String, default: '' },
  size: { type: String, default: '' },
  color: { type: String, default: '' },
  qty: { type: Number, default: 1 },
  placement: { type: String, default: '' },
  sides: { type: [designSideSchema], default: [] }
}, { timestamps: true })

export default mongoose.model('CustomDesignRequest', customDesignRequestSchema)
