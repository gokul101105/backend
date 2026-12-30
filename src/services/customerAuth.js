import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import Customer from '../models/Customer.js'
import CustomerAuthIdentity from '../models/CustomerAuthIdentity.js'
import CustomerOtpChallenge from '../models/CustomerOtpChallenge.js'
import CustomerSession from '../models/CustomerSession.js'
import CustomerOtpAttempt from '../models/CustomerOtpAttempt.js'
import { resolveSmsProvider } from './customerSms.js'

const otpAttemptWindow = 15 * 60 * 1000
export const digest = value => createHash('sha256').update(value).digest('hex')

export function authError(status, message, code, fields) {
  return Object.assign(new Error(message), { status, code, fields })
}

export const signInRequired = () => authError(401, 'Sign in to continue.', 'SIGN_IN_REQUIRED')
export const phonePattern = /^\d{10}$/
export const normalizePhone = value => {
  const digits = String(value ?? '').replace(/\D/g, '')
  const last10 = digits.slice(-10)
  return phonePattern.test(last10) ? '+91' + last10 : ''
}
export const validEmail = email => !email || (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
export const normalizeEmail = value => String(value ?? '').trim().toLowerCase()
export const escapeRegExp = value => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const maskPhone = phone => {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return digits.length >= 4 ? '+91 •••••' + digits.slice(-4) : String(phone ?? '')
}

export function customerView(customer) {
  const { _id, phone, name, email, phoneVerifiedAt, status, lastLoginAt, addresses, createdAt } = customer
  return { id: String(_id), phone, name, email, phoneVerifiedAt, status, lastLoginAt, addresses, createdAt }
}

async function authMethodsFor(customerId) {
  const identities = await CustomerAuthIdentity.find({ customerId }).lean()
  return identities.map(identity => identity.provider)
}

export async function customerViewWithMethods(customer) {
  return { ...customerView(customer), authMethods: await authMethodsFor(customer._id) }
}

function newOtpCode(length) {
  const max = 10 ** length
  const value = randomBytes(4).readUInt32BE(0) % max
  return String(value).padStart(length, '0')
}

function hashOtp(code, salt) {
  return digest(code + ':' + salt)
}

export async function createOtpChallenge({ phone, purpose, linkContext, config }) {
  const now = Date.now()
  const cooldownMs = Math.min(config.otpResendCooldownMs, 15 * 1000)
  const existing = await CustomerOtpChallenge.findOne({ phone, purpose, consumed: false }).sort({ _id: -1 })
  if (existing && now - existing.lastSentAt.getTime() < cooldownMs) {
    const retryAfterMs = Math.max(1000, cooldownMs - (now - existing.lastSentAt.getTime()))
    throw Object.assign(
      authError(429, `Please wait ${Math.ceil(retryAfterMs / 1000)} seconds before trying again.`, 'OTP_COOLDOWN'),
      { retryAfterMs }
    )
  }

  const code = newOtpCode(config.otpLength)
  const salt = randomBytes(16).toString('hex')
  const expiresAt = new Date(now + config.otpTtlMs)
  const lastSentAt = new Date(now)
  const resendCount = (existing?.resendCount ?? -1) + 1

  const created = await CustomerOtpChallenge.create({
    phone, purpose, codeHash: hashOtp(code, salt), salt, maxAttempts: config.otpMaxAttempts,
    resendCount, lastSentAt, expiresAt, linkContext
  })

  try {
    await resolveSmsProvider(config).send(phone, code)
  } catch (error) {
    await CustomerOtpChallenge.deleteOne({ _id: created._id }).catch(() => {})
    throw error
  }

  if (existing) {
    await CustomerOtpChallenge.updateOne({ _id: existing._id }, { consumed: true })
  }

  // The dev console provider only logs the code to the server's own
  // terminal, which is useless when the backend runs somewhere the tester
  // can't see (or just isn't watching) — surface it back to the response
  // too, but only under the same local-dev gate, never in production.
  return { cooldownMs, expiresAt, devCode: config.devOtpBypassEnabled ? code : undefined }
}

export async function consumeOtpChallenge({ phone, purpose, code }) {
  const challenge = await CustomerOtpChallenge.findOne({ phone, purpose, consumed: false }).sort({ _id: -1 })
  // Hash+compare runs even when no challenge exists, against a fixed dummy
  // hash, so a nonexistent challenge takes the same time as a wrong code —
  // same constant-time-compare trick as adminAuth.js's verifyPassword().
  const hash = challenge ? hashOtp(String(code ?? ''), challenge.salt) : hashOtp(String(code ?? ''), 'dummy-salt')
  const matches = Boolean(challenge) && timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(challenge.codeHash, 'hex'))

  if (!challenge) throw authError(401, 'Enter the code we just sent you.', 'OTP_INVALID')
  if (challenge.expiresAt.getTime() < Date.now()) throw authError(410, 'This code has expired. Request a new one.', 'OTP_EXPIRED')
  if (challenge.attempts >= challenge.maxAttempts) throw authError(429, 'Too many attempts. Request a new code.', 'OTP_MAX_ATTEMPTS')

  if (!matches) {
    await CustomerOtpChallenge.updateOne({ _id: challenge._id }, { $inc: { attempts: 1 } })
    throw authError(401, 'That code is incorrect.', 'OTP_INVALID')
  }
  const consumed = await CustomerOtpChallenge.findOneAndUpdate(
    { _id: challenge._id, consumed: false },
    { $set: { consumed: true } },
    { new: true }
  )
  if (!consumed) throw authError(401, 'Enter the code we just sent you.', 'OTP_INVALID')
  return consumed
}

export async function limitOtp(_ip, phone, config) {
  if (!phone) return
  const bucket = Math.floor(Date.now() / otpAttemptWindow)
  const expiresAt = new Date((bucket + 1) * otpAttemptWindow)
  const phoneCount = await incrementCounter(digest(bucket + ':phone:' + phone), expiresAt)
  if (phoneCount > config.otpSendMaxPerPhone15Min) {
    throw Object.assign(
      authError(429, 'Too many code requests. Try again later.', 'OTP_RATE_LIMITED'),
      { retryAfterMs: Math.max(1000, expiresAt.getTime() - Date.now()) },
    )
  }
}

async function incrementCounter(id, expiresAt) {
  const filter = { _id: id }
  const change = { $inc: { count: 1 }, $setOnInsert: { expiresAt } }
  try {
    const record = await CustomerOtpAttempt.findOneAndUpdate(filter, change, { new: true, upsert: true })
    return record.count
  } catch (error) {
    if (error.code !== 11000) throw error
    const record = await CustomerOtpAttempt.findOneAndUpdate(filter, change, { new: true })
    return record.count
  }
}

export async function newSession(customer, config, userAgent = '') {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + config.sessionDurationMs)
  await CustomerSession.create({
    _id: digest(token), customerId: customer._id, credentialVersion: customer.credentialVersion,
    createdAt: new Date(), userAgent: String(userAgent).slice(0, 300), expiresAt
  })
  await Customer.updateOne({ _id: customer._id }, { lastLoginAt: new Date() })
  return { token, expiresAt }
}

export async function checkSession(token) {
  if (!token) return null
  const session = await CustomerSession.findOne({ _id: digest(token), expiresAt: { $gt: new Date() } }).lean()
  if (!session) return null
  const customer = await Customer.findOne({
    _id: session.customerId, status: 'active', credentialVersion: session.credentialVersion
  })
  return customer ? { customer, expiresAt: session.expiresAt } : null
}

export async function revokeSession(token) {
  if (token) await CustomerSession.deleteOne({ _id: digest(token) })
}

export async function revokeAllSessions(customerId) {
  await Promise.all([
    CustomerSession.deleteMany({ customerId }),
    Customer.updateOne({ _id: customerId }, { $inc: { credentialVersion: 1 } })
  ])
}

export async function findIdentity(provider, subject) {
  return CustomerAuthIdentity.findOne({ provider, subject })
}

export async function createIdentity(provider, subject, customerId, email = '') {
  try {
    return await CustomerAuthIdentity.create({ provider, subject, customerId, email })
  } catch (error) {
    if (error.code !== 11000) throw error
    throw authError(409, 'That sign-in method is already in use.', 'IDENTITY_ALREADY_LINKED')
  }
}

// Signed, stateless, short-lived tickets used to carry proof of "just
// verified something" across the next request (OTP verify -> profile
// complete, or Google verify -> mobile OTP -> link/create). Signed with a
// per-process random secret rather than stored server-side state: tickets
// only need to survive a single short signup flow, never a restart, so no
// Mongo collection or new required env var is needed for this. Set
// CUSTOMER_LINK_TICKET_SECRET to a stable value only if running multiple
// backend instances behind a load balancer (not the case today).
const linkTicketSecret = process.env.CUSTOMER_LINK_TICKET_SECRET || randomBytes(32).toString('hex')

export function signTicket(payload, ttlMs = 10 * 60 * 1000) {
  const jti = randomBytes(16).toString('hex')
  const body = Buffer.from(JSON.stringify({ ...payload, jti, exp: Date.now() + ttlMs })).toString('base64url')
  const sig = createHmac('sha256', linkTicketSecret).update(body).digest('base64url')
  return body + '.' + sig
}

/**
 * Atomically records a single-use token/ticket ID with a TTL in MongoDB.
 * Returns true on first use and false if it was already consumed.
 */
export async function consumeOnceToken(namespace, token, ttlMs = 10 * 60 * 1000) {
  if (!token) return false
  try {
    await CustomerOtpAttempt.create({
      _id: digest(namespace + ':' + token),
      count: 1,
      expiresAt: new Date(Date.now() + ttlMs)
    })
    return true
  } catch (error) {
    if (error?.code === 11000) return false
    throw error
  }
}

export function verifyTicket(ticket) {
  const [body, sig] = String(ticket ?? '').split('.')
  if (!body || !sig) return null
  const expected = createHmac('sha256', linkTicketSecret).update(body).digest('base64url')
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString())
    return payload.exp > Date.now() ? payload : null
  } catch {
    return null
  }
}

export const initCustomerAuth = async () => {
  // `phone` used to be a plain required+unique index; now that Google-only
  // customers can have no phone it needs to be sparse instead. Mongo won't
  // upgrade an existing index's options in place, so drop the old one (a
  // no-op once this has run once) before createIndexes() rebuilds it sparse.
  await Customer.collection.dropIndex('phone_1').catch(() => {})
  return Promise.all([
    Customer.createIndexes(), CustomerAuthIdentity.createIndexes(), CustomerOtpChallenge.createIndexes(),
    CustomerSession.createIndexes(), CustomerOtpAttempt.createIndexes()
  ])
}
