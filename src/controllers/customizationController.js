import CustomizationOption from '../models/CustomizationOption.js'
import { checkFields, clean, SIZES } from '../operations/utils/validate.js'

// The storefront's/admin's shared colour palette (lib/swatches.js, admin's
// ProductForm.jsx standardColours) — picking one of these renders as a real
// swatch; an admin can still type an "extra" colour or size beyond these
// lists (see MAX_ITEMS below), it just falls back to a plain grey swatch.
export const CUSTOMIZATION_COLORS = [
  'Beige', 'Black', 'Blue', 'Brown', 'Cream', 'Green', 'Grey', 'Maroon',
  'Navy', 'Olive', 'Orange', 'Pink', 'Purple', 'Red', 'White', 'Yellow'
]
export const CUSTOMIZATION_SIZES = SIZES

const MAX_ITEMS = 20
const MAX_LABEL_LENGTH = 30

function cleanList(input) {
  if (!Array.isArray(input)) return []
  const seen = new Set()
  for (const raw of input) {
    const value = clean(raw).slice(0, MAX_LABEL_LENGTH)
    if (value) seen.add(value)
    if (seen.size >= MAX_ITEMS) break
  }
  return [...seen]
}

export async function listCustomizationOptions(req, res, next) {
  try {
    const filter = req.query.active === 'true' ? { enabled: true } : {}
    const rows = await CustomizationOption.find(filter).sort({ categorySlug: 1 })
    res.json(rows)
  } catch (error) {
    next(error)
  }
}

export async function saveCustomizationOption(req, res, next) {
  try {
    const categorySlug = clean(req.params.categorySlug)
    const categoryName = clean(req.body?.categoryName).slice(0, MAX_LABEL_LENGTH)
    const enabled = Boolean(req.body?.enabled)
    const colors = cleanList(req.body?.colors)
    const sizes = cleanList(req.body?.sizes)

    checkFields({
      ...(categorySlug ? {} : { categorySlug: 'A category is required.' }),
      ...(categoryName ? {} : { categoryName: 'A category name is required.' }),
      ...(enabled && !colors.length ? { colors: 'Add at least one colour to enable this category.' } : {}),
      ...(enabled && !sizes.length ? { sizes: 'Add at least one size to enable this category.' } : {})
    })

    const saved = await CustomizationOption.findOneAndUpdate(
      { categorySlug },
      { categorySlug, categoryName, enabled, colors, sizes },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    )
    res.json(saved)
  } catch (error) {
    next(error)
  }
}

export async function deleteCustomizationOption(req, res, next) {
  try {
    await CustomizationOption.findOneAndDelete({ categorySlug: clean(req.params.categorySlug) })
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}
