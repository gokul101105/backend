import mongoose from 'mongoose'

export const BUTTON_POSITIONS = ['left-bottom', 'right-bottom', 'right-middle', 'left-middle']
export const BUTTON_COLORS = ['white', 'dark', 'outline']

const heroBannerSchema = new mongoose.Schema({
  imageUrl: { type: String, required: true, trim: true },
  imageUrlMobile: { type: String, default: '', trim: true },
  link: { type: String, required: true, trim: true },
  buttonLabel: { type: String, required: true, trim: true, default: 'Shop Now' },
  buttonPosition: { type: String, enum: BUTTON_POSITIONS, default: 'left-middle' },
  buttonColor: { type: String, enum: BUTTON_COLORS, default: 'white' },
  active: { type: Boolean, default: true }
}, { timestamps: true })

export default mongoose.model('HeroBanner', heroBannerSchema)
