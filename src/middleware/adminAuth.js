import { authError, checkSession, signInRequired } from '../services/adminAuth.js'

export const asyncRoute = work => async (req, res, next) => {
  try {
    await work(req, res, next)
  } catch (error) {
    next(error)
  }
}

export function sessionToken(req, config) {
  const cookieName = config.cookieName + '='
  const token = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName))?.slice(cookieName.length)
  return /^[A-Za-z0-9_-]{43}$/.test(token ?? '') ? token : null
}

export function adminGuards(config) {
  const requireSession = asyncRoute(async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    req.adminSession = await checkSession(sessionToken(req, config))
    if (!req.adminSession) throw signInRequired()
    next()
  })
  const requireReady = (req, _res, next) => {
    if (req.adminSession.user.mustChangePassword) {
      return next(authError(403, 'Change your temporary password to continue.', 'PASSWORD_CHANGE_REQUIRED'))
    }
    next()
  }
  const requireAdmin = (req, _res, next) => {
    if (!['owner', 'admin'].includes(req.adminSession.user.role)) {
      return next(authError(403, 'Admin access is required.', 'ADMIN_REQUIRED'))
    }
    next()
  }
  const requireOwner = (req, _res, next) => {
    if (req.adminSession.user.role !== 'owner') {
      return next(authError(403, 'Only the store owner can do this.', 'OWNER_REQUIRED'))
    }
    next()
  }
  const verifyWriteOrigin = (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || config.adminOrigins.has(req.get('Origin'))) return next()
    next(authError(403, 'This request must come from the admin portal.', 'ORIGIN_NOT_ALLOWED'))
  }
  return { requireSession, requireReady, requireAdmin, requireOwner, verifyWriteOrigin }
}
