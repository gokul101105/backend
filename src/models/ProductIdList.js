import mongoose from 'mongoose'

const productIdListSchema = new mongoose.Schema({
  phone: { type: String, required: true, trim: true },
  kind: { type: String, required: true, enum: ['wishlist', 'recently-viewed'] },
  productIds: { type: [String], default: [] }
}, { timestamps: true })

productIdListSchema.index({ phone: 1, kind: 1 }, { unique: true })

export default mongoose.model('ProductIdList', productIdListSchema)
