import { Router } from 'express'
import Customer from '../models/Customer.js'
import CustomerCart from '../models/CustomerCart.js'
import CustomerAuthIdentity from '../models/CustomerAuthIdentity.js'
import { clean } from '../operations/utils/validate.js'
import { asyncRoute, customerSessionToken } from '../middleware/customerAuth.js'
import { verifyGoogleIdToken } from '../services/googleAuth.js'
import {
  authError, consumeOtpChallenge, createIdentity, createOtpChallenge, customerViewWithMethods,
  findIdentity, newSession, normalizePhone, revokeAllSessions, revokeSession, signTicket,
  validEmail, verifyTicket
} from '../services/customerAuth.js'

function checkFields(fields) {
  if (Object.keys(fields).length) throw authError(400, 'Check the highlighted fields.', undefined, fields)
}

export default function customerAuthRoutes(config, guards) {
  const router = Router()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  async function sendSessionCookie(res, customer) {
    const session = await newSession(customer, config)
    res.cookie(config.cookieName, session.token, { ...config.cookieOptions, expires: session.expiresAt })
  }

  function requirePhone(input) {
    const phone = normalizePhone(input)
    checkFields(phone ? {} : { phone: 'Enter a valid 10-digit mobile number.' })
    return phone
  }

  // --- Mobile OTP: login / first-time signup -------------------------------

  router.post('/otp/send', guards.rateLimitOtp, asyncRoute(async (req, res) => {
    const phone = requirePhone(req.body?.phone)
    const result = await createOtpChallenge({ phone, purpose: 'login', config })
    res.json({ sent: true, cooldownMs: result.cooldownMs, expiresAt: result.expiresAt, devCode: result.devCode })
  }))

  router.post('/otp/verify', asyncRoute(async (req, res) => {
    const phone = requirePhone(req.body?.phone)
    const challenge = await consumeOtpChallenge({ phone, purpose: 'login', code: req.body?.code })

    const identity = await findIdentity('mobile', phone)
    if (!identity) {
      const verificationTicket = signTicket({ phone, challengeId: String(challenge._id) })
      return res.json({ status: 'new', verificationTicket })
    }

    const customer = await Customer.findById(identity.customerId)
    if (!customer || customer.status !== 'active') throw authError(403, 'This account is not available.', 'ACCOUNT_SUSPENDED')
    await sendSessionCookie(res, customer)
    res.json({ status: 'returning', customer: await customerViewWithMethods(customer) })
  }))

  router.post('/profile/complete', asyncRoute(async (req, res) => {
    const payload = verifyTicket(req.body?.verificationTicket)
    if (!payload?.phone) throw authError(401, 'Please verify your mobile number again.', 'VERIFICATION_EXPIRED')
    const phone = payload.phone

    const name = clean(req.body?.name)
    const email = clean(req.body?.email)
    const fields = {}
    if (!name || name.length > 160) fields.name = 'Enter your name.'
    if (!validEmail(email)) fields.email = 'Enter a valid email address.'
    checkFields(fields)

    if (await findIdentity('mobile', phone)) {
      throw authError(409, 'This number is already registered. Please sign in instead.', 'PHONE_IN_USE')
    }

    const customer = await Customer.create({ phone, name, email, phoneVerifiedAt: new Date() })
    await createIdentity('mobile', phone, customer._id)
    await sendSessionCookie(res, customer)
    res.status(201).json({ customer: await customerViewWithMethods(customer) })
  }))

  // --- Google sign-in --------------------------------------------------------
  // First-time Google sign-in logs the customer in immediately — no mobile
  // OTP step. This means a brand-new Google customer has no phone at all
  // until they add one (OTP-verified, same as changing a number) from
  // Account Settings; see the /mobile/change/* routes below, and
  // Checkout.jsx's inline per-order phone prompt for customers without one.
  // Linking Google to an *existing* mobile-OTP account is still available,
  // but only the explicit, already-authenticated route below (/google/link)
  // — never silently by matching email, which this skips entirely.

  router.post('/google', asyncRoute(async (req, res) => {
    const token = await verifyGoogleIdToken(req.body?.idToken, config.googleClientId)
    const identity = await findIdentity('google', token.sub)
    let customer
    if (identity) {
      customer = await Customer.findById(identity.customerId)
      if (!customer || customer.status !== 'active') throw authError(403, 'This account is not available.', 'ACCOUNT_SUSPENDED')
    } else {
      // Still no auto-merge (see the comment above) — but if this email
      // already belongs to an existing phone/OTP account, warn instead of
      // silently creating a second, disconnected customer record.
      if (token.email) {
        const existingByEmail = await Customer.findOne({ email: token.email })
        const linkedToMobile = existingByEmail
          && await CustomerAuthIdentity.findOne({ customerId: existingByEmail._id, provider: 'mobile' })
        if (linkedToMobile) {
          throw authError(409,
            'An account with this email already exists. Sign in with your mobile number, then link Google from Account Settings.',
            'EMAIL_LINKED_TO_MOBILE_ACCOUNT')
        }
      }
      const name = clean(token.name) || (token.email ? token.email.split('@')[0] : 'Dripp Customer')
      customer = await Customer.create({ name, email: token.email })
      await createIdentity('google', token.sub, customer._id, token.email)
    }
    await sendSessionCookie(res, customer)
    res.json({ status: 'returning', customer: await customerViewWithMethods(customer) })
  }))

  // --- Session lifecycle -------------------------------------------------

  router.get('/me', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    res.json({ customer: await customerViewWithMethods(req.customer) })
  }))

  router.post('/logout', asyncRoute(async (req, res) => {
    const token = customerSessionToken(req, config)
    await revokeSession(token)
    res.clearCookie(config.cookieName, config.cookieOptions).status(204).end()
  }))

  router.post('/logout-all', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    await revokeAllSessions(req.customer._id)
    res.clearCookie(config.cookieName, config.cookieOptions).status(204).end()
  }))

  // --- Change mobile number (requires existing session) -------------------

  router.post('/mobile/change/request', guards.requireCustomerSession, guards.rateLimitOtp, asyncRoute(async (req, res) => {
    const newPhone = requirePhone(req.body?.newPhone)
    if (await findIdentity('mobile', newPhone)) throw authError(409, 'That number is already in use.', 'PHONE_IN_USE')
    const result = await createOtpChallenge({ phone: newPhone, purpose: 'change-number', config })
    res.json({ sent: true, cooldownMs: result.cooldownMs, expiresAt: result.expiresAt, devCode: result.devCode })
  }))

  router.post('/mobile/change/verify', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    const newPhone = requirePhone(req.body?.newPhone)
    await consumeOtpChallenge({ phone: newPhone, purpose: 'change-number', code: req.body?.code })
    if (await findIdentity('mobile', newPhone)) throw authError(409, 'That number is already in use.', 'PHONE_IN_USE')

    // upsert: a Google-only customer adding their first phone number has no
    // existing 'mobile' identity to update yet — this both changes an
    // existing number and adds a first one with the same call.
    await CustomerAuthIdentity.updateOne(
      { provider: 'mobile', customerId: req.customer._id }, { subject: newPhone }, { upsert: true }
    )
    const customer = await Customer.findByIdAndUpdate(
      req.customer._id, { phone: newPhone, phoneVerifiedAt: new Date() }, { new: true }
    )
    res.json({ customer: await customerViewWithMethods(customer) })
  }))

  // --- Explicit Google link/unlink from account settings -------------------

  router.post('/google/link', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    const token = await verifyGoogleIdToken(req.body?.idToken, config.googleClientId)
    const existing = await findIdentity('google', token.sub)
    if (existing && String(existing.customerId) !== String(req.customer._id)) {
      throw authError(409, 'This Google account is already linked to another Dripp account.', 'GOOGLE_ALREADY_LINKED_ELSEWHERE')
    }
    if (!existing) await createIdentity('google', token.sub, req.customer._id, token.email)
    res.json({ customer: await customerViewWithMethods(req.customer) })
  }))

  router.delete('/google/link', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    await CustomerAuthIdentity.deleteOne({ customerId: req.customer._id, provider: 'google' })
    res.json({ customer: await customerViewWithMethods(req.customer) })
  }))

  // --- Customer cart (server-side, for guest-cart merge on login) ---------

  router.get('/cart', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    const cart = await CustomerCart.findOne({ customerId: req.customer._id }).lean()
    res.json({ items: cart?.items ?? [], couponCode: cart?.couponCode ?? null })
  }))

  router.put('/cart', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 200).map(item => ({
      productId: clean(item?.productId), size: clean(item?.size), qty: Math.max(1, Math.min(20, Number(item?.qty) || 1))
    })).filter(item => item.productId && item.size) : []
    const couponCode = clean(req.body?.couponCode) || null
    await CustomerCart.findOneAndUpdate(
      { customerId: req.customer._id }, { items, couponCode }, { upsert: true }
    )
    res.json({ items, couponCode })
  }))

  return router
}
