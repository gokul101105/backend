import CustomizationOption from '../models/CustomizationOption.js'
import { checkFields, clean, SIZES } from '../operations/utils/validate.js'
import { deleteImage, saveImage } from '../services/imageStore.js'
import { toWebDisplayImage } from '../services/imageProcessing.js'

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
    const rawPrice = clean(req.body?.price)
    const price = rawPrice === '' ? null : Number(rawPrice)

    checkFields({
      ...(categorySlug ? {} : { categorySlug: 'A category is required.' }),
      ...(categoryName ? {} : { categoryName: 'A category name is required.' }),
      ...(enabled && !colors.length ? { colors: 'Add at least one colour to enable this category.' } : {}),
      ...(enabled && !sizes.length ? { sizes: 'Add at least one size to enable this category.' } : {}),
      ...(rawPrice !== '' && (!Number.isFinite(price) || price <= 0) ? { price: 'Enter a price above zero.' } : {}),
      ...(enabled && price === null ? { price: 'Set a custom price before enabling this category.' } : {})
    })

    const saved = await CustomizationOption.findOneAndUpdate(
      { categorySlug },
      { categorySlug, categoryName, enabled, colors, sizes, price },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    )
    res.json(saved)
  } catch (error) {
    next(error)
  }
}

export async function deleteCustomizationOption(req, res, next) {
  try {
    const deleted = await CustomizationOption.findOneAndDelete({ categorySlug: clean(req.params.categorySlug) })
    if (deleted?.imageUrl?.startsWith('/uploads/')) {
      await deleteImage(deleted.imageUrl.slice('/uploads/'.length)).catch(() => {})
    }
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}

export async function uploadCustomizationImage(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose an image file to upload.' })
    const categorySlug = clean(req.params.categorySlug)
    const option = await CustomizationOption.findOne({ categorySlug })
    if (!option) return res.status(404).json({ message: 'Customization category not found.' })

    const { buffer, mimetype } = await toWebDisplayImage(req.file.buffer)
    const imageId = await saveImage({ ...req.file, buffer, mimetype })
    const previousUrl = option.imageUrl
    try {
      option.imageUrl = `/uploads/${imageId}`
      option.imageFileName = clean(req.file.originalname).slice(0, 160)
      await option.save()
    } catch (error) {
      await deleteImage(imageId).catch(() => {})
      throw error
    }
    if (previousUrl?.startsWith('/uploads/')) {
      await deleteImage(previousUrl.slice('/uploads/'.length)).catch(() => {})
    }
    res.status(201).json({ imageUrl: option.imageUrl, imageFileName: option.imageFileName })
  } catch (error) {
    next(error)
  }
}

export async function deleteCustomizationImage(req, res, next) {
  try {
    const option = await CustomizationOption.findOne({ categorySlug: clean(req.params.categorySlug) })
    if (!option) return res.status(404).json({ message: 'Customization category not found.' })
    const previousUrl = option.imageUrl
    option.imageUrl = ''
    option.imageFileName = ''
    await option.save()
    if (previousUrl?.startsWith('/uploads/')) {
      await deleteImage(previousUrl.slice('/uploads/'.length)).catch(() => {})
    }
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}
