import { Router } from 'express'
import { asyncRoute } from '../middleware/adminAuth.js'
import { authError } from '../services/adminAuth.js'
import { cancelCustomerOrder, createCustomerOrder, getCustomerOrder, listCustomerOrders } from '../operations/services/customerOrders.js'

const router = Router()

router.post('/', asyncRoute(async (req, res) => {
  res.status(201).json(await createCustomerOrder(req.body))
}))

router.get('/', asyncRoute(async (req, res) => {
  res.json(await listCustomerOrders(req.query.phone))
}))

router.get('/:id', asyncRoute(async (req, res) => {
  const order = await getCustomerOrder(req.params.id, req.query.phone)
  if (!order) throw authError(404, 'Order not found.')
  res.json(order)
}))

router.post('/:id/cancel', asyncRoute(async (req, res) => {
  res.json(await cancelCustomerOrder(req.params.id, req.body?.phone))
}))

export default router
