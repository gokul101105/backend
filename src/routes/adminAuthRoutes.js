import { Router } from 'express'
import AdminSession from '../models/AdminSession.js'
import AdminUser from '../models/AdminUser.js'
import { asyncRoute, sessionToken } from '../middleware/adminAuth.js'
import {
  authError, digest, hashPassword, limitLogin, newSession, normalizeEmail,
  signInRequired, userView, validEmail, validPassword, verifyPassword
} from '../services/adminAuth.js'

const passwordMessage = 'Use a password between 15 and 128 characters.'
const sessionView = ({ user, expiresAt }) => ({
  user: userView(user), expiresAt, expiresInMs: Math.max(0, expiresAt.getTime() - Date.now())
})

export default function adminAuthRoutes(config, { requireSession }) {
  const router = Router()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  async function sendSession(res, user) {
    const session = await newSession(user)
    res.cookie(config.cookieName, session.token, { ...config.cookieOptions, expires: session.expiresAt })
    res.json(sessionView({ user, expiresAt: session.expiresAt }))
  }

  router.post('/login', asyncRoute(async (req, res) => {
    const email = normalizeEmail(req.body?.email)
    const password = req.body?.password
    await limitLogin(req.ip, email)
    const user = validEmail(email) ? await AdminUser.findOne({ email }).select('+passwordHash') : null
    const matches = await verifyPassword(password, user?.passwordHash)
    if (!user?.active || !matches) throw authError(401, 'Email or password is incorrect.', 'INVALID_CREDENTIALS')

    const previous = sessionToken(req, config)
    if (previous) await AdminSession.deleteOne({ _id: digest(previous) })
    await sendSession(res, user)
  }))

  router.get('/me', requireSession, (req, res) => res.json(sessionView(req.adminSession)))

  router.post('/logout', asyncRoute(async (req, res) => {
    const token = sessionToken(req, config)
    if (token) await AdminSession.deleteOne({ _id: digest(token) })
    res.clearCookie(config.cookieName, config.cookieOptions).status(204).end()
  }))

  router.post('/password', requireSession, asyncRoute(async (req, res) => {
    const { currentPassword, password } = req.body ?? {}
    const identity = {
      _id: req.adminSession.user._id, active: true, credentialVersion: req.adminSession.user.credentialVersion
    }
    const fields = {}
    if (!validPassword(password)) fields.password = passwordMessage
    else if (password === currentPassword) fields.password = 'Choose a different password.'
    if (typeof currentPassword !== 'string' || !currentPassword.length || currentPassword.length > 128) {
      fields.currentPassword = 'Enter your current password.'
    }
    if (Object.keys(fields).length) throw authError(400, 'Check the highlighted fields.', undefined, fields)

    const user = await AdminUser.findOne(identity).select('+passwordHash')
    if (!user) throw signInRequired()
    if (!await verifyPassword(currentPassword, user.passwordHash)) {
      throw authError(400, 'Check the highlighted fields.', undefined, { currentPassword: 'Current password is incorrect.' })
    }
    const updated = await AdminUser.findOneAndUpdate(identity, {
      $set: { passwordHash: await hashPassword(password), mustChangePassword: false },
      $inc: { credentialVersion: 1 }
    }, { new: true })
    if (!updated) throw signInRequired()
    await sendSession(res, updated)
  }))

  return router
}
