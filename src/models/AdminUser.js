import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 80 },
  email: { type: String, required: true, unique: true },
  role: { type: String, required: true, enum: ['owner', 'admin', 'staff'] },
  active: { type: Boolean, required: true, default: true },
  mustChangePassword: { type: Boolean, required: true, default: false },
  passwordHash: { type: String, required: true, select: false },
  credentialVersion: { type: Number, required: true, default: 0 }
}, { timestamps: true })

schema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: 'owner' } })

export default mongoose.model('AdminUser', schema)
