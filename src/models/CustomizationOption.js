import mongoose from 'mongoose'

const customizationOptionSchema = new mongoose.Schema({
  categorySlug: { type: String, required: true, trim: true, unique: true },
  // Stored directly rather than joined from the real Category collection so
  // an "extra" category (one the admin types in here, with no matching
  // catalogue entry) still has a display name for the storefront to show.
  categoryName: { type: String, required: true, trim: true },
  enabled: { type: Boolean, default: false },
  colors: { type: [String], default: [] },
  sizes: { type: [String], default: [] },
  price: { type: Number, default: null, min: 0.01 },
  imageUrl: { type: String, default: '', trim: true },
  imageFileName: { type: String, default: '', trim: true }
}, { timestamps: true })

export default mongoose.model('CustomizationOption', customizationOptionSchema)
