import { Router } from 'express'
import { asyncRoute } from '../middleware/adminAuth.js'
import { authError } from '../services/adminAuth.js'
import { verifyMsg91AccessToken } from '../services/msg91Auth.js'
import { cancelCustomerOrder, createCustomerOrder, getCustomerOrder, listCustomerOrders } from '../operations/services/customerOrders.js'
import {
  cancelOrderForTracking, getOrderForTracking, requestTrackingOtp, verifyTrackingMsg91, verifyTrackingOtp
} from '../operations/services/orderTracking.js'
import { requireStorefrontLive } from '../middleware/storefrontAvailability.js'

// When a customer session cookie is present, their verified phone always
// wins over whatever phone a request body/query claims — so a logged-in
// shopper can never place or view an order under someone else's number.
// Guest checkout (no session) keeps trusting the supplied phone, unchanged.

export default function orderRoutes(customerGuards, trackingConfig) {
  const router = Router()
  router.use(customerGuards.optionalCustomerSession)
  router.use(requireStorefrontLive)

  router.post('/', asyncRoute(async (req, res) => {
    const body = req.customer ? { ...req.body, phone: req.customer.phone || req.body.phone } : req.body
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

  // --- Dedicated Track Order page: guest (OTP-verified) or registered
  // (session-verified) access to one order, never trusting a client-supplied
  // phone alone. See operations/services/orderTracking.js for the sanitized,
  // internal-logistics-free response shape and the generic/enumeration-safe
  // OTP flow.
  router.post('/track/request-otp', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await requestTrackingOtp({ orderId: req.body?.orderId, phone: req.body?.phone, ip: req.ip, config: trackingConfig }))
  }))

  router.post('/track/verify-otp', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await verifyTrackingOtp({ orderId: req.body?.orderId, phone: req.body?.phone, code: req.body?.code }))
  }))

  router.post('/track/verify-msg91', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await verifyTrackingMsg91({
      orderId: req.body?.orderId,
      accessToken: req.body?.accessToken,
      config: trackingConfig,
      verifyAccessToken: token => verifyMsg91AccessToken(token, trackingConfig.msg91AuthKey),
    }))
  }))

  router.get('/track/:orderId', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await getOrderForTracking(req, req.params.orderId))
  }))

  router.post('/track/:orderId/cancel', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await cancelOrderForTracking(req, req.params.orderId))
  }))

  return router
}
