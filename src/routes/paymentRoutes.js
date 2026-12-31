import crypto from 'node:crypto'
import { Router } from 'express'
import Razorpay from 'razorpay'
import { requireStorefrontLive } from '../middleware/storefrontAvailability.js'

const router = Router()

function razorpayClient() {
  const keyId = process.env.RAZORPAY_KEY_ID
  const keySecret = process.env.RAZORPAY_KEY_SECRET
  if (!keyId || !keySecret) {
    const error = new Error('Razorpay is not configured on the server.')
    error.status = 500
    throw error
  }
  return { keyId, client: new Razorpay({ key_id: keyId, key_secret: keySecret }) }
}

router.post('/create-order', requireStorefrontLive, async (req, res, next) => {
  try {
    const amount = Number(req.body?.amount)
    if (!Number.isSafeInteger(amount) || amount < 100) {
      return res.status(400).json({ message: 'Payment amount must be at least 100 paise.' })
    }
    const receipt = String(req.body?.receipt || `dripp_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
    const { keyId, client } = razorpayClient()
    const order = await client.orders.create({ amount, currency: 'INR', receipt })
    res.json({ key_id: keyId, order_id: order.id, amount: order.amount, currency: order.currency })
  } catch (error) {
    if (error?.statusCode === 401 || error?.status === 401 || error?.error?.code === 'AUTHENTICATION_ERROR'
      || (error?.statusCode === 400 && error?.error?.description === 'Access Denied')) {
      error.status = 401
      error.message = 'Razorpay denied this server. Use Test Mode locally, or whitelist the backend server IP for Live Mode.'
    } else {
      error.status = 500
      error.message = 'Could not create the Razorpay order.'
    }
    next(error)
  }
})

router.post('/verify-payment', requireStorefrontLive, (req, res) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body ?? {}
  if (!orderId || !paymentId || !signature) {
    return res.status(400).json({ message: 'Payment verification fields are required.' })
  }
  const secret = process.env.RAZORPAY_KEY_SECRET
  if (!secret) return res.status(500).json({ message: 'Razorpay is not configured on the server.' })

  const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')
  const expectedBuffer = Buffer.from(expected, 'utf8')
  const signatureBuffer = Buffer.from(String(signature), 'utf8')
  const valid = expectedBuffer.length === signatureBuffer.length && crypto.timingSafeEqual(expectedBuffer, signatureBuffer)
  if (!valid) return res.status(400).json({ message: 'Payment signature verification failed.' })
  return res.json({ verified: true, razorpay_order_id: orderId, razorpay_payment_id: paymentId })
})

export default router
