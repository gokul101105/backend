import { Router } from 'express'
import { asyncRoute } from '../middleware/adminAuth.js'
import { authError } from '../services/adminAuth.js'
import { cancelCustomerOrder, createCustomerOrder, getCustomerOrder, listCustomerOrders } from '../operations/services/customerOrders.js'

// When a customer session cookie is present, their verified phone always
// wins over whatever phone a request body/query claims — so a logged-in
// shopper can never place or view an order under someone else's number.
// Guest checkout (no session) keeps trusting the supplied phone, unchanged.

export default function orderRoutes(customerGuards) {
  const router = Router()
  router.use(customerGuards.optionalCustomerSession)

  router.post('/', asyncRoute(async (req, res) => {
    const body = req.customer ? { ...req.body, phone: req.customer.phone } : req.body
    res.status(201).json(await createCustomerOrder(body))
  }))

  router.get('/', asyncRoute(async (req, res) => {
    res.json(await listCustomerOrders(req.customer?.phone ?? req.query.phone))
  }))

  router.get('/:id', asyncRoute(async (req, res) => {
    const order = await getCustomerOrder(req.params.id, req.customer?.phone ?? req.query.phone)
    if (!order) throw authError(404, 'Order not found.')
    res.json(order)
  }))

  router.post('/:id/cancel', asyncRoute(async (req, res) => {
    res.json(await cancelCustomerOrder(req.params.id, req.customer?.phone ?? req.body?.phone))
  }))

  return router
}
