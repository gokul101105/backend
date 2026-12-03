import { createHash } from 'node:crypto'
import { authError } from '../../services/adminAuth.js'
import { attachArtwork } from './artwork.js'
import { changeStock } from './catalog.js'
import { findRecord, writeData } from './database.js'
import { checkFields, clean, SIZES } from '../utils/validate.js'
import { variantSnapshot } from '../utils/variants.js'

const sources = ['instagram', 'whatsapp', 'phone', 'facebook', 'inPerson', 'other']
const methods = ['cash', 'upi', 'bankTransfer', 'card', 'cod', 'other']
const requestKeyPattern = /^[a-zA-Z0-9-]{16,80}$/
const fingerprint = input => createHash('sha256').update(JSON.stringify(input)).digest('hex')

function toPaise(value) {
  const text = clean(value)
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(text)) return NaN
  const [rupees, paise = ''] = text.split('.')
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'))
}

function paymentDetails(input, fulfilment, fields) {
  const paymentStatus = input.paymentStatus
  const paymentMethod = clean(input.paymentMethod)
  if (!['paid', 'unpaid'].includes(paymentStatus)) fields.paymentStatus = 'Choose Paid or Unpaid.'
  if ((paymentStatus === 'paid' && !paymentMethod) || (paymentMethod && !methods.includes(paymentMethod))) {
    fields.paymentMethod = 'Choose a payment method.'
  } else if (paymentMethod === 'cod' && fulfilment === 'pickup') fields.paymentMethod = 'Choose a pickup payment method.'
  return { paymentStatus, paymentMethod }
}

export function createManualOrder(input, ownerId) {
  if (!input || typeof input !== 'object' || !requestKeyPattern.test(clean(input.requestKey))) {
    throw authError(400, 'This order draft is invalid. Open a new order and try again.')
  }
  const requestKey = clean(input.requestKey)
  const requestHash = fingerprint(input)
  return writeData(async (data, session) => {
    const previous = data.orders.find(order => order.requestKey === requestKey)
    if (previous) {
      if (previous.requestHash !== requestHash) throw authError(409, 'This draft already created an order. Start a new order for changes.')
      return previous
    }
    const fields = {}
    const source = clean(input.source)
    const sourceDetail = source === 'other' ? clean(input.sourceDetail) : ''
    const customer = clean(input.customer)
    const phone = clean(input.phone)
    const fulfilment = input.fulfilment
    const address = fulfilment === 'delivery' ? clean(input.address) : ''
    const city = fulfilment === 'delivery' ? clean(input.city) : ''
    const orderNote = clean(input.orderNote)
    const when = Date.parse(input.placedAt)
    const now = new Date()
    if (!sources.includes(source)) fields.source = 'Choose where the order came from.'
    if (source === 'other' && (!sourceDetail || sourceDetail.length > 80)) fields.sourceDetail = 'Enter a source up to 80 characters.'
    if (!customer || customer.length > 160) fields.customer = 'Enter a customer name up to 160 characters.'
    if (!['delivery', 'pickup'].includes(fulfilment)) fields.fulfilment = 'Choose Delivery or Pickup.'
    if ((fulfilment === 'delivery' || phone) && !/^[+\d][\d\s()-]{6,19}$/.test(phone)) fields.phone = 'Enter a valid phone number.'
    if (fulfilment === 'delivery' && (!address || address.length > 500)) fields.address = 'Enter a shipping address up to 500 characters.'
    if (fulfilment === 'delivery' && (!city || city.length > 100)) fields.city = 'Enter a city up to 100 characters.'
    if (orderNote.length > 2000) fields.orderNote = 'Use at most 2,000 characters.'
    if (!Number.isFinite(when) || when > now.getTime()) fields.placedAt = 'Enter an order date in the past or now.'
    const payment = paymentDetails(input, fulfilment, fields)
    const discount = toPaise(input.discount || '0')
    const shipping = fulfilment === 'pickup' ? 0 : toPaise(input.shipping || '0')
    if (!Number.isFinite(discount)) fields.discount = 'Enter a valid discount amount.'
    if (!Number.isFinite(shipping)) fields.shipping = 'Enter a valid shipping amount.'

    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) {
      fields.items = 'Add between 1 and 100 items.'
      checkFields(fields)
    }
    const requestedStock = new Map()
    const artworkIds = new Set()
    const items = input.items.map((item, index) => {
      const field = 'items.' + index + '.'
      if (!item || typeof item !== 'object') {
        fields[field + 'productId'] = 'Choose a product.'
        return null
      }
      const product = data.products.find(row => row.id === item.productId)
      const variant = product?.variants.find(row => row.id === item.variantId)
      const qty = Number(item.qty)
      const price = toPaise(item.price)
      const size = item.size
      const kind = item.kind
      if (!product) fields[field + 'productId'] = 'Choose a product.'
      if (!variant) fields[field + 'variantId'] = 'Choose an available colour.'
      if (!SIZES.includes(size)) fields[field + 'size'] = 'Choose a size.'
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > 10000) fields[field + 'qty'] = 'Enter a whole quantity from 1 to 10,000.'
      if (!Number.isFinite(price)) fields[field + 'price'] = 'Enter a unit price with up to two decimal places.'
      if (!['regular', 'custom'].includes(kind)) fields[field + 'kind'] = 'Choose Regular or Custom print.'
      if (Object.keys(fields).some(key => key.startsWith(field))) return null
      const stockKey = JSON.stringify([product.id, variant.id, size])
      const running = (requestedStock.get(stockKey)?.qty ?? 0) + qty
      requestedStock.set(stockKey, { product, variant, size, qty: running })
      if (running > variant.stock[size]) fields[field + 'qty'] = 'Only ' + variant.stock[size] + ' units are in stock across the matching lines.'
      const result = { productId: product.id, productName: product.name, ...variantSnapshot(variant), size, qty, price: price / 100, kind }
      if (kind === 'custom') {
        const { designId, artworkId } = item
        const design = designId && data.designs.find(row => row.id === designId)
        const instructions = clean(item.instructions)
        if (Boolean(designId) === Boolean(artworkId) || (designId && !design) || (artworkId && !requestKeyPattern.test(artworkId))) {
          fields[field + 'artwork'] = 'Choose a saved design or upload one image.'
        }
        if (instructions.length > 2000) fields[field + 'instructions'] = 'Use at most 2,000 characters.'
        if (artworkId) artworkIds.add(artworkId)
        result.custom = { instructions, ...(design ? { designId: design.id, name: design.name, imageUrl: design.imageUrl }
          : { artworkId }) }
      }
      return result
    })
    checkFields(fields)
    const subtotal = items.reduce((total, item) => total + Math.round(item.price * 100) * item.qty, 0)
    const total = subtotal - discount + shipping
    if (discount > subtotal) fields.discount = 'Discount cannot exceed the subtotal.'
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(subtotal)) fields.items = 'This order total is too large.'
    checkFields(fields)
    const following = data.orders.reduce((highest, order) => Math.max(highest, Number(/^MO-(\d+)$/.exec(order.orderId)?.[1] ?? 0)), 0) + 1
    const orderId = 'MO-' + String(following).padStart(6, '0')
    for (const id of artworkIds) {
      const artwork = await attachArtwork(id, orderId, ownerId, session)
      if (!artwork) {
        items.forEach((item, index) => {
          if (item.custom?.artworkId === id) fields['items.' + index + '.artwork'] = 'Upload the image again. It has expired or is unavailable.'
        })
        checkFields(fields)
      }
      for (const item of items) if (item.custom?.artworkId === id) item.custom.name = artwork.name
    }
    const at = now.toISOString()
    for (const { product, variant, size, qty } of requestedStock.values()) {
      changeStock(data, product.id, variant.id, size, -qty, 'Order ' + orderId, at)
    }
    const order = {
      orderId, requestKey, requestHash, source, sourceDetail, customer, phone, fulfilment, address, city, orderNote,
      ...payment, placedAt: new Date(when).toISOString(), status: 'PLACED', items,
      subtotal: subtotal / 100, discount: discount / 100, shipping: shipping / 100, total: total / 100,
      courier: '', tracking: '', cancelReason: '', timeline: [{ status: 'PLACED', detail: 'Manual order recorded', at }]
    }
    data.orders.push(order)
    return order
  })
}

export const recordOrderPayment = (id, input) => writeData(data => {
  const order = findRecord(data.orders, 'orderId', id)
  if (order.status === 'CANCELLED') throw authError(409, 'Payment cannot be changed on a cancelled order.')
  const fields = {}
  const payment = paymentDetails({ ...input, paymentStatus: 'paid' }, order.fulfilment, fields)
  checkFields(fields)
  if (order.paymentStatus === 'paid') return order
  Object.assign(order, payment)
  order.timeline.push({ status: 'PAYMENT_RECORDED', detail: 'Marked paid', at: new Date().toISOString() })
  return order
})
