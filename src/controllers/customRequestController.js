import { ZipArchive } from 'archiver'
import sharp from 'sharp'
import CustomRequest from '../models/CustomRequest.js'
import CustomizationOption from '../models/CustomizationOption.js'
import { getImage, saveImage } from '../services/imageStore.js'
import { checkFields, clean } from '../operations/utils/validate.js'
import { readData } from '../operations/services/database.js'
import { createCustomRequestOrder } from '../operations/services/customRequestOrders.js'

const MAX_SIDES = 6
const MAX_FILES_PER_SIDE = 5
const FIELD_PATTERN = /^design_([a-zA-Z0-9_-]{1,64})$/
const PREVIEW_FIELD_PATTERN = /^preview_([a-zA-Z0-9_-]{1,64})$/

function previewMetaFromBody(value) {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry.key === 'string' && typeof entry.label === 'string') : []
  } catch {
    return []
  }
}

async function savePreviewImages(filesByKey, metadata) {
  return Promise.all(metadata.map(async (entry) => {
    const file = filesByKey.get(entry.key)?.[0]
    if (!file) return null
    const id = await saveImage(file)
    return { key: clean(entry.key), label: clean(entry.label), url: `/uploads/${id}` }
  })).then((rows) => rows.filter(Boolean))
}

// The storefront can't know its field names upfront (a customer may add
// "sides" like a sleeve or pocket beyond front/back), so every file rides in
// under `design_<key>` and upload.any() takes whatever arrives; `sidesMeta`
// (a small JSON array of {key,label}) is what turns that flat file list back
// into an ordered, labelled set of sides.
export async function createCustomRequest(req, res, next) {
  try {
    const name = clean(req.body?.name)
    const phone = clean(req.body?.phone)
    const address = clean(req.body?.address)
    const city = clean(req.body?.city)

    let sidesMeta
    try {
      sidesMeta = JSON.parse(req.body?.sidesMeta || '[]')
    } catch {
      sidesMeta = []
    }
    if (!Array.isArray(sidesMeta)) sidesMeta = []
    sidesMeta = sidesMeta
      .filter((s) => s && typeof s.key === 'string' && typeof s.label === 'string')
      .slice(0, MAX_SIDES)

    const filesByKey = new Map()
    const previewFilesByKey = new Map()
    for (const file of req.files ?? []) {
      const match = FIELD_PATTERN.exec(file.fieldname)
      if (match) {
        const key = match[1]
        const list = filesByKey.get(key) ?? []
        if (list.length < MAX_FILES_PER_SIDE) list.push(file)
        filesByKey.set(key, list)
        continue
      }
      const previewMatch = PREVIEW_FIELD_PATTERN.exec(file.fieldname)
      if (previewMatch) previewFilesByKey.set(previewMatch[1], [file])
    }

    const totalFiles = sidesMeta.reduce((sum, s) => sum + (filesByKey.get(s.key)?.length ?? 0), 0)
    const category = clean(req.body?.category)
    const size = clean(req.body?.size)
    const color = clean(req.body?.color)

    // Which categories, colours and sizes are offered for customization is
    // admin-configured (see CustomizationOption / the admin's "Custom" content
    // tab) — re-check the submission against it server-side so a stale page
    // or a direct API call can't request a combination the admin never
    // enabled. The order price itself comes from the catalogue category's
    // own Default price (Catalogue → Categories), the same field used to
    // price new products in that category.
    const option = category ? await CustomizationOption.findOne({ categorySlug: category, enabled: true }) : null
    const categoryData = category ? await readData(data => ({
      category: data.categories.find((row) => row.slug === category),
      fallbackPrice: data.products.find((row) => row.category === category && row.status === 'published')?.price
    })) : null
    const categoryRecord = categoryData?.category
    const price = option?.price ?? categoryRecord?.defaultPrice ?? categoryData?.fallbackPrice
    checkFields({
      ...(name ? {} : { name: 'Enter your name.' }),
      ...(phone ? {} : { phone: 'Enter a phone number.' }),
      ...(!address || address.length > 500 ? { address: 'Enter a delivery address up to 500 characters.' } : {}),
      ...(!city || city.length > 100 ? { city: 'Enter a city up to 100 characters.' } : {}),
      ...(totalFiles ? {} : { design: 'Upload at least one design to continue.' }),
      ...(option ? {} : { category: 'This garment is not available for customization right now.' }),
      ...(option && !price ? { category: 'This garment needs a default price set before it can be ordered.' } : {}),
      ...(option && !option.colors.includes(color) ? { color: 'Choose an available colour.' } : {}),
      ...(option && !option.sizes.includes(size) ? { size: 'Choose an available size.' } : {})
    })

    const sides = await Promise.all(
      sidesMeta.map(async (s) => {
        const files = filesByKey.get(s.key) ?? []
        const imageUrls = await Promise.all(files.map((f) => saveImage(f).then((id) => `/uploads/${id}`)))
        return { key: clean(s.key), label: clean(s.label), imageUrls }
      })
    )
    const previewImages = await savePreviewImages(previewFilesByKey, previewMetaFromBody(req.body?.previewMeta))
    const qty = Number(req.body?.qty) || 1
    const placement = clean(req.body?.placement)

    // The category already carries a validated price, so this becomes a
    // real order immediately — it shows up in Orders like any other order,
    // with no separate admin step.
    const order = await createCustomRequestOrder({ name, phone, address, city, category, color, size, qty, placement, sides, previewImages }, price)

    const saved = await CustomRequest.create({
      name,
      phone,
      address,
      city,
      category,
      size,
      color,
      qty,
      placement,
      sides,
      previewImages,
      orderId: order.orderId,
      status: 'ordered'
    })
    res.status(201).json(saved)
  } catch (error) {
    next(error)
  }
}

// Cart-first custom flow. Artwork is persisted as a draft and is converted
// into a normal paid storefront order only by POST /api/orders at checkout.
export async function createCustomRequestDraft(req, res, next) {
  try {
    let sidesMeta
    try { sidesMeta = JSON.parse(req.body?.sidesMeta || '[]') } catch { sidesMeta = [] }
    if (!Array.isArray(sidesMeta)) sidesMeta = []
    sidesMeta = sidesMeta.filter((s) => s && typeof s.key === 'string' && typeof s.label === 'string').slice(0, MAX_SIDES)

    const filesByKey = new Map()
    const previewFilesByKey = new Map()
    for (const file of req.files ?? []) {
      const match = FIELD_PATTERN.exec(file.fieldname)
      if (match) {
        const list = filesByKey.get(match[1]) ?? []
        if (list.length < MAX_FILES_PER_SIDE) list.push(file)
        filesByKey.set(match[1], list)
        continue
      }
      const previewMatch = PREVIEW_FIELD_PATTERN.exec(file.fieldname)
      if (previewMatch) previewFilesByKey.set(previewMatch[1], [file])
    }
    const totalFiles = sidesMeta.reduce((sum, side) => sum + (filesByKey.get(side.key)?.length ?? 0), 0)
    const category = clean(req.body?.category)
    const size = clean(req.body?.size)
    const color = clean(req.body?.color)
    const quantity = Number(req.body?.qty) || 1
    const placement = clean(req.body?.placement)
    const option = category ? await CustomizationOption.findOne({ categorySlug: category, enabled: true }) : null
    const categoryData = category ? await readData(data => ({
      category: data.categories.find((row) => row.slug === category),
      fallbackPrice: data.products.find((row) => row.category === category && row.status === 'published')?.price
    })) : null
    const categoryRecord = categoryData?.category
    const price = option?.price ?? categoryRecord?.defaultPrice ?? categoryData?.fallbackPrice

    checkFields({
      ...(totalFiles ? {} : { design: 'Upload at least one design to continue.' }),
      ...(option ? {} : { category: 'This garment is not available for customization right now.' }),
      ...(option && !price ? { price: 'Set a custom price for this garment in the admin Custom tab.' } : {}),
      ...(option && !option.colors.includes(color) ? { color: 'Choose an available colour.' } : {}),
      ...(option && !option.sizes.includes(size) ? { size: 'Choose an available size.' } : {}),
      ...(!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20 ? { qty: 'Choose a quantity from 1 to 20.' } : {})
    })

    const sides = await Promise.all(sidesMeta.map(async (side) => {
      const files = filesByKey.get(side.key) ?? []
      const imageUrls = await Promise.all(files.map((file) => saveImage(file).then((id) => `/uploads/${id}`)))
      return { key: clean(side.key), label: clean(side.label), imageUrls }
    }))
    const previewImages = await savePreviewImages(previewFilesByKey, previewMetaFromBody(req.body?.previewMeta))
    const saved = await CustomRequest.create({ category, size, color, qty: quantity, placement, sides, status: 'draft', orderId: '' })
    saved.previewImages = previewImages
    await saved.save()
    const images = sides.flatMap((side) => side.imageUrls.map((url) => ({ url, label: side.label })))
    res.status(201).json({
      customRequestId: saved._id.toString(),
      productName: `Custom ${categoryRecord?.name ?? option.categoryName}`,
      category,
      categoryName: categoryRecord?.name ?? option.categoryName,
      color,
      size,
      qty: quantity,
      price: Number(price),
      images,
      previewImages,
      instructions: placement,
    })
  } catch (error) {
    next(error)
  }
}

export async function listCustomRequests(req, res, next) {
  try {
    const requests = await CustomRequest.find().sort({ createdAt: -1 })
    res.json(requests)
  } catch (error) {
    next(error)
  }
}

function imageIdFromUrl(url) {
  return url.startsWith('/uploads/') ? url.slice('/uploads/'.length) : null
}

function safeFileSegment(value) {
  return value.replace(/[^a-zA-Z0-9 _-]+/g, '-').trim() || 'design'
}

// Every uploaded design — PNG, JPG or WEBP — is re-encoded to real PNG pixel
// data here (not just renamed) so the admin always gets back a consistent,
// genuinely valid .png regardless of what the customer originally uploaded.
export async function downloadCustomRequestDesigns(req, res, next) {
  try {
    const request = await CustomRequest.findById(req.params.id)
    if (!request) {
      const error = new Error('Custom request not found.')
      error.status = 404
      throw error
    }

    const entries = []
    for (const side of request.sides) {
      side.imageUrls.forEach((url, index) => {
        const id = imageIdFromUrl(url)
        if (id) entries.push({ id, name: `${safeFileSegment(side.label || side.key)}-${side.key}-${index + 1}.png` })
      })
    }
    if (!entries.length) {
      const error = new Error('This request has no uploaded designs.')
      error.status = 404
      throw error
    }

    res.set('Content-Type', 'application/zip')
    res.set('Content-Disposition', `attachment; filename="${request._id}-designs.zip"`)

    const archive = new ZipArchive({ zlib: { level: 9 } })
    archive.on('error', next)
    archive.pipe(res)

    for (const entry of entries) {
      const image = await getImage(entry.id)
      if (!image) continue
      const buffer = Buffer.isBuffer(image.bytes) ? image.bytes : Buffer.from(image.bytes.buffer ?? image.bytes.value())
      const png = await sharp(buffer).png().toBuffer()
      archive.append(png, { name: entry.name })
    }

    await archive.finalize()
  } catch (error) {
    next(error)
  }
}
