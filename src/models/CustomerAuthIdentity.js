import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  provider: { type: String, enum: ['mobile', 'google'], required: true },
  subject: { type: String, required: true },
  email: { type: String, default: '' }
}, { timestamps: true })

schema.index({ provider: 1, subject: 1 }, { unique: true })
schema.index({ customerId: 1, provider: 1 })

export default mongoose.model('CustomerAuthIdentity', schema)
