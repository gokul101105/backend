import { authError } from '../../services/adminAuth.js'
import { isLow, SIZES, checkFields, clean, numeric, whole } from '../utils/validate.js'
import { localDate } from '../utils/date.js'
import { totalStock } from '../utils/variants.js'
import { importData, readData, writeData } from './database.js'
import { isOpenReturn, RETURN_STATUSES } from './returns.js'
import { ORDER_FLOW } from './seed.js'
import { canCancel } from './workflows.js'
import { catalogueMediaKeys } from '../utils/catalogueImages.js'

function prepareSettings(input) {
  const { storeName, email, phone, address } = Object.fromEntries(
    ['storeName', 'email', 'phone', 'address'].map(key => [key, clean(input[key])])
  )
  const limit = Number(input.lowStockLimit)
  const shippingFee = Number(input.shippingFee)
  const freeShippingThreshold = Number(input.freeShippingThreshold)
  const comingSoonInput = input.comingSoon && typeof input.comingSoon === 'object' ? input.comingSoon : {}
  const comingSoon = {
    enabled: Boolean(comingSoonInput.enabled),
    desktopImageUrl: clean(comingSoonInput.desktopImageUrl),
    mobileImageUrl: clean(comingSoonInput.mobileImageUrl)
  }
  checkFields({
    ...(!storeName && { storeName: 'Enter the store name.' }),
    ...(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && { email: 'Enter a valid email address.' }),
    ...(!/^[+\d][\d\s()-]{6,19}$/.test(phone) && { phone: 'Enter a valid phone number.' }),
    ...(!address && { address: 'Enter the store address.' }),
    ...((!whole(input.lowStockLimit) || limit < 1 || limit > 50) && { lowStockLimit: 'Enter a whole number from 1 to 50.' }),
    ...((!numeric(input.shippingFee) || shippingFee < 0) && { shippingFee: 'Enter a delivery charge of 0 or more.' }),
    ...((!numeric(input.freeShippingThreshold) || freeShippingThreshold < 0) && { freeShippingThreshold: 'Enter an order value of 0 or more.' })
  })
  checkFields({
    ...(comingSoon.enabled && !comingSoon.desktopImageUrl && { 'comingSoon.desktopImageUrl': 'Upload a desktop Coming Soon banner before enabling the mode.' })
  })
  return { storeName, email, phone, address, lowStockLimit: limit, shippingFee, freeShippingThreshold, comingSoon }
}

export const settings = {
  get: () => readData(data => data.settings),
  update: input => writeData(data => {
    data.settings = prepareSettings({ ...data.settings, ...input })
    return data.settings
  })
}
// Same image-URL computation displayRows() applies for the public storefront
// read, mirrored here so the admin's own preview (which reads this raw
// content record, not the storefront endpoint) also reflects an uploaded
// collection image — otherwise it only shows up from local component state
// right after the upload and reverts to blank on the next reload/tab switch.
export const catalogueMedia = () => readData(data => {
  const key = catalogueMediaKeys.collections
  const media = Object.fromEntries(Object.entries(data.content[key]).map(([slug, image]) => [
    slug, image?.imageId ? { imageUrl: `/api/collections/${slug}/image`, imageFileName: image.imageFileName } : image
  ]))
  return { ...data.content, [key]: media }
})
export const snapshot = () => readData(data => Object.fromEntries(Object.entries(data).map(([key, value]) => [key + '.json', value])))

export const dashboard = day => readData(data => {
  const today = data.orders.filter(order => localDate(order.placedAt) === day)
  return {
    day,
    counts: {
      todayOrders: today.length,
      todaySales: today.filter(order => order.status !== 'CANCELLED').reduce((sum, order) => sum + order.total, 0),
      pendingOrders: data.orders.filter(order => order.status === 'PLACED').length,
      toFulfil: data.orders.filter(order => canCancel(order.status)).length,
      cancelledOrders: data.orders.filter(order => order.status === 'CANCELLED').length,
      customRequestOrders: data.orders.filter(order => order.source === 'customRequest').length,
      outOfStockProducts: data.products.filter(product => product.status === 'published' && totalStock(product) === 0).length,
      openReturns: data.returns.filter(record => isOpenReturn(record.status)).length,
      refundsToRecord: data.returns.filter(record => record.status === 'RECEIVED').length
    },
    recent: [...data.orders].sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt)).slice(0, 5),
    lowStock: data.products.flatMap(product => product.variants.flatMap(variant => SIZES
      .filter(size => isLow(variant.stock[size], data.settings.lowStockLimit))
      .map(size => ({ id: product.id, name: product.name, variantId: variant.id, color: variant.color, size, units: variant.stock[size] }))))
      .sort((a, b) => a.units - b.units || a.name.localeCompare(b.name))
  }
})

const recordKeys = {
  products: 'id', orders: 'orderId', returns: 'id', categories: 'slug',
  collections: 'slug', designs: 'id', 'inventory-log': 'id', coupons: 'code'
}
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const identifier = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(value)
const stockUnits = value => Number.isSafeInteger(value) && value >= 0
const moneyAmount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
const invalid = detail => authError(400, 'Invalid workspace export. ' + detail)

function importSnapshot(input) {
  if (!object(input)) throw invalid('Choose an admin Export JSON file.')
  const data = {}
  for (const [key, field] of Object.entries(recordKeys)) {
    const records = input[key + '.json']
    if (!Array.isArray(records) || records.some(row => !object(row) || !identifier(row[field]))
      || new Set(records.map(row => row[field])).size !== records.length) {
      throw invalid('Check the records and IDs in ' + key + '.json.')
    }
    data[key] = records
  }
  const variants = new Map()
  const categories = new Set(data.categories.map(row => row.slug))
  const collections = new Set(data.collections.map(row => row.slug))
  const designIds = new Set(data.designs.map(row => row.id))
  for (const product of data.products) {
    if (!categories.has(product.category) || (product.designId && !designIds.has(product.designId)) ||
      !Array.isArray(product.variants) || !product.variants.length ||
      product.variants.some(variant => !object(variant) || !identifier(variant.id) || !object(variant.stock) ||
        !Array.isArray(variant.images) || SIZES.some(size => !stockUnits(variant.stock[size]))) ||
      new Set(product.variants.map(variant => variant.id)).size !== product.variants.length ||
      !Array.isArray(product.images) || !moneyAmount(product.price) || !moneyAmount(product.mrp)) {
      throw invalid('Check catalogue links and stock quantities for ' + product.id + '.')
    }
    variants.set(product.id, new Set(product.variants.map(variant => variant.id)))
  }
  for (const group of data.collections) {
    if (!Array.isArray(group.productIds) || group.productIds.some(id => !variants.has(id))) throw invalid('A collection has an unknown product.')
  }
  const orders = new Set(data.orders.map(row => row.orderId))
  for (const order of data.orders) {
    if (!Array.isArray(order.items) || !order.items.length || order.items.some(item =>
      !object(item) || !variants.get(item.productId)?.has(item.variantId) || !SIZES.includes(item.size) ||
      !stockUnits(item.qty) || !item.qty || !moneyAmount(item.price) || item.custom?.artworkId) ||
      !Array.isArray(order.timeline) || !Number.isFinite(Date.parse(order.placedAt)) ||
      ![...ORDER_FLOW, 'CANCELLED'].includes(order.status) ||
      ['subtotal', 'discount', 'shipping', 'total'].some(key => !moneyAmount(order[key]))) {
      throw invalid('Check details and product references for ' + order.orderId + '.')
    }
  }
  for (const record of data.returns) {
    if (!orders.has(record.orderId) || !Array.isArray(record.items) || !Array.isArray(record.timeline) ||
      !RETURN_STATUSES.includes(record.status) || !stockUnits(record.maxRefundPaise)) {
      throw invalid('Check the linked order and refund amount for ' + record.id + '.')
    }
  }
  const productNames = new Map(data.products.map(product => [product.id, product.name]))
  data.orders = data.orders.map(order => ({
    ...order,
    items: order.items.map(item => ({
      ...item, kind: item.kind || 'regular', productName: item.productName || productNames.get(item.productId)
    }))
  }))
  if (!object(input['settings.json'])) throw invalid('Store settings are missing.')
  data.settings = prepareSettings(input['settings.json'])
  const content = input['content.json'] ?? {}
  data.content = {}
  for (const [key, slugs] of [['categoryMedia', categories], ['collectionMedia', collections]]) {
    const values = content[key] ?? {}
    if (!object(values)) throw invalid('Check ' + key + ' in content.json.')
    data.content[key] = Object.fromEntries(Object.entries(values).filter(([slug, image]) => slugs.has(slug) && object(image))
      .map(([slug, image]) => [slug, { imageUrl: clean(image.imageUrl), imageFileName: clean(image.imageFileName) }]))
  }
  return data
}

export async function importWorkspace(input, confirm) {
  const data = importSnapshot(input)
  const counts = Object.fromEntries(Object.keys(recordKeys).map(key => [key, data[key].length]))
  if (confirm) await importData(data)
  return { counts, imported: Boolean(confirm) }
}
