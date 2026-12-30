import Customer from '../../models/Customer.js'
import { readData } from './database.js'
import { cancelCustomerOrder } from './customerOrders.js'
import { clean } from '../utils/validate.js'
import {
  authError, consumeOnceToken, consumeOtpChallenge, createOtpChallenge, limitOtp, normalizePhone, signTicket, verifyTicket
} from '../../services/customerAuth.js'

const PURPOSE = 'order-track'
const TICKET_TTL_MS = 15 * 60 * 1000
// Generic, enumeration-safe responses: whether or not the order id / phone
// pair actually matches anything, the customer sees the same message and
// (for OTP verification) the same error shape — nothing here ever reveals
// "that order doesn't exist" vs "wrong phone" vs "wrong code" separately.
const GENERIC_INVALID = () => authError(401, 'We could not verify those order details. Please check and try again.', 'ORDER_TRACK_INVALID')

// Orders store phone in whichever format the checkout flow that created them
// used — a verified customer session's normalized "+91XXXXXXXXXX", or a
// guest's raw 10-digit entry from the address form. Comparing by the last 10
// digits (rather than requiring an exact, identically-formatted string)
// matches correctly either way, whichever format the customer re-types here.
function last10Digits(value) {
  return String(value ?? '').replace(/\D/g, '').slice(-10)
}

async function findOrderByPhone(orderId, phone) {
  const cleanId = clean(orderId)
  const digits = last10Digits(phone)
  if (!cleanId || digits.length !== 10) return null
  const order = await readData(data => data.orders.find(o => o.orderId === cleanId) ?? null)
  return order && last10Digits(order.phone) === digits ? order : null
}

// Maps the real order lifecycle to the 6 agreed customer-facing stages.
// Every timestamp shown is a real one already recorded on the order — stages
// that don't have a distinct recorded event of their own (Processing, and
// Out for Delivery for courier orders) are shown as reached/complete with no
// invented time of their own, never with a fabricated earlier timestamp.
function timestampFor(order, status) {
  return order.timeline?.find(entry => entry.status === status)?.at
}

export function buildTrackingStages(order) {
  if (order.status === 'CANCELLED') {
    return {
      cancelled: true,
      reason: order.cancelReason || '',
      at: timestampFor(order, 'CANCELLED') ?? null,
      stages: []
    }
  }

  const placedAt = timestampFor(order, 'PLACED') ?? order.placedAt
  const packedAt = timestampFor(order, 'PACKED')
  const shippedAt = timestampFor(order, 'SHIPPED')
  const deliveredAt = timestampFor(order, 'DELIVERED')
  const pickup = order.fulfilment === 'pickup'

  const reached = { PLACED: true, PACKED: Boolean(packedAt), SHIPPED: Boolean(shippedAt), DELIVERED: Boolean(deliveredAt) }

  const stages = [
    { key: 'confirmed', label: 'Order Confirmed', description: 'We have your order.', at: placedAt, done: true },
    {
      key: 'processing', label: 'Processing', description: 'Your order is being prepared.',
      at: null, done: reached.PACKED, current: !reached.PACKED
    },
    {
      key: 'packed', label: pickup ? 'Ready for Pickup' : 'Packed',
      description: pickup ? 'Your order is ready for pickup.' : 'Your order has been packed.',
      at: packedAt ?? null, done: reached.PACKED && (pickup ? reached.DELIVERED : true), current: reached.PACKED && !pickup && !reached.SHIPPED
    }
  ]

  if (!pickup) {
    stages.push(
      { key: 'shipped', label: 'Shipped', description: 'Your order is on its way.', at: shippedAt ?? null, done: reached.SHIPPED, current: reached.SHIPPED && !reached.DELIVERED },
      // Self-delivery's "out" event is recorded at the same moment as
      // Shipped (see recordSelfDelivery) so the two share a timestamp. A
      // courier order has no separate "out for delivery" event today, so
      // this stage only shows complete once Delivered happens, using the
      // delivery timestamp rather than guessing an earlier one.
      {
        key: 'out-for-delivery', label: 'Out for Delivery', description: 'Your order is out for delivery.',
        at: order.deliveryMode === 'self' ? shippedAt ?? null : deliveredAt ?? null,
        done: reached.DELIVERED, current: false
      }
    )
  }

  stages.push({
    key: 'delivered', label: pickup ? 'Picked Up' : 'Delivered',
    description: pickup ? 'Handed over at pickup.' : 'Delivered to your address.',
    at: deliveredAt ?? null, done: reached.DELIVERED
  })

  return { cancelled: false, stages }
}

// The real, sanitized source of truth sent to the storefront — never the
// raw order. Internal logistics (courier name, tracking number, tracking
// URL, which delivery method was used, raw timeline text, internal notes)
// are excluded here, server-side, not merely hidden in the UI.
async function sanitizeForTracking(order) {
  const registered = await Customer.exists({ phone: normalizePhone(order.phone) })
  return {
    orderId: order.orderId,
    placedAt: order.placedAt,
    status: order.status,
    tracking: buildTrackingStages(order),
    estimatedDeliveryAt: order.estimatedDeliveryAt || null,
    orderType: registered ? 'registered' : 'guest',
    customer: order.customer,
    phone: maskPhone(order.phone),
    address: order.address,
    city: order.city,
    fulfilment: order.fulfilment,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    subtotal: order.subtotal,
    discount: order.discount,
    shipping: order.shipping,
    total: order.total,
    cancelReason: order.cancelReason || '',
    canCancel: order.status === 'PLACED' || order.status === 'PACKED',
    items: order.items.map(item => ({
      productId: item.productId, productName: item.productName, category: item.category,
      color: item.color, size: item.size, qty: item.qty, price: item.price,
      lineTotal: item.lineTotal ?? item.price * item.qty, kind: item.kind
    }))
  }
}

function maskPhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return digits.length >= 4 ? '•'.repeat(Math.max(0, digits.length - 4)) + digits.slice(-4) : phone
}

export async function requestTrackingOtp({ orderId, phone, ip, config }) {
  const normalized = normalizePhone(phone) || 'invalid'
  // Rate-limited on every call, matching pair or not — bounds abuse of this
  // endpoint even for combinations that don't exist, rather than only
  // limiting the "expensive" (real OTP send) path.
  await limitOtp(ip, normalized, config)
  const order = await findOrderByPhone(orderId, phone)
  // Always the same response shape — only a real match additionally
  // rate-limits per order and actually creates/sends a code, so a guesser
  // can't learn anything from the body alone.
  if (order) {
    await limitOtp(ip, normalized + ':' + order.orderId, config)
    const result = await createOtpChallenge({ phone: normalized, purpose: PURPOSE, config })
    return { sent: true, cooldownMs: result.cooldownMs, devCode: result.devCode }
  }
  return { sent: true, cooldownMs: config.otpResendCooldownMs }
}

export async function verifyTrackingOtp({ orderId, phone, code }) {
  const order = await findOrderByPhone(orderId, phone)
  if (!order) throw GENERIC_INVALID()
  await consumeOtpChallenge({ phone: normalizePhone(phone), purpose: PURPOSE, code })
  const token = signTicket({ orderId: order.orderId, phone: order.phone, scope: PURPOSE }, TICKET_TTL_MS)
  return { token, expiresAt: new Date(Date.now() + TICKET_TTL_MS).toISOString() }
}

// MSG91 widget verification path used by the storefront login flow. The
// verified phone comes from MSG91, never from the browser request body.
export async function verifyTrackingMsg91({ orderId, accessToken, config, verifyAccessToken }) {
  const phone = await verifyAccessToken(accessToken)
  if (!await consumeOnceToken('track-msg91', accessToken)) {
    throw authError(401, 'This verification token has already been used. Please request a new OTP.', 'MSG91_TOKEN_REUSED')
  }
  await limitOtp(null, 'track-verify:' + phone, config)
  const order = await findOrderByPhone(orderId, phone)
  if (!order) throw GENERIC_INVALID()
  const token = signTicket({ orderId: order.orderId, phone: order.phone, scope: PURPOSE }, TICKET_TTL_MS)
  return { token, expiresAt: new Date(Date.now() + TICKET_TTL_MS).toISOString() }
}

// Resolves which phone (if any) this request is authorized to view orderId
// as — either the signed-in customer's own verified phone, or a valid
// order-scoped tracking ticket. Never trusts a client-supplied phone alone.
function resolvePhone(req, orderId) {
  if (req.customer) return req.customer.phone
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  const payload = token && verifyTicket(token)
  if (payload?.scope === PURPOSE && payload.orderId === orderId) return payload.phone
  return null
}

export function resolveTrackingPhone(req, orderId) {
  const phone = resolvePhone(req, clean(orderId))
  if (!phone) throw GENERIC_INVALID()
  return phone
}

export async function getOrderForTracking(req, orderId) {
  const phone = resolveTrackingPhone(req, orderId)
  const order = await findOrderByPhone(orderId, phone)
  if (!order) throw GENERIC_INVALID()
  return sanitizeForTracking(order)
}

export async function cancelOrderForTracking(req, orderId) {
  const phone = resolveTrackingPhone(req, orderId)
  const order = await cancelCustomerOrder(orderId, phone)
  return sanitizeForTracking(order)
}
