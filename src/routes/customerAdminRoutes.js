import { Router } from 'express'
import mongoose from 'mongoose'
import Customer from '../models/Customer.js'
import CustomerAuthIdentity from '../models/CustomerAuthIdentity.js'
import CustomerSession from '../models/CustomerSession.js'
import { asyncRoute } from '../middleware/adminAuth.js'
import { authError } from '../services/adminAuth.js'
import { revokeAllSessions } from '../services/customerAuth.js'
import { listCustomerOrders } from '../operations/services/customerOrders.js'

const missingCustomer = () => authError(404, 'Customer not found.', 'CUSTOMER_NOT_FOUND')
const maskSubject = (provider, subject) => provider === 'mobile'
  ? subject
  : subject.slice(0, 4) + '…' + subject.slice(-4)

// Named-field allowlists only — never spread/serialize a raw Customer,
// CustomerAuthIdentity, CustomerOtpChallenge or CustomerSession document,
// so a new sensitive field added to any of those models can never leak into
// an admin response just by forgetting to redact it here.
function listItemView(customer, authMethods) {
  const { _id, phone, name, email, status, createdAt, lastLoginAt } = customer
  return { id: String(_id), phone, name, email, status, authMethods, registeredAt: createdAt, lastLoginAt }
}

export default function customerAdminRoutes(guards) {
  const router = Router()
  router.use(guards.requireSession, guards.requireReady)
  router.param('id', (_req, _res, next, id) => next(mongoose.isObjectIdOrHexString(id) ? undefined : missingCustomer()))

  router.get('/', asyncRoute(async (req, res) => {
    const { q, status, authMethod, from, to } = req.query
    const page = Math.max(1, Number(req.query.page) || 1)
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25))

    const filter = {}
    if (status) filter.status = status
    if (from || to) {
      filter.createdAt = {}
      if (from) filter.createdAt.$gte = new Date(from)
      if (to) filter.createdAt.$lte = new Date(to)
    }
    if (q) {
      const term = String(q).trim()
      filter.$or = [
        { name: { $regex: term, $options: 'i' } },
        { phone: { $regex: term, $options: 'i' } },
        { email: { $regex: term, $options: 'i' } }
      ]
    }
    if (authMethod) {
      const ids = await CustomerAuthIdentity.find({ provider: authMethod }).distinct('customerId')
      filter._id = { $in: ids }
    }

    const [customers, total] = await Promise.all([
      Customer.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Customer.countDocuments(filter)
    ])
    const identities = await CustomerAuthIdentity.find({ customerId: { $in: customers.map(c => c._id) } }).lean()
    const methodsByCustomer = new Map()
    for (const identity of identities) {
      const key = String(identity.customerId)
      methodsByCustomer.set(key, [...(methodsByCustomer.get(key) ?? []), identity.provider])
    }
    res.json({
      items: customers.map(customer => listItemView(customer, methodsByCustomer.get(String(customer._id)) ?? [])),
      total
    })
  }))

  router.get('/:id', asyncRoute(async (req, res) => {
    const customer = await Customer.findById(req.params.id).lean()
    if (!customer) throw missingCustomer()
    const identities = await CustomerAuthIdentity.find({ customerId: customer._id }).lean()
    const sessionCount = await CustomerSession.countDocuments({ customerId: customer._id, expiresAt: { $gt: new Date() } })
    const recentOrders = await listCustomerOrders(customer.phone)

    res.json({
      ...listItemView(customer, identities.map(identity => identity.provider)),
      addresses: customer.addresses,
      linkedIdentities: identities.map(identity => ({
        provider: identity.provider, maskedSubject: maskSubject(identity.provider, identity.subject), linkedAt: identity.createdAt
      })),
      sessionCount,
      recentOrders: recentOrders.slice(0, 10).map(order => ({
        orderId: order.orderId, status: order.status, total: order.total, placedAt: order.placedAt
      }))
    })
  }))

  router.patch('/:id/status', asyncRoute(async (req, res) => {
    const { status } = req.body ?? {}
    if (!['active', 'suspended'].includes(status)) throw authError(400, 'Choose Active or Suspended.')
    const customer = await Customer.findById(req.params.id)
    if (!customer) throw missingCustomer()
    customer.status = status
    await customer.save()
    if (status === 'suspended') await revokeAllSessions(customer._id)
    const identities = await CustomerAuthIdentity.find({ customerId: customer._id }).lean()
    res.json(listItemView(customer, identities.map(identity => identity.provider)))
  }))

  router.post('/:id/revoke-sessions', asyncRoute(async (req, res) => {
    const customer = await Customer.findById(req.params.id)
    if (!customer) throw missingCustomer()
    await revokeAllSessions(customer._id)
    res.status(204).end()
  }))

  return router
}
