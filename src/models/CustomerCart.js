import mongoose from 'mongoose'

const itemSchema = new mongoose.Schema({
  productId: { type: String, required: true },
  size: { type: String, required: true },
  qty: { type: Number, required: true }
}, { _id: false })

const schema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
  items: { type: [itemSchema], default: [] },
  couponCode: { type: String, default: null }
}, { timestamps: true })

export default mongoose.model('CustomerCart', schema)
