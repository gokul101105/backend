import mongoose from 'mongoose'

const linkContextSchema = new mongoose.Schema({
  pendingGoogleSub: { type: String, default: '' },
  pendingGoogleEmail: { type: String, default: '' }
}, { _id: false })

const schema = new mongoose.Schema({
  phone: { type: String, required: true, index: true },
  purpose: { type: String, enum: ['login', 'link', 'change-number', 'order-track'], required: true },
  codeHash: { type: String, required: true },
  salt: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, required: true },
  consumed: { type: Boolean, default: false },
  usedForSignup: { type: Boolean, default: false },
  resendCount: { type: Number, default: 0 },
  lastSentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  linkContext: { type: linkContextSchema, default: undefined }
}, { versionKey: false })

export default mongoose.model('CustomerOtpChallenge', schema)
