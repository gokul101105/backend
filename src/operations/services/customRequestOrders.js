import { writeData } from './database.js'

// A custom design request has no catalogue product/variant behind it (the
// customer only picked a category, colour, and size on the storefront's
// upload form), so this builds the order directly rather than going through
// createManualOrder's catalogue/stock validation — the category's own
// Default price stands in for a line price, and the delivery address comes
// from the same fields a normal storefront checkout collects.
export function createCustomRequestOrder({ name, phone, address, city, category, color, size, qty, placement, sides, previewImages = [] }, priceRupees) {
  return writeData(data => {
    const following = data.orders.reduce((highest, order) => Math.max(highest, Number(/^CUS-(\d+)$/.exec(order.orderId)?.[1] ?? 0)), 0) + 1
    const orderId = 'CUS-' + String(following).padStart(6, '0')
    const at = new Date().toISOString()
    const price = Math.max(0, Number(priceRupees) || 0)
    const quantity = Math.max(1, Number(qty) || 1)
    const subtotal = Math.round(price * quantity * 100) / 100
    const images = sides.flatMap(side => side.imageUrls.map(url => ({ url, label: side.label })))
    const order = {
      orderId, requestKey: '', requestHash: '', source: 'customRequest', sourceDetail: '',
      customer: name, phone, fulfilment: 'delivery', address, city,
      orderNote: 'Submitted via custom design upload.',
      paymentStatus: 'unpaid', paymentMethod: '', placedAt: at, status: 'PLACED',
      items: [{
        productName: 'Custom print', category, color, size, qty: quantity, price, kind: 'custom',
        custom: { instructions: placement, images, previewImages }
      }],
      subtotal, discount: 0, shipping: 0, total: subtotal,
      courier: '', tracking: '', cancelReason: '',
      timeline: [{ status: 'PLACED', detail: 'Auto-created from a custom design request', at }]
    }
    data.orders.push(order)
    return order
  })
}
