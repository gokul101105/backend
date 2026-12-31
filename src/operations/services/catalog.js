import { collectionService, findRecord, readData, writeData } from './database.js'
import { ADJUSTMENT_REASONS } from './seed.js'
import { checkFields, clean, imageUrlAllowed, makeId, numeric, SIZES, whole } from '../utils/validate.js'
import { slugify, uniqueValue } from '../utils/slug.js'
import { nextProductSku, suggestVariantSku } from '../utils/sku.js'
import { productSkus, variantSnapshot } from '../utils/variants.js'
import { catalogueMediaKeys } from '../utils/catalogueImages.js'
import { deleteImage } from '../../services/imageStore.js'

function prepareImages(input, fields, key) {
  const images = (input ?? []).map(image => ({
    url: clean(typeof image === 'string' ? image : image.url),
    fileName: clean(image.fileName)
  })).filter(image => image.url || image.fileName)
  if (images.length > 6 || images.some(image => !imageUrlAllowed(image.url))) fields[key] = 'Use up to six images with valid URLs.'
  return images
}

function prepareVariants(input, baseSku, taken, fields) {
  if (!input.variants?.length) {
    fields.variants = 'Add at least one colour.'
    return []
  }
  const reserved = new Set([...taken, ...input.variants.map(variant => clean(variant.sku).toUpperCase()).filter(Boolean)])
  const claimedSkus = new Set()
  const claimedColors = new Set()
  const claimedIds = new Set()
  return input.variants.map((variant, index) => {
    const id = variant.id || makeId('variant')
    const key = field => id + '.' + field
    const color = clean(variant.color)
    const colorKey = color.toLowerCase()
    const hex = clean(variant.hex).toLowerCase()
    const sku = clean(variant.sku).toUpperCase() || suggestVariantSku(baseSku, color, index === 0, reserved)
    if (claimedIds.has(id)) fields.variants = 'Each colour must have a unique variant ID.'
    if (!color) fields[key('color')] = 'Choose a colour.'
    else if (claimedColors.has(colorKey)) fields[key('color')] = 'This colour is already on the product.'
    if (!/^#[0-9a-f]{6}$/.test(hex)) fields[key('hex')] = 'Choose a colour swatch.'
    if (!sku) fields[key('sku')] = 'Enter a SKU or a base SKU and colour.'
    else if (taken.has(sku) || claimedSkus.has(sku)) fields[key('sku')] = 'This SKU is already in use.'
    claimedIds.add(id)
    claimedColors.add(colorKey)
    claimedSkus.add(sku)
    reserved.add(sku)

    const priceOverride = clean(variant.priceOverride) ? Number(variant.priceOverride) : null
    const mrpOverride = clean(variant.mrpOverride) ? Number(variant.mrpOverride) : null
    if (priceOverride !== null && (!Number.isFinite(priceOverride) || priceOverride <= 0)) {
      fields[key('priceOverride')] = 'Enter a price above zero or leave it blank.'
    }
    if (mrpOverride !== null && (!Number.isFinite(mrpOverride) || mrpOverride <= 0)) {
      fields[key('mrpOverride')] = 'Enter an MRP above zero or leave it blank.'
    }
    if (!fields.price && !fields.mrp && !fields[key('priceOverride')] && !fields[key('mrpOverride')]
      && (priceOverride ?? Number(input.price)) > (mrpOverride ?? Number(input.mrp))) {
      fields[key('priceOverride')] = 'This colour’s price cannot exceed its MRP.'
    }
    const stock = Object.fromEntries(SIZES.map(size => {
      const units = variant.stock?.[size]
      if (!whole(units) || Number(units) < 0) fields[key(size)] = 'Enter a whole number of zero or more.'
      return [size, Number(units)]
    }))
    return { id, color, hex, sku, stock, priceOverride, mrpOverride, images: prepareImages(variant.images, fields, key('images')) }
  })
}

function nextProductId(products) {
  const highest = (products ?? []).reduce((max, product) => {
    const number = Number(/^p(\d+)$/i.exec(product.id ?? '')?.[1] ?? 0)
    return Math.max(max, number)
  }, 0)
  return 'p' + String(highest + 1)
}

function productRecord(data, input, current) {
  const name = clean(input.name)
  const slug = clean(input.slug)
  const category = clean(input.category)
  const designId = clean(input.designId) || null
  const mrp = !current && !clean(input.mrp) ? input.price : input.mrp
  const group = data.categories.find(item => item.slug === category)
  const sku = clean(input.sku).toUpperCase() || (!current ? nextProductSku(group?.skuPrefix, data.products) : '')
  const fields = {}
  const taken = new Set(data.products.filter(item => item.id !== current?.id).flatMap(productSkus).map(value => value.toUpperCase()))
  const images = prepareImages(input.images, fields, 'images')
  if (name.length < 3 || name.length > 80) fields.name = 'Enter a name from 3 to 80 characters.'
  if (!slug || slug !== slugify(slug)) fields.slug = 'Use lowercase letters, numbers, and hyphens.'
  else if (data.products.some(item => item.id !== current?.id && item.slug === slug)) fields.slug = 'This slug is already in use.'
  if (!sku) fields.sku = 'Enter a SKU.'
  else if (taken.has(sku)) fields.sku = 'This SKU is already in use.'
  if (!group) fields.category = 'Choose a category.'
  if (designId && !data.designs.some(item => item.id === designId)) fields.designId = 'Choose an existing print design.'
  if (!numeric(input.price) || Number(input.price) <= 0) fields.price = 'Price must be above zero.'
  if (!numeric(mrp) || Number(mrp) <= 0) fields.mrp = 'Enter an MRP above zero.'
  else if (!fields.price && Number(input.price) > Number(mrp)) fields.price = 'Price cannot exceed MRP.'
  const variants = prepareVariants({ ...input, mrp }, sku, taken, fields)
  if (!['draft', 'published'].includes(input.status)) fields.status = 'Choose draft or published.'
  checkFields(fields)
  const now = new Date().toISOString()
  return {
    id: current?.id ?? nextProductId(data.products), name, slug, sku, description: clean(input.description),
    category, designId, price: Number(input.price), mrp: Number(mrp), variants,
    tags: [...new Set((input.tags ?? []).map(clean).filter(Boolean))], images,
    imageUrl: images[0]?.url ?? '', status: input.status, createdAt: current?.createdAt ?? now, updatedAt: now
  }
}

export const products = collectionService('products', 'id', productRecord, (data, product) => {
  if (data.orders.some(order => order.items.some(item => item.productId === product.id))) {
    const error = new Error('This product is in an order. You can unpublish it instead.')
    error.code = 'PRODUCT_IN_ORDER'
    throw error
  }
  for (const collection of data.collections) collection.productIds = collection.productIds.filter(id => id !== product.id)
})

products.update = (id, changes, { expectedStock = {}, removedVariantIds = [], variantOrder } = {}) => writeData(data => {
  const current = findRecord(data.products, 'id', id)
  const existing = new Map(current.variants.map(variant => [variant.id, variant]))
  const fields = {}
  for (const [variantId, stock] of Object.entries(expectedStock)) {
    const variant = existing.get(variantId)
    if (!variant) fields.variants = 'A colour changed while this form was open. Reopen the product before saving.'
    for (const [size, units] of Object.entries(stock)) {
      if (variant && variant.stock[size] !== units) {
        fields[removedVariantIds.includes(variantId) ? 'variants' : variantId + '.' + size] =
          'Stock changed while this form was open. Reopen the product and review its stock.'
      }
    }
  }
  if (removedVariantIds.some(variantId => data.orders.some(order =>
    order.items.some(item => item.productId === id && item.variantId === variantId)))) {
    fields.variants = 'A colour used in an order cannot be removed.'
  }
  checkFields(fields)
  for (const variantId of removedVariantIds) existing.delete(variantId)
  for (const patch of changes.variants ?? []) {
    const variantId = patch.id || makeId('variant')
    const previous = existing.get(variantId)
    if (!previous && patch.id && !patch.stock) checkFields({ variants: 'A colour was removed. Reopen the product before saving.' })
    existing.set(variantId, { ...previous, ...patch, id: variantId, stock: { ...previous?.stock, ...patch.stock } })
  }
  const variants = [...new Set([...(variantOrder ?? []), ...existing.keys()])]
    .filter(variantId => existing.has(variantId)).map(variantId => existing.get(variantId))
  const next = productRecord(data, { ...current, ...changes, variants }, current)
  Object.assign(current, next)
  return current
})

products.duplicate = id => writeData(data => {
  const original = findRecord(data.products, 'id', id)
  const copy = productRecord(data, {
    ...original,
    name: original.name.slice(0, 73).trimEnd() + ' (copy)',
    slug: uniqueValue(original.slug + '-copy', new Set(data.products.map(item => item.slug))),
    sku: uniqueValue(original.sku + '-COPY', new Set(data.products.flatMap(productSkus).map(value => value.toUpperCase()))),
    variants: original.variants.map(variant => ({ ...variant, id: '', sku: '' })),
    status: 'draft'
  })
  data.products.push(copy)
  return copy
})

products.setStatus = (ids, status) => writeData(data => {
  if (!['draft', 'published'].includes(status)) throw new Error('Choose draft or published.')
  const now = new Date().toISOString()
  return [...new Set(ids)].map(id => {
    const item = findRecord(data.products, 'id', id)
    Object.assign(item, { status, updatedAt: now })
    return item
  })
})

function groupingRecord(type, data, input, current) {
  const name = clean(input.name)
  const slug = clean(input.slug)
  const status = input.status ?? 'active'
  const fields = {}
  if (!name) fields.name = 'Enter a name.'
  if (!slug || slug !== slugify(slug)) fields.slug = 'Use lowercase letters, numbers, and hyphens.'
  else if (current && current.slug !== slug) fields.slug = 'The slug is locked after creation.'
  else if (data[type].some(item => item.slug !== current?.slug && item.slug === slug)) fields.slug = 'This slug is already in use.'
  if (!['active', 'inactive'].includes(status)) fields.status = 'Choose Active or Inactive.'
  const row = { slug, name, status, order: current?.order ?? Math.max(-1, ...data[type].map(item => item.order)) + 1 }
  if (type === 'categories') {
    const defaultPrice = clean(input.defaultPrice)
    const skuPrefix = clean(input.skuPrefix).toUpperCase()
    if (defaultPrice && (!numeric(defaultPrice) || Number(defaultPrice) <= 0)) {
      fields.defaultPrice = 'Enter a default price above zero or leave it blank.'
    }
    if (skuPrefix && !/^[A-Z0-9]{1,12}$/.test(skuPrefix)) fields.skuPrefix = 'Use up to 12 letters or numbers.'
    else if (skuPrefix && data.categories.some(item => item.slug !== current?.slug && item.skuPrefix === skuPrefix)) {
      fields.skuPrefix = 'This SKU prefix is already in use.'
    }
    row.defaultPrice = defaultPrice ? Number(defaultPrice) : null
    row.skuPrefix = skuPrefix
  }
  if (type === 'collections') {
    row.description = clean(input.description)
    // Drop any id that no longer matches a real product (e.g. it was deleted
    // since this collection was last saved) instead of blocking the save —
    // a stale reference shouldn't prevent something as simple as toggling
    // Active/Inactive. Mirrors the pruning already done when a product is
    // deleted (see the products.remove beforeRemove hook below).
    row.productIds = [...new Set(input.productIds ?? [])].filter(id => data.products.some(product => product.id === id))
  }
  checkFields(fields)
  return row
}

export const categories = collectionService('categories', 'slug', (...args) => groupingRecord('categories', ...args), (data, category) => {
  if (data.products.some(product => product.category === category.slug)) throw new Error('Move the products to another category before deleting this category.')
  delete data.content[catalogueMediaKeys.categories][category.slug]
})
export const collections = collectionService('collections', 'slug', (...args) => groupingRecord('collections', ...args), (data, collection) => {
  delete data.content[catalogueMediaKeys.collections][collection.slug]
})

// Clean up the collection's uploaded image bytes (a separate Mongo
// collection, outside the operational_records transaction above) once the
// collection record itself is gone — best effort, same tolerance as other
// secondary cleanups in this file.
const removeCollection = collections.remove
collections.remove = async slug => {
  const media = await readData(data => data.content[catalogueMediaKeys.collections][slug])
  const removed = await removeCollection(slug)
  if (media?.imageId) await deleteImage(media.imageId).catch(() => {})
  return removed
}
// A section's slug doubles as the literal tag string stored in a product's
// tags[] array — many-to-many, not exclusive like a category — so deleting
// a section is never blocked by existing usage; the tag string just becomes
// a harmless orphaned entry on any product that already had it, same
// tolerance the backend already has for arbitrary tag strings.
export const sections = collectionService('sections', 'slug', (...args) => groupingRecord('sections', ...args))

export const reorder = (type, ids) => writeData(data => {
  if (!['categories', 'collections', 'sections'].includes(type)) throw new Error('This list cannot be reordered here.')
  if (new Set(ids).size !== data[type].length || ids.length !== data[type].length) throw new Error('The list changed. Reload it and try reordering again.')
  data[type] = ids.map((id, order) => ({ ...findRecord(data[type], 'slug', id), order }))
  return data[type]
})

export const inventoryLog = collectionService('inventory-log', 'id', (_data, input, current) => {
  const fields = {}
  if (!SIZES.includes(input.size)) fields.size = 'Choose a size.'
  if (!whole(input.change) || Number(input.change) === 0) fields.change = 'Enter a nonzero whole adjustment.'
  if (!clean(input.reason)) fields.reason = 'Enter a reason.'
  checkFields(fields)
  return {
    id: current?.id ?? makeId('adjustment'), productId: clean(input.productId), variantId: input.variantId ?? null,
    color: clean(input.color), sku: clean(input.sku), size: input.size, change: Number(input.change),
    reason: clean(input.reason), at: clean(input.at) || new Date().toISOString()
  }
})

function stockVariant(product, variantId) {
  const variant = product.variants.find(item => item.id === variantId)
  if (!variant) throw new Error('This colour variant could not be found.')
  return variant
}

export function changeStock(data, productId, variantId, size, change, reason, at = new Date().toISOString()) {
  const product = findRecord(data.products, 'id', productId)
  const variant = stockVariant(product, variantId)
  const next = variant.stock[size] + change
  if (!Number.isSafeInteger(next) || next < 0) checkFields({ quantity: 'This adjustment would leave an invalid stock level.' })
  variant.stock[size] = next
  product.updatedAt = at
  data['inventory-log'].push({ id: makeId('adjustment'), productId, ...variantSnapshot(variant), size, change, reason, at })
  return product
}

export const adjustStock = (productId, variantId, size, change, reason) => writeData(data => {
  const fields = {}
  if (!SIZES.includes(size)) fields.size = 'Choose a size.'
  if (!whole(change) || Number(change) === 0) fields.quantity = 'Enter a whole quantity above zero.'
  if (!ADJUSTMENT_REASONS.includes(reason)) fields.reason = 'Choose an adjustment reason.'
  checkFields(fields)
  return changeStock(data, productId, variantId, size, Number(change), reason)
})

export const adjustVariantStock = (productId, variantId, stockChanges, reason) => writeData(data => {
  const product = findRecord(data.products, 'id', productId)
  const variant = stockVariant(product, variantId)
  const fields = {}
  const changes = []
  if (!ADJUSTMENT_REASONS.includes(reason)) fields.reason = 'Choose an adjustment reason.'

  for (const [size, edit] of Object.entries(stockChanges ?? {})) {
    const quantity = Number(edit?.quantity)
    const expected = Number(edit?.expected)
    if (!SIZES.includes(size)) fields.stock = 'Choose a valid size.'
    else if (!whole(edit?.quantity) || quantity < 0) fields[size] = 'Enter a whole number of zero or more.'
    else if (!whole(edit?.expected) || expected < 0) fields[size] = 'Reopen the adjustment to load the current stock count.'
    else if (quantity === expected) continue
    else if (variant.stock[size] !== expected) fields[size] = 'Stock changed. Close and reopen the adjustment to see the latest count.'
    else changes.push([size, quantity - expected])
  }
  checkFields(fields)
  if (!changes.length) checkFields({ stock: 'Change at least one stock count.' })
  const at = new Date().toISOString()
  for (const [size, change] of changes) changeStock(data, productId, variantId, size, change, reason, at)
  return product
})
