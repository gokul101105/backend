import { findRecord, readData, writeData } from './database.js'
import { ORDER_FLOW } from './seed.js'
import { changeStock } from './catalog.js'
import { checkFields, clean } from '../utils/validate.js'

const timelineEntry = (status, detail = '', at = new Date().toISOString()) => ({ status, at, detail })

export const canCancel = status => status === 'PLACED' || status === 'PACKED'
export const nextOrderStatus = (status, fulfilment) => {
  const flow = fulfilment === 'pickup' ? ['PLACED', 'PACKED', 'DELIVERED'] : ORDER_FLOW
  return flow.includes(status) ? flow[flow.indexOf(status) + 1] : undefined
}

export const updateOrderStatus = (id, status, input = {}) => writeData(data => {
  const order = findRecord(data.orders, 'orderId', id)
  if (!status || status !== nextOrderStatus(order.status, order.fulfilment)) throw new Error('This order cannot move to that status.')
  let detail = ''
  if (order.fulfilment === 'pickup') detail = status === 'PACKED' ? 'Ready for pickup' : 'Picked up'
  if (status === 'SHIPPED') {
    const courier = clean(input.courier)
    const tracking = clean(input.tracking)
    const trackingUrl = clean(input.trackingUrl)
    checkFields({ ...(!courier && { courier: 'Enter a courier.' }), ...(!tracking && { tracking: 'Enter a tracking number.' }) })
    Object.assign(order, { courier, tracking, trackingUrl })
    detail = courier + ' · ' + tracking
  }
  order.status = status
  order.timeline.push(timelineEntry(status, detail))
  return order
})

// Reuses the exact same status/timeline fields a courier delivery does — no
// separate "self-delivered" status exists, so every other status-based check
// (Returns eligibility, order listing, printing) keeps working unchanged.
export const recordSelfDelivery = (id, event) => writeData(data => {
  const order = findRecord(data.orders, 'orderId', id)
  if (order.fulfilment === 'pickup') throw new Error('Pickup orders do not use self-delivery.')
  const at = new Date().toISOString()
  if (event === 'out') {
    if (nextOrderStatus(order.status, order.fulfilment) !== 'SHIPPED') throw new Error('This order cannot be marked out for delivery.')
    Object.assign(order, { status: 'SHIPPED', deliveryMode: 'self', courier: 'Self-delivery', tracking: '' })
    order.timeline.push(timelineEntry('SHIPPED', 'Out for delivery (self-delivery)', at))
  } else if (event === 'delivered') {
    if (order.status !== 'SHIPPED' || order.deliveryMode !== 'self') throw new Error('This order cannot be marked delivered.')
    order.status = 'DELIVERED'
    order.timeline.push(timelineEntry('DELIVERED', 'Delivered in person', at))
  } else {
    throw new Error('Invalid self-delivery event.')
  }
  return order
})

// Optional, admin-only — never exposed to the customer-facing tracking
// response (see operations/services/orderTracking.js). Accepts an ISO date
// string or '' to clear it.
export const setEstimatedDelivery = (id, date) => writeData(data => {
  const order = findRecord(data.orders, 'orderId', id)
  order.estimatedDeliveryAt = clean(date) || null
  return order
})

export const addOrderNote = (id, text, author) => writeData(data => {
  const order = findRecord(data.orders, 'orderId', id)
  const note = clean(text)
  checkFields(note ? {} : { text: 'Enter a note.' })
  order.notes = [...(order.notes ?? []), { text: note, at: new Date().toISOString(), author }]
  return order
})

export const cancelOrder = (id, reason) => writeData(data => {
  const order = findRecord(data.orders, 'orderId', id)
  if (!canCancel(order.status)) throw new Error('Only placed or packed orders can be cancelled.')
  const cancelReason = clean(reason)
  checkFields(cancelReason ? {} : { reason: 'Enter a cancellation reason.' })
  const at = new Date().toISOString()
  for (const item of order.items) {
    changeStock(data, item.productId, item.variantId, item.size, item.qty, 'Cancelled ' + id + ': ' + cancelReason, at)
  }
  Object.assign(order, { status: 'CANCELLED', cancelReason })
  order.timeline.push(timelineEntry('CANCELLED', cancelReason, at))
  return order
})

export const orders = {
  list: () => readData(data => data.orders),
  get: orderId => readData(data => data.orders.find(order => order.orderId === orderId) ?? null)
}
