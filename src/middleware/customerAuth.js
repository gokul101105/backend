import { authError, checkSession, limitOtp, normalizePhone, signInRequired } from '../services/customerAuth.js'

export const asyncRoute = work => async (req, res, next) => {
  try {
    await work(req, res, next)
  } catch (error) {
    next(error)
  }
}

export function customerSessionToken(req, config) {
  const cookieName = config.cookieName + '='
  const token = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName))?.slice(cookieName.length)
  return /^[A-Za-z0-9_-]{43}$/.test(token ?? '') ? token : null
}

export function customerGuards(config) {
  const requireCustomerSession = asyncRoute(async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    req.customerSession = await checkSession(customerSessionToken(req, config))
    if (!req.customerSession) throw signInRequired()
    req.customer = req.customerSession.customer
    next()
  })
  const optionalCustomerSession = asyncRoute(async (req, _res, next) => {
    req.customerSession = await checkSession(customerSessionToken(req, config))
    req.customer = req.customerSession?.customer ?? null
    next()
  })
  const rateLimitOtp = asyncRoute(async (req, _res, next) => {
    const phone = normalizePhone(req.body?.phone) || normalizePhone(req.body?.newPhone) || ''
    if (phone) await limitOtp(null, phone, config)
    next()
  })
  return { requireCustomerSession, optionalCustomerSession, rateLimitOtp }
}

export { authError }
