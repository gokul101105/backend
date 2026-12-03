import { findRecord, readData, writeData } from './database.js'
import { changeStock } from './catalog.js'
import { checkFields, clean, whole } from '../utils/validate.js'

export const RETURN_STATUSES = ['REQUESTED', 'APPROVED', 'RECEIVED', 'REFUNDED', 'REJECTED']
export const isOpenReturn = status => ['REQUESTED', 'APPROVED', 'RECEIVED'].includes(status)

const toPaise = value => Math.round(Number(value) * 100)
const share = (amount, part, total) => total > 0
  ? Number(BigInt(amount) * BigInt(part) / BigInt(total))
  : 0

function returnOptions(data, order) {
  const cases = data.returns.filter(record => record.orderId === order.orderId)
  const lineValues = order.items.map(item => toPaise(item.price) * item.qty)
  const gross = lineValues.reduce((total, value) => total + value, 0)
  const paid = Math.min(gross, toPaise(order.total), Math.max(0, toPaise(order.subtotal) - toPaise(order.discount)))
  const names = new Map(data.products.map(product => [product.id, product.name]))
  const reserved = new Map()
  for (const record of cases.filter(entry => entry.status !== 'REJECTED')) {
    for (const item of record.items) {
      const previous = reserved.get(item.lineIndex) ?? { qty: 0, paise: 0 }
      reserved.set(item.lineIndex, { qty: previous.qty + item.qty, paise: previous.paise + item.maxRefundPaise })
    }
  }

  let cumulative = 0
  const availableItems = order.items.map((item, lineIndex) => {
    const previous = share(paid, cumulative, gross)
    cumulative += lineValues[lineIndex]
    const cap = share(paid, cumulative, gross) - previous
    const used = reserved.get(lineIndex) ?? { qty: 0, paise: 0 }
    return {
      ...item, lineIndex, name: item.productName || names.get(item.productId) || item.productId,
      availableQty: Math.max(0, item.qty - used.qty),
      availablePaise: Math.max(0, cap - used.paise)
    }
  })
  return { order, cases, availableItems }
}

function expectStatus(record, statuses) {
  if (!statuses.includes(record.status)) throw new Error('This return has already moved to another stage. Reload its details.')
}

function move(record, status, detail = '', at = new Date().toISOString()) {
  record.status = status
  record.updatedAt = at
  record.timeline.push({ status, detail, at })
  return record
}

export const returns = {
  list: () => readData(data => data.returns),
  get: id => readData(data => data.returns.find(record => record.id === id) ?? null),
  options: orderId => readData(data => {
    const order = data.orders.find(row => row.orderId === orderId)
    return order ? returnOptions(data, order) : null
  }),
  eligibleOrders: () => readData(data => data.orders.filter(order => order.status === 'DELIVERED'
    && returnOptions(data, order).availableItems.some(item => item.availableQty > 0))),

  create: ({ orderId, reason: inputReason, quantities }) => writeData(data => {
    const order = findRecord(data.orders, 'orderId', orderId)
    if (order.status !== 'DELIVERED') throw new Error('Returns can be created for delivered orders.')
    const reason = clean(inputReason)
    const { availableItems } = returnOptions(data, order)
    const fields = {}
    if (!reason) fields.reason = 'Enter the reason for the return.'
    const items = Object.entries(quantities ?? {}).flatMap(([index, value]) => {
      if (!clean(value) || (whole(value) && Number(value) === 0)) return []
      const item = availableItems[Number(index)]
      const qty = Number(value)
      if (!item || !whole(value) || qty < 1 || qty > item.availableQty || index !== String(item.lineIndex)) {
        fields['quantity-' + index] = item ? 'Enter a whole quantity from 0 to ' + item.availableQty + '.' : 'Choose a valid order item.'
        return []
      }
      const { lineIndex, productId, variantId, name, color, sku, size } = item
      return [{
        lineIndex, productId, variantId, name, color, sku, size, qty, restocked: false,
        maxRefundPaise: share(item.availablePaise, qty, item.availableQty)
      }]
    })
    if (!items.length && !Object.keys(fields).some(key => key.startsWith('quantity-'))) fields.items = 'Choose at least one item to return.'
    checkFields(fields)
    const at = new Date().toISOString()
    const record = {
      id: 'RET-' + (1001 + data.returns.length),
      orderId: order.orderId, customer: order.customer, reason, items,
      maxRefundPaise: items.reduce((sum, item) => sum + item.maxRefundPaise, 0),
      refund: null, createdAt: at, timeline: []
    }
    data.returns.push(record)
    return move(record, 'REQUESTED', '', at)
  }),

  approve: id => writeData(data => {
    const record = findRecord(data.returns, 'id', id)
    expectStatus(record, ['REQUESTED'])
    return move(record, 'APPROVED')
  }),

  reject: (id, inputReason) => writeData(data => {
    const record = findRecord(data.returns, 'id', id)
    expectStatus(record, ['REQUESTED', 'APPROVED'])
    const reason = clean(inputReason)
    checkFields(reason ? {} : { reason: 'Enter a rejection reason.' })
    return move(record, 'REJECTED', reason)
  }),

  receive: (id, restockLineIndexes = []) => writeData(data => {
    const record = findRecord(data.returns, 'id', id)
    expectStatus(record, ['APPROVED'])
    const selected = new Set(restockLineIndexes)
    if ([...selected].some(index => !record.items.some(item => item.lineIndex === index))) {
      throw new Error('Choose items from this return to restock.')
    }
    const at = new Date().toISOString()
    for (const item of record.items) {
      if (!selected.has(item.lineIndex)) continue
      changeStock(data, item.productId, item.variantId, item.size, item.qty, 'Return ' + record.id, at)
      item.restocked = true
    }
    return move(record, 'RECEIVED', '', at)
  }),

  refund: (id, amount) => writeData(data => {
    const record = findRecord(data.returns, 'id', id)
    expectStatus(record, ['RECEIVED'])
    const paise = toPaise(amount)
    const valid = /^\d+(?:\.\d{1,2})?$/.test(clean(amount).replace(/^\./, '0.')) && Number.isSafeInteger(paise)
    const min = record.maxRefundPaise > 0 ? 1 : 0
    checkFields(valid && paise >= min && paise <= record.maxRefundPaise
      ? {} : { amount: 'Enter a refund within the refundable amount, with up to two decimal places.' })
    const at = new Date().toISOString()
    record.refund = { amountPaise: paise, at, reference: 'DEMO-' + record.id }
    return move(record, 'REFUNDED', '', at)
  })
}
