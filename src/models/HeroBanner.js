import mongoose from 'mongoose'

const heroBannerSchema = new mongoose.Schema({
  eyebrow: { type: String, default: '', trim: true },
  title: { type: String, required: true, trim: true },
  text: { type: String, default: '', trim: true },
  link: { type: String, required: true, trim: true },
  imageUrl: { type: String, required: true, trim: true },
  imageUrlMobile: { type: String, default: '', trim: true },
  order: { type: Number, default: 0 },
  active: { type: Boolean, default: true }
}, { timestamps: true })

export default mongoose.model('HeroBanner', heroBannerSchema)
