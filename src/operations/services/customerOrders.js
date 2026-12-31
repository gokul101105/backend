import { authError } from '../../services/adminAuth.js'
import { changeStock } from './catalog.js'
import { cancelOrder } from './workflows.js'
import { readData, writeData } from './database.js'
import { checkFields, clean, SIZES } from '../utils/validate.js'
import { variantPrice, variantSnapshot } from '../utils/variants.js'
import CustomRequest from '../../models/CustomRequest.js'
import CustomizationOption from '../../models/CustomizationOption.js'

const phonePattern = /^[+\d][\d\s()-]{6,19}$/

// Mirrors the storefront's own stock/price model: the PDP and cart never let
// a shopper pick a colour, and already shows size availability from only the
// product's first variant (productService.js's toStorefrontProduct maps
// stock: variants[0].stock) — so resolving variants[0] here matches what the
// shopper already saw, rather than introducing a second, stricter model.
function primaryVariant(product) {
  return product.variants[0]
}

function activeCoupon(coupon, today = new Date().toISOString().slice(0, 10)) {
  return Boolean(coupon?.active && coupon.start <= today && coupon.end >= today &&
    (Number(coupon.used) || 0) < Number(coupon.limit))
}

function couponDiscount(subtotal, coupon) {
  if (!coupon || subtotal < Number(coupon.minOrder || 0)) return 0
  const discount = coupon.type === 'flat'
    ? Number(coupon.amount) || 0
    : (subtotal * (Number(coupon.percent) || 0)) / 100
  return Math.min(subtotal, Math.round(discount))
}

export async function createCustomerOrder(input) {
  if (!input || typeof input !== 'object') throw authError(400, 'This order is invalid. Please try again.')
  const fields = {}
  const customer = clean(input.customer)
  const phone = clean(input.phone)
  const address = clean(input.address)
  const city = clean(input.city)
  if (!customer || customer.length > 160) fields.customer = 'Enter a name up to 160 characters.'
  if (!phonePattern.test(phone)) fields.phone = 'Enter a valid phone number.'
  if (!address || address.length > 500) fields.address = 'Enter a delivery address up to 500 characters.'
  if (!city || city.length > 100) fields.city = 'Enter a city up to 100 characters.'
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 50) {
    fields.items = 'Your bag must have between 1 and 50 items.'
    checkFields(fields)
  }

  return writeData(async (data, session) => {
    const requestedStock = new Map()
    const customDrafts = []
    const items = []
    for (const [index, item] of input.items.entries()) {
      const field = 'items.' + index + '.'
      if (!item || typeof item !== 'object') {
        fields[field + 'productId'] = 'Choose a product.'
        continue
      }
      if (item.kind === 'custom') {
        const draftId = clean(item.customRequestId)
        const draft = /^[a-f\d]{24}$/i.test(draftId)
          ? await CustomRequest.findById(draftId).session(session)
          : null
        const option = draft
          ? await CustomizationOption.findOne({ categorySlug: draft.category, enabled: true }).session(session)
          : null
        const categoryRecord = draft ? data.categories.find(row => row.slug === draft.category) : null
        const fallbackPrice = draft
          ? data.products.find(row => row.category === draft.category && row.status === 'published')?.price
          : null
        const customPrice = option?.price ?? categoryRecord?.defaultPrice ?? fallbackPrice
        const qty = Number(draft?.qty)
        if (!draft || draft.status !== 'draft' || draft.orderId) fields[field + 'customRequestId'] = 'This custom design is no longer available.'
        if (!option || !customPrice) fields[field + 'customRequestId'] = 'This custom garment is no longer available.'
        if (draft && !option?.colors.includes(draft.color)) fields[field + 'color'] = 'This colour is no longer available.'
        if (draft && !option?.sizes.includes(draft.size)) fields[field + 'size'] = 'This size is no longer available.'
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > 20) fields[field + 'qty'] = 'Enter a quantity from 1 to 20.'
        if (Object.keys(fields).some(key => key.startsWith(field))) continue
        const images = draft.sides.flatMap(side => side.imageUrls.map(url => ({ url, label: side.label })))
        items.push({
          productName: `Custom ${categoryRecord.name}`,
          category: draft.category,
          color: draft.color,
          size: draft.size,
          qty,
          price: Number(customPrice),
          kind: 'custom',
          custom: { instructions: draft.placement, images, previewImages: draft.previewImages ?? [] },
        })
        customDrafts.push(draft)
        continue
      }
      const product = data.products.find(row => row.id === item.productId)
      const qty = Number(item.qty)
      const size = item.size
      if (!product || product.status !== 'published') fields[field + 'productId'] = 'This product is no longer available.'
      if (!SIZES.includes(size)) fields[field + 'size'] = 'Choose a valid size.'
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > 20) fields[field + 'qty'] = 'Enter a quantity from 1 to 20.'
      if (Object.keys(fields).some(key => key.startsWith(field))) continue
      const variant = primaryVariant(product)
      const stockKey = product.id + ':' + size
      const running = (requestedStock.get(stockKey)?.qty ?? 0) + qty
      requestedStock.set(stockKey, { product, variant, size, qty: running })
      if (running > variant.stock[size]) fields[field + 'qty'] = 'Only ' + variant.stock[size] + ' left in stock for this size.'
      const price = variantPrice(product, variant)
      items.push({ productId: product.id, productName: product.name, category: product.category, ...variantSnapshot(variant), size, qty, price, kind: 'regular' })
    }
    checkFields(fields)

    const subtotal = items.reduce((total, item) => total + item.price * item.qty, 0)
    const couponCode = clean(input.couponCode).toUpperCase()
    const coupon = couponCode ? data.coupons.find(row => row.code === couponCode) : null
    if (couponCode && (!coupon || !activeCoupon(coupon))) {
      fields.couponCode = 'This coupon is no longer valid.'
    } else if (couponCode && subtotal < Number(coupon.minOrder || 0)) {
      fields.couponCode = `This coupon requires a minimum order of ${coupon.minOrder}.`
    }
    checkFields(fields)
    const discount = couponDiscount(subtotal, coupon)
    // Falls back to the values this used to hardcode, in case a workspace
    // was imported before the admin ever saved the new Delivery charge fields.
    const freeShippingThreshold = data.settings.freeShippingThreshold ?? 999
    const shippingFee = data.settings.shippingFee ?? 79
    const shipping = subtotal - discount >= freeShippingThreshold ? 0 : shippingFee
    const total = subtotal - discount + shipping

    const at = new Date().toISOString()
    for (const { product, variant, size, qty } of requestedStock.values()) {
      changeStock(data, product.id, variant.id, size, -qty, 'Order placed online', at)
    }

    const following = data.orders.reduce((highest, order) => Math.max(highest, Number(/^WEB-(\d+)$/.exec(order.orderId)?.[1] ?? 0)), 0) + 1
    const orderId = 'WEB-' + String(following).padStart(6, '0')
    const payment = input.payment && typeof input.payment === 'object' ? input.payment : {}
    const order = {
      orderId, requestKey: '', requestHash: '', source: 'website', sourceDetail: '', customer, phone,
      fulfilment: 'delivery', address, city, orderNote: '', paymentStatus: 'paid', paymentMethod: 'online',
      paymentReference: clean(payment.razorpayPaymentId), paymentOrderId: clean(payment.razorpayOrderId),
      placedAt: at, status: 'PLACED', items, subtotal, discount, couponCode, shipping, total,
      courier: '', tracking: '', cancelReason: '', timeline: [{ status: 'PLACED', detail: 'Placed via website checkout', at }]
    }
    data.orders.push(order)
    if (coupon) coupon.used = (Number(coupon.used) || 0) + 1
    for (const draft of customDrafts) {
      draft.status = 'ordered'
      draft.orderId = orderId
      await draft.save({ session })
    }
    return order
  })
}

export function listCustomerOrders(phone) {
  const cleanPhone = clean(phone)
  return readData(data => data.orders
    .filter(order => order.phone === cleanPhone)
    .sort((a, b) => new Date(b.placedAt) - new Date(a.placedAt)))
}

export async function getCustomerOrder(orderId, phone) {
  const cleanPhone = clean(phone)
  const order = await readData(data => data.orders.find(o => o.orderId === orderId) ?? null)
  return order && order.phone === cleanPhone ? order : null
}

export async function cancelCustomerOrder(orderId, phone) {
  const order = await getCustomerOrder(orderId, phone)
  if (!order) throw authError(404, 'Order not found.')
  return cancelOrder(orderId, 'Cancelled by customer')
}
