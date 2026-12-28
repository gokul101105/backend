import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import mongoose from 'mongoose'
import AdminUser from '../src/models/AdminUser.js'
import { hashPassword, initAdminAuth, newSession } from '../src/services/adminAuth.js'
import { initArtwork } from '../src/operations/services/artwork.js'

const uri = process.env.TEST_WORKSPACE_MONGODB_URI
const origin = 'http://localhost:5174'
const line = { productId: 'tee', variantId: 'black', size: 'S', qty: 1, price: '125.50', kind: 'regular' }
const library = { id: 'print', name: 'Library print', imageUrl: '/images/print.png' }
const stock = { S: 4, M: 1, L: 0, XL: 0 }
const exported = {
  'categories.json': [{ slug: 'shirts', name: 'Shirts' }],
  'collections.json': [],
  'designs.json': [library],
  'products.json': [{ id: 'tee', name: 'Tee', slug: 'tee', sku: 'TEE', category: 'shirts', images: [], price: 125, mrp: 150,
    variants: [{ id: 'black', color: 'Black', sku: 'TEE-B', stock, images: [] }] }],
  'orders.json': [{
    orderId: 'ORD-LEGACY', customer: 'Legacy Customer', status: 'PACKED', placedAt: '2026-01-01T10:00:00Z',
    items: [{ ...line, price: 125 }], timeline: [], subtotal: 125, discount: 0, shipping: 0, total: 125
  }],
  'returns.json': [], 'inventory-log.json': [],
  'settings.json': { storeName: 'Test Store', email: 'store@example.test', phone: '9123456789', address: 'Test address', lowStockLimit: 3 }
}

function draft(overrides = {}) {
  return {
    requestKey: randomUUID(), source: 'instagram', customer: 'Order customer', fulfilment: 'pickup',
    paymentStatus: 'unpaid', placedAt: new Date(Date.now() - 1000).toISOString(), items: [line], ...overrides
  }
}

test('shared workspace import, mixed orders, stock concurrency and artwork', { skip: !uri && 'Set TEST_WORKSPACE_MONGODB_URI to a test replica set.' }, async t => {
  const dbName = 'dripp_workspace_test_' + randomUUID().replaceAll('-', '')
  let server
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    try {
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase()
    } finally {
      await mongoose.disconnect()
    }
  })
  process.env.ADMIN_ORIGINS = origin
  process.env.NODE_ENV = 'test'
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 6000 })
  await initAdminAuth()
  await initArtwork()
  const { default: app } = await import('../src/app.js')
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const path = '/api/admin/workspace'
  const passwordHash = await hashPassword('isolated integration password')
  async function login(role) {
    const user = await AdminUser.create({ name: role, email: role + '@example.test', passwordHash, role })
    return 'dripp_admin_session=' + (await newSession(user)).token
  }
  const owner = await login('owner')
  const admin = await login('admin')
  const staff = await login('staff')
  async function request(endpoint, { cookie = owner, data, form } = {}) {
    const headers = { Origin: origin }
    if (cookie) headers.Cookie = cookie
    if (data) headers['Content-Type'] = 'application/json'
    const response = await fetch(base + endpoint, { headers, method: data || form ? 'POST' : 'GET', body: form ?? (data && JSON.stringify(data)) })
    const json = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : null
    return { status: response.status, response, json }
  }
  const command = (command, args = [], cookie = owner) => request(path + '/command', { cookie, data: { command, args } })
  const imported = (confirm, cookie = owner, data = exported) => request(path + '/import', { cookie, data: { confirm, data } })
  const stockOf = async size => (await command('products.get', ['tee'])).json.variants[0].stock[size]

  assert.equal((await command('orders.list', [], '')).status, 401)
  assert.equal((await command('orders.list')).json.code, 'WORKSPACE_IMPORT_REQUIRED')
  assert.equal((await imported(false, staff)).status, 403)
  assert.equal((await imported(false, admin)).status, 200)
  assert.equal((await imported(false, owner, {})).status, 400)
  assert.deepEqual((await imported(false)).json, {
    counts: { products: 1, categories: 1, collections: 0, designs: 1, orders: 1, returns: 0, 'inventory-log': 0 }, imported: false
  })
  assert.equal((await request(path + '/status')).json.ready, false)
  assert.equal((await imported(true)).status, 200)
  assert.equal((await imported(true)).status, 409)
  assert.equal(await stockOf('S'), 4)
  assert.equal((await command('orders.get', ['ORD-LEGACY'], staff)).json.status, 'PACKED')

  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5v8AAAAASUVORK5CYII=', 'base64')
  const form = new FormData()
  form.append('file', new Blob([image], { type: 'image/png' }), 'design.png')
  const uploaded = await request(path + '/artwork', { form })
  assert.equal(uploaded.status, 201)
  const id = uploaded.json.id
  assert.equal((await request(path + '/artwork/' + id, { cookie: staff })).status, 404)
  assert.equal((await request(path + '/artwork/' + id, { cookie: '' })).status, 401)
  assert.equal((await request('/uploads/' + id + '.png')).status, 404)

  const input = draft({ items: [line, { ...line, kind: 'custom', artworkId: id, instructions: 'Front print' }], discount: '10' })
  const created = await command('orders.create', [input])
  assert.equal(created.status, 200, JSON.stringify(created.json))
  const order = created.json
  assert.equal(order.total, 241)
  assert.equal(order.items[1].custom.artworkId, id)
  assert.equal(order.items[1].productName, 'Tee')
  assert.equal(await stockOf('S'), 2)
  assert.equal((await command('orders.create', [input])).json.orderId, order.orderId)
  assert.equal((await command('orders.create', [{ ...input, discount: '5' }])).status, 409)
  assert.equal(await stockOf('S'), 2)
  const file = await request(path + '/artwork/' + id + '?download=1', { cookie: staff })
  assert.equal(file.status, 200)
  assert.match(file.response.headers.get('content-disposition'), /attachment/)
  assert.deepEqual(Buffer.from(await file.response.arrayBuffer()), image)

  assert.equal((await command('recordOrderPayment', [order.orderId, { paymentMethod: 'cash' }], staff)).json.paymentStatus, 'paid')
  assert.equal((await command('updateOrderStatus', [order.orderId, 'PACKED'])).json.status, 'PACKED')
  assert.equal((await command('updateOrderStatus', [order.orderId, 'SHIPPED'])).status, 400)
  assert.equal((await command('updateOrderStatus', [order.orderId, 'DELIVERED'])).json.status, 'DELIVERED')
  assert.equal((await command('returns.options', [order.orderId], staff)).json.availableItems[1].availableQty, 1)

  const forDelivery = () => draft({ fulfilment: 'delivery', phone: '9123456789', city: 'Chennai',
    address: 'Sample address', items: [{ ...line, size: 'M' }] })
  const submissions = await Promise.all([command('orders.create', [forDelivery()]), command('orders.create', [forDelivery()], staff)])
  assert.deepEqual(submissions.map(result => result.status).sort(), [200, 400])
  assert.equal(await stockOf('M'), 0)
  const delivery = submissions.find(result => result.status === 200).json
  assert.equal((await command('cancelOrder', [delivery.orderId, 'Customer cancelled'])).json.status, 'CANCELLED')
  assert.equal(await stockOf('M'), 1)
  assert.equal((await command('cancelOrder', [delivery.orderId, 'Repeat'])).status, 400)
  assert.equal(await stockOf('M'), 1)
  const shipped = (await command('orders.create', [forDelivery()])).json
  assert.equal((await command('updateOrderStatus', [shipped.orderId, 'PACKED'])).status, 200)
  assert.equal((await command('updateOrderStatus', [shipped.orderId, 'SHIPPED'])).status, 400)
  assert.equal((await command('updateOrderStatus', [shipped.orderId, 'SHIPPED', { courier: 'Courier', tracking: 'TEST-1' }])).json.status, 'SHIPPED')
  assert.equal((await command('updateOrderStatus', [shipped.orderId, 'DELIVERED'])).json.status, 'DELIVERED')
  assert.equal((await command('orders.create', [draft({ items: [{ ...line, qty: 3 }] })])).status, 400)
  assert.equal(await stockOf('S'), 2)
  const returnCase = await command('returns.create', [{ orderId: order.orderId, reason: 'Wrong fit', quantities: { 1: 1 } }], staff)
  assert.equal(returnCase.status, 200)
  const returnId = returnCase.json.id
  assert.equal((await command('returns.approve', [returnId])).json.status, 'APPROVED')
  assert.equal((await command('returns.receive', [returnId, [1]])).json.status, 'RECEIVED')
  assert.equal(await stockOf('S'), 3)
  assert.equal((await command('returns.refund', [returnId, 100])).json.status, 'REFUNDED')
})
