import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  _id: String,
  customerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  credentialVersion: { type: Number, required: true },
  createdAt: { type: Date, required: true },
  userAgent: { type: String, default: '' },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { versionKey: false })

export default mongoose.model('CustomerSession', schema)
