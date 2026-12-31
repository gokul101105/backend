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
const PREVIEW_SIDES = new Set(['front', 'back'])

function imageIdFromUrl(url) {
  return typeof url === 'string' && url.startsWith('/uploads/') ? url.slice('/uploads/'.length) : null
}

function previewImagesForColors(colors, current = []) {
  const byColor = new Map((Array.isArray(current) ? current : []).map(item => [item.color, item]))
  return colors.map(color => {
    const item = byColor.get(color) ?? {}
    return {
      color,
      frontImageUrl: clean(item.frontImageUrl),
      frontImageFileName: clean(item.frontImageFileName).slice(0, 160),
      backImageUrl: clean(item.backImageUrl),
      backImageFileName: clean(item.backImageFileName).slice(0, 160)
    }
  })
}

function previewImageUrls(rows) {
  return (rows ?? []).flatMap(row => [row.frontImageUrl, row.backImageUrl].map(imageIdFromUrl).filter(Boolean))
}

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

    const current = await CustomizationOption.findOne({ categorySlug })
    const previousPreviewUrls = previewImageUrls(current?.colorPreviewImages)
    const colorPreviewImages = previewImagesForColors(colors, current?.colorPreviewImages)
    const saved = await CustomizationOption.findOneAndUpdate(
      { categorySlug },
      { categorySlug, categoryName, enabled, colors, sizes, price, colorPreviewImages },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    )
    const retainedPreviewUrls = new Set(previewImageUrls(saved.colorPreviewImages))
    await Promise.all(previousPreviewUrls.filter(id => !retainedPreviewUrls.has(id)).map(id => deleteImage(id).catch(() => {})))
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
    await Promise.all(previewImageUrls(deleted?.colorPreviewImages).map(id => deleteImage(id).catch(() => {})))
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}

export async function uploadCustomizationPreviewImage(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose an image file to upload.' })
    const categorySlug = clean(req.params.categorySlug)
    const color = clean(req.params.color).slice(0, MAX_LABEL_LENGTH)
    const side = clean(req.params.side)
    if (!PREVIEW_SIDES.has(side)) return res.status(400).json({ message: 'Preview side must be front or back.' })
    const option = await CustomizationOption.findOne({ categorySlug })
    if (!option) return res.status(404).json({ message: 'Customization category not found.' })
    if (!option.colors.includes(color)) return res.status(400).json({ message: 'Choose a colour configured for this category.' })

    const { buffer, mimetype } = await toWebDisplayImage(req.file.buffer)
    const imageId = await saveImage({ ...req.file, buffer, mimetype })
    const rows = previewImagesForColors(option.colors, option.colorPreviewImages)
    const row = rows.find(item => item.color === color)
    const urlKey = side + 'ImageUrl'
    const nameKey = side + 'ImageFileName'
    const previousUrl = row[urlKey]
    row[urlKey] = `/uploads/${imageId}`
    row[nameKey] = clean(req.file.originalname).slice(0, 160)
    option.colorPreviewImages = rows
    try {
      await option.save()
    } catch (error) {
      await deleteImage(imageId).catch(() => {})
      throw error
    }
    const previousId = imageIdFromUrl(previousUrl)
    if (previousId) await deleteImage(previousId).catch(() => {})
    res.status(201).json({ colorPreviewImages: option.colorPreviewImages })
  } catch (error) { next(error) }
}

export async function deleteCustomizationPreviewImage(req, res, next) {
  try {
    const categorySlug = clean(req.params.categorySlug)
    const color = clean(req.params.color).slice(0, MAX_LABEL_LENGTH)
    const side = clean(req.params.side)
    if (!PREVIEW_SIDES.has(side)) return res.status(400).json({ message: 'Preview side must be front or back.' })
    const option = await CustomizationOption.findOne({ categorySlug })
    if (!option) return res.status(404).json({ message: 'Customization category not found.' })
    const rows = previewImagesForColors(option.colors, option.colorPreviewImages)
    const row = rows.find(item => item.color === color)
    if (!row) return res.status(400).json({ message: 'Choose a colour configured for this category.' })
    const urlKey = side + 'ImageUrl'
    const nameKey = side + 'ImageFileName'
    const previousId = imageIdFromUrl(row[urlKey])
    row[urlKey] = ''
    row[nameKey] = ''
    option.colorPreviewImages = rows
    await option.save()
    if (previousId) await deleteImage(previousId).catch(() => {})
    res.json({ colorPreviewImages: option.colorPreviewImages })
  } catch (error) { next(error) }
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
