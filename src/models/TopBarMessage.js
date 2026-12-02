import mongoose from 'mongoose'

const topBarMessageSchema = new mongoose.Schema({
  text: { type: String, required: true, trim: true },
  order: { type: Number, default: 0 },
  active: { type: Boolean, default: true }
}, { timestamps: true })

export default mongoose.model('TopBarMessage', topBarMessageSchema)
