import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  _id: String,
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  credentialVersion: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { versionKey: false })

export default mongoose.model('AdminSession', schema)
