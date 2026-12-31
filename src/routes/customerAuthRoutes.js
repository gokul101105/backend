import { Router } from 'express'
import Customer from '../models/Customer.js'
import CustomerCart from '../models/CustomerCart.js'
import CustomerAuthIdentity from '../models/CustomerAuthIdentity.js'
import { clean } from '../operations/utils/validate.js'
import { asyncRoute, customerSessionToken } from '../middleware/customerAuth.js'
import { verifyGoogleIdToken } from '../services/googleAuth.js'
import { verifyMsg91AccessToken } from '../services/msg91Auth.js'
import {
  authError, consumeOnceToken, consumeOtpChallenge, createIdentity, createOtpChallenge,
  customerViewWithMethods, escapeRegExp, findIdentity, limitOtp, maskPhone, newSession,
  normalizeEmail, normalizePhone, revokeAllSessions, revokeSession, signTicket, validEmail,
  verifyTicket
} from '../services/customerAuth.js'
import { requireStorefrontLive } from '../middleware/storefrontAvailability.js'

const googleLinkExpired = () => authError(
  401,
  'Your Google sign-in session expired. Please continue with Google again.',
  'GOOGLE_LINK_EXPIRED'
)

function checkFields(fields) {
  if (Object.keys(fields).length) throw authError(400, 'Check the highlighted fields.', undefined, fields)
}

export default function customerAuthRoutes(config, guards, { verifyGoogleToken = verifyGoogleIdToken } = {}) {
  const router = Router()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  router.use((req, res, next) => req.path === '/cart' && ['PUT', 'POST', 'DELETE'].includes(req.method)
    ? requireStorefrontLive(req, res, next) : next())

  async function sendSessionCookie(res, customer) {
    const session = await newSession(customer, config)
    res.cookie(config.cookieName, session.token, { ...config.cookieOptions, expires: session.expiresAt })
  }

  function requirePhone(input) {
    const phone = normalizePhone(input)
    checkFields(phone ? {} : { phone: 'Enter a valid 10-digit mobile number.' })
    return phone
  }

  async function completeMobileLogin(res, phone, ticketMeta) {
    const identity = await findIdentity('mobile', phone)
    if (!identity) {
      const verificationTicket = signTicket({ phone, ...ticketMeta })
      return { status: 'new', verificationTicket }
    }

    const customer = await Customer.findById(identity.customerId)
    if (!customer || customer.status !== 'active') throw authError(403, 'This account is not available.', 'ACCOUNT_SUSPENDED')
    await sendSessionCookie(res, customer)
    return { status: 'returning', customer: await customerViewWithMethods(customer) }
  }

  async function applyMobileChange(customerId, newPhone) {
    if (await findIdentity('mobile', newPhone)) throw authError(409, 'That number is already in use.', 'PHONE_IN_USE')

    const previous = await Customer.findById(customerId).select('phone phoneVerifiedAt').lean()
    let updatedCustomer
    try {
      updatedCustomer = await Customer.findByIdAndUpdate(
        customerId, { phone: newPhone, phoneVerifiedAt: new Date() }, { new: true }
      )
    } catch (error) {
      if (error?.code === 11000) throw authError(409, 'That number is already in use.', 'PHONE_IN_USE')
      throw error
    }

    // upsert: a Google-only customer adding their first phone number has no
    // existing 'mobile' identity to update yet — this both changes an
    // existing number and adds a first one with the same call.
    try {
      await CustomerAuthIdentity.updateOne(
        { provider: 'mobile', customerId }, { subject: newPhone }, { upsert: true }
      )
    } catch (error) {
      const rollback = previous?.phone
        ? { $set: { phone: previous.phone, phoneVerifiedAt: previous.phoneVerifiedAt ?? null } }
        : { $unset: { phone: 1, phoneVerifiedAt: 1 } }
      await Customer.findByIdAndUpdate(customerId, rollback).catch(() => {})
      if (error?.code === 11000 || error?.code === 'IDENTITY_ALREADY_LINKED') {
        throw authError(409, 'That number is already in use.', 'PHONE_IN_USE')
      }
      throw error
    }
    return customerViewWithMethods(updatedCustomer)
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
    res.json(await completeMobileLogin(res, phone, { challengeId: String(challenge._id) }))
  }))

  router.post('/otp/msg91', guards.rateLimitOtp, asyncRoute(async (req, res) => {
    const rawToken = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : ''
    const phone = await verifyMsg91AccessToken(rawToken, config.msg91AuthKey)
    if (!await consumeOnceToken('msg91-token', rawToken)) {
      throw authError(401, 'This verification token has already been used. Please request a new OTP.', 'MSG91_TOKEN_REUSED')
    }
    await limitOtp(null, 'verify:' + phone, {
      ...config,
      otpSendMaxPerPhone15Min: config.otpSendMaxPerPhone15Min * 2
    })
    res.json(await completeMobileLogin(res, phone, { provider: 'msg91' }))
  }))

  router.post('/profile/complete', guards.rateLimitOtp, asyncRoute(async (req, res) => {
    const payload = verifyTicket(req.body?.verificationTicket)
    if (!payload?.phone) throw authError(401, 'Please verify your mobile number again.', 'VERIFICATION_EXPIRED')
    const phone = payload.phone
    await limitOtp(null, 'profile:' + phone, config)

    const name = clean(req.body?.name)
    const email = normalizeEmail(req.body?.email)
    const fields = {}
    if (!name || name.length > 160) fields.name = 'Enter your name.'
    if (!validEmail(email)) fields.email = 'Enter a valid email address.'
    checkFields(fields)

    if (payload.jti && !await consumeOnceToken('ticket', payload.jti)) {
      throw authError(401, 'Please verify your mobile number again.', 'VERIFICATION_EXPIRED')
    }

    if (await findIdentity('mobile', phone)) {
      throw authError(409, 'This number is already registered. Please sign in instead.', 'PHONE_IN_USE')
    }

    let customer
    try {
      customer = await Customer.create({ phone, name, email, phoneVerifiedAt: new Date() })
    } catch (error) {
      if (error?.code === 11000) {
        throw authError(409, 'This number is already registered. Please sign in instead.', 'PHONE_IN_USE')
      }
      throw error
    }

    try {
      await createIdentity('mobile', phone, customer._id)
    } catch (error) {
      await Customer.deleteOne({ _id: customer._id }).catch(() => {})
      if (error?.code === 'IDENTITY_ALREADY_LINKED') {
        throw authError(409, 'This number is already registered. Please sign in instead.', 'PHONE_IN_USE')
      }
      throw error
    }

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
    const token = await verifyGoogleToken(req.body?.idToken, config.googleClientId)
    const identity = await findIdentity('google', token.sub)
    let customer
    if (identity) {
      customer = await Customer.findById(identity.customerId)
      if (!customer || customer.status !== 'active') throw authError(403, 'This account is not available.', 'ACCOUNT_SUSPENDED')
    } else {
      const normalizedEmail = normalizeEmail(token.email)
      if (normalizedEmail && token.emailVerified) {
        const emailPattern = new RegExp(`^${escapeRegExp(normalizedEmail)}$`, 'i')
        const candidates = await Customer.find({ email: emailPattern, status: 'active' }).lean()
        if (candidates.length) {
          const mobileIdentities = await CustomerAuthIdentity.find({
            customerId: { $in: candidates.map(candidate => candidate._id) },
            provider: 'mobile'
          }).lean()
          if (mobileIdentities.length) {
            const googleLinkTicket = signTicket({
              purpose: 'google-link',
              sub: token.sub,
              email: normalizedEmail,
              name: clean(token.name),
              expectedPhones: mobileIdentities.map(mobile => mobile.subject)
            })
            return res.json({
              status: 'link_required',
              email: normalizedEmail,
              maskedPhone: maskPhone(mobileIdentities[0].subject),
              googleLinkTicket
            })
          }
        }
      }
      const name = clean(token.name) || (normalizedEmail ? normalizedEmail.split('@')[0] : 'Dripp Customer')
      customer = await Customer.create({ name, email: normalizedEmail })
      try {
        await createIdentity('google', token.sub, customer._id, normalizedEmail)
      } catch (error) {
        await Customer.deleteOne({ _id: customer._id }).catch(() => {})
        throw error
      }
    }
    await sendSessionCookie(res, customer)
    res.json({ status: 'returning', customer: await customerViewWithMethods(customer) })
  }))

  router.post('/google/link-with-mobile', guards.rateLimitOtp, asyncRoute(async (req, res) => {
    const payload = verifyTicket(req.body?.googleLinkTicket)
    if (payload?.purpose !== 'google-link' || !payload?.sub || !Array.isArray(payload?.expectedPhones)) {
      throw googleLinkExpired()
    }

    const rawToken = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : ''
    const phone = await verifyMsg91AccessToken(rawToken, config.msg91AuthKey)
    if (!await consumeOnceToken('msg91-token', rawToken)) {
      throw authError(401, 'This verification token has already been used. Please request a new OTP.', 'MSG91_TOKEN_REUSED')
    }
    await limitOtp(null, 'verify:' + phone, {
      ...config,
      otpSendMaxPerPhone15Min: config.otpSendMaxPerPhone15Min * 2
    })

    if (!payload.expectedPhones.includes(phone)) {
      throw authError(
        409,
        'That mobile number does not match the account for this email. Verify the number shown or create a separate Google account.',
        'PHONE_MISMATCH'
      )
    }

    const mobileIdentity = await findIdentity('mobile', phone)
    const customer = mobileIdentity ? await Customer.findById(mobileIdentity.customerId) : null
    if (!customer || customer.status !== 'active') {
      throw authError(403, 'This account is not available.', 'ACCOUNT_SUSPENDED')
    }

    const existingGoogle = await findIdentity('google', payload.sub)
    if (existingGoogle && String(existingGoogle.customerId) !== String(customer._id)) {
      throw authError(409, 'This Google account is already linked to another Dripp account.', 'GOOGLE_ALREADY_LINKED_ELSEWHERE')
    }
    const accountGoogle = await CustomerAuthIdentity.findOne({ customerId: customer._id, provider: 'google' })
    if (accountGoogle && accountGoogle.subject !== payload.sub) {
      throw authError(
        409,
        'This mobile account is already linked to a different Google account. Create a separate Google account instead.',
        'MOBILE_ALREADY_LINKED_TO_OTHER_GOOGLE'
      )
    }

    if (payload.jti && !await consumeOnceToken('google-link-ticket', payload.jti)) {
      throw googleLinkExpired()
    }

    if (!existingGoogle) {
      await createIdentity('google', payload.sub, customer._id, payload.email || '')
    }
    if (!customer.email && payload.email) {
      await Customer.updateOne({ _id: customer._id }, { email: payload.email })
      customer.email = payload.email
    }

    await sendSessionCookie(res, customer)
    res.json({ status: 'returning', customer: await customerViewWithMethods(customer) })
  }))

  router.post('/google/create-separate', guards.rateLimitOtp, asyncRoute(async (req, res) => {
    const payload = verifyTicket(req.body?.googleLinkTicket)
    if (payload?.purpose !== 'google-link' || !payload?.sub) {
      throw googleLinkExpired()
    }
    await limitOtp(null, 'google:' + payload.sub, config)
    if (payload.jti && !await consumeOnceToken('google-link-ticket', payload.jti)) {
      throw googleLinkExpired()
    }

    const existing = await findIdentity('google', payload.sub)
    if (existing) {
      const customer = await Customer.findById(existing.customerId)
      if (!customer || customer.status !== 'active') throw authError(403, 'This account is not available.', 'ACCOUNT_SUSPENDED')
      await sendSessionCookie(res, customer)
      return res.json({ status: 'returning', customer: await customerViewWithMethods(customer) })
    }

    const email = normalizeEmail(payload.email)
    const name = clean(payload.name) || (email ? email.split('@')[0] : 'Dripp Customer')
    const customer = await Customer.create({ name, email })
    try {
      await createIdentity('google', payload.sub, customer._id, email)
    } catch (error) {
      await Customer.deleteOne({ _id: customer._id }).catch(() => {})
      throw error
    }

    await sendSessionCookie(res, customer)
    res.status(201).json({ status: 'returning', customer: await customerViewWithMethods(customer) })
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
    res.json({ customer: await applyMobileChange(req.customer._id, newPhone) })
  }))

  router.post('/mobile/change/msg91', guards.requireCustomerSession, guards.rateLimitOtp, asyncRoute(async (req, res) => {
    const rawToken = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : ''
    const newPhone = await verifyMsg91AccessToken(rawToken, config.msg91AuthKey)
    if (!await consumeOnceToken('msg91-token', rawToken)) {
      throw authError(401, 'This verification token has already been used. Please request a new OTP.', 'MSG91_TOKEN_REUSED')
    }
    await limitOtp(null, 'verify:' + newPhone, {
      ...config,
      otpSendMaxPerPhone15Min: config.otpSendMaxPerPhone15Min * 2
    })
    res.json({ customer: await applyMobileChange(req.customer._id, newPhone) })
  }))

  // --- Explicit Google link/unlink from account settings -------------------

  router.post('/google/link', guards.requireCustomerSession, asyncRoute(async (req, res) => {
    const token = await verifyGoogleToken(req.body?.idToken, config.googleClientId)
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
