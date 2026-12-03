import { Router } from 'express'
import mongoose from 'mongoose'
import AdminUser from '../models/AdminUser.js'
import { asyncRoute } from '../middleware/adminAuth.js'
import { authError, hashPassword, normalizeEmail, temporaryPassword, userView, validEmail } from '../services/adminAuth.js'

const missingUser = () => authError(404, 'Staff account not found.', 'STAFF_NOT_FOUND')
const staffIdentity = id => ({ _id: id, role: 'staff' })

export default function adminUserRoutes({ requireSession, requireReady, requireOwner }) {
  const router = Router()
  router.use(requireSession, requireReady, requireOwner)
  router.param('id', (_req, _res, next, id) => next(mongoose.isObjectIdOrHexString(id) ? undefined : missingUser()))

  router.get('/', asyncRoute(async (_req, res) => {
    const users = await AdminUser.find().sort({ role: 1, name: 1, email: 1 })
    res.json(users.map(userView))
  }))

  router.post('/', asyncRoute(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
    const email = normalizeEmail(req.body?.email)
    const fields = {}
    if (!name || name.length > 80) fields.name = 'Enter a name up to 80 characters.'
    if (!validEmail(email)) fields.email = 'Enter a valid email address.'
    if (Object.keys(fields).length) throw authError(400, 'Check the highlighted fields.', undefined, fields)

    const password = temporaryPassword()
    try {
      const user = await AdminUser.create({
        name, email, role: 'staff', mustChangePassword: true, passwordHash: await hashPassword(password)
      })
      res.status(201).json({ user: userView(user), temporaryPassword: password })
    } catch (error) {
      if (error.code !== 11000) throw error
      throw authError(409, 'An admin account already uses that email.', 'DUPLICATE_EMAIL', { email: 'This email is already in use.' })
    }
  }))

  router.patch('/:id', asyncRoute(async (req, res) => {
    const { active } = req.body ?? {}
    if (typeof active !== 'boolean') throw authError(400, 'Choose Active or Inactive.')
    const identity = staffIdentity(req.params.id)
    const change = active ? { $set: { active } } : { $set: { active }, $inc: { credentialVersion: 1 } }
    const updated = await AdminUser.findOneAndUpdate({ ...identity, active: !active }, change, { new: true })
    const user = updated ?? await AdminUser.findOne(identity)
    if (!user) throw missingUser()
    res.json(userView(user))
  }))

  router.post('/:id/reset-password', asyncRoute(async (req, res) => {
    const password = temporaryPassword()
    const user = await AdminUser.findOneAndUpdate(staffIdentity(req.params.id), {
      $set: { passwordHash: await hashPassword(password), mustChangePassword: true },
      $inc: { credentialVersion: 1 }
    }, { new: true })
    if (!user) throw missingUser()
    res.json({ user: userView(user), temporaryPassword: password })
  }))

  return router
}
