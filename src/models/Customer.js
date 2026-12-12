import mongoose from 'mongoose'

const addressSchema = new mongoose.Schema({
  id: { type: String, required: true },
  name: { type: String, default: '' },
  line1: { type: String, required: true },
  city: { type: String, required: true },
  state: { type: String, required: true },
  pincode: { type: String, required: true },
  isDefault: { type: Boolean, default: false }
}, { _id: false })

const customerSchema = new mongoose.Schema({
  phone: { type: String, required: true, unique: true, trim: true },
  name: { type: String, default: '' },
  email: { type: String, default: '' },
  addresses: { type: [addressSchema], default: [] },
  phoneVerifiedAt: { type: Date, default: null },
  status: { type: String, enum: ['active', 'suspended'], default: 'active' },
  lastLoginAt: { type: Date, default: null },
  credentialVersion: { type: Number, default: 0 }
}, { timestamps: true })

export default mongoose.model('Customer', customerSchema)
