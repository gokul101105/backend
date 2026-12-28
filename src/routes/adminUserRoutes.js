import { Router } from 'express'
import mongoose from 'mongoose'
import AdminSession from '../models/AdminSession.js'
import AdminUser from '../models/AdminUser.js'
import { asyncRoute, sessionToken } from '../middleware/adminAuth.js'
import {
  authError, digest, hashPassword, newSession, normalizeEmail, temporaryPassword,
  transferOwnership, userView, validEmail
} from '../services/adminAuth.js'

const allowedRoles = new Set(['admin', 'staff'])
const roleRank = { owner: 0, admin: 1, staff: 2 }
const collator = new Intl.Collator('en', { sensitivity: 'base' })
const missingUser = () => authError(404, 'Admin user not found.', 'USER_NOT_FOUND')
const ownerProtected = (message = 'The store owner account cannot be modified here.') =>
  authError(403, message, 'OWNER_PROTECTED')

export default function adminUserRoutes(config, { requireSession, requireReady, requireAdmin, requireOwner }) {
  const router = Router()
  router.use(requireSession, requireReady, requireAdmin)
  router.param('id', (_req, _res, next, id) => next(mongoose.isObjectIdOrHexString(id) ? undefined : missingUser()))

  router.get('/', asyncRoute(async (_req, res) => {
    const users = await AdminUser.find()
    users.sort((a, b) =>
      (roleRank[a.role] ?? 9) - (roleRank[b.role] ?? 9)
      || collator.compare(a.name ?? '', b.name ?? '')
      || collator.compare(a.email ?? '', b.email ?? '')
    )
    res.json(users.map(userView))
  }))

  router.post('/', asyncRoute(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
    const email = normalizeEmail(req.body?.email)
    const role = req.body?.role === undefined ? 'staff' : req.body.role
    const fields = {}
    if (!name || name.length > 80) fields.name = 'Enter a name up to 80 characters.'
    if (!validEmail(email)) fields.email = 'Enter a valid email address.'
    if (typeof role !== 'string' || !allowedRoles.has(role)) fields.role = 'Choose Admin or Staff.'
    if (Object.keys(fields).length) throw authError(400, 'Check the highlighted fields.', undefined, fields)

    const password = temporaryPassword()
    try {
      const user = await AdminUser.create({
        name, email, role, mustChangePassword: true, passwordHash: await hashPassword(password)
      })
      res.status(201).json({ user: userView(user), temporaryPassword: password })
    } catch (error) {
      if (error.code !== 11000) throw error
      throw authError(409, 'An admin account already uses that email.', 'DUPLICATE_EMAIL', { email: 'This email is already in use.' })
    }
  }))

  router.patch('/:id', asyncRoute(async (req, res) => {
    const { active, role } = req.body ?? {}
    const fields = {}
    if (active !== undefined && typeof active !== 'boolean') fields.active = 'Choose Active or Inactive.'
    if (role !== undefined && (typeof role !== 'string' || !allowedRoles.has(role))) fields.role = 'Choose Admin or Staff.'
    if (Object.keys(fields).length) throw authError(400, 'Check the highlighted fields.', undefined, fields)
    if (active === undefined && role === undefined) {
      throw authError(400, 'Specify an access status or role update.')
    }

    const existing = await AdminUser.findById(req.params.id)
    if (!existing) throw missingUser()
    if (existing.role === 'owner') throw ownerProtected()
    if (String(existing._id) === String(req.adminSession.user._id)) {
      throw authError(400, 'You cannot modify your own account here.', 'SELF_MODIFICATION_NOT_ALLOWED')
    }

    const nextActive = active ?? existing.active
    const nextRole = role ?? existing.role
    if (nextActive === existing.active && nextRole === existing.role) {
      return res.json(userView(existing))
    }

    const set = {}
    if (active !== undefined) set.active = nextActive
    if (role !== undefined) set.role = nextRole
    const revokeSessions = (existing.active && !nextActive) || (existing.role === 'admin' && nextRole === 'staff')
    const change = revokeSessions ? { $set: set, $inc: { credentialVersion: 1 } } : { $set: set }

    const updated = await AdminUser.findOneAndUpdate(
      { _id: existing._id, role: existing.role, active: existing.active },
      change,
      { new: true }
    )
    if (!updated) {
      const current = await AdminUser.findById(req.params.id)
      if (!current) throw missingUser()
      if (current.role === 'owner') throw ownerProtected()
      if (current.active === nextActive && current.role === nextRole) return res.json(userView(current))
      throw authError(409, 'This user was updated by another session. Refresh and try again.', 'CONCURRENT_UPDATE')
    }
    res.json(userView(updated))
  }))

  router.post('/:id/reset-password', asyncRoute(async (req, res) => {
    const existing = await AdminUser.findById(req.params.id)
    if (!existing) throw missingUser()
    if (existing.role === 'owner') {
      throw ownerProtected('Use owner recovery to reset the store owner password.')
    }
    if (String(existing._id) === String(req.adminSession.user._id)) {
      throw authError(400, 'Use Change password to update your own password.', 'SELF_MODIFICATION_NOT_ALLOWED')
    }

    const password = temporaryPassword()
    const user = await AdminUser.findOneAndUpdate(
      { _id: existing._id, role: { $in: ['admin', 'staff'] } },
      { $set: { passwordHash: await hashPassword(password), mustChangePassword: true }, $inc: { credentialVersion: 1 } },
      { new: true }
    )
    if (!user) throw missingUser()
    res.json({ user: userView(user), temporaryPassword: password })
  }))

  router.post('/:id/transfer-owner', requireOwner, asyncRoute(async (req, res) => {
    const { previousOwner, newOwner } = await transferOwnership({
      ownerId: req.adminSession.user._id,
      credentialVersion: req.adminSession.user.credentialVersion,
      currentPassword: req.body?.currentPassword,
      targetId: req.params.id
    })
    const previous = sessionToken(req, config)
    if (previous) await AdminSession.deleteOne({ _id: digest(previous) })
    const session = await newSession(previousOwner)
    res.cookie(config.cookieName, session.token, { ...config.cookieOptions, expires: session.expiresAt })
    res.json({ previousOwner: userView(previousOwner), newOwner: userView(newOwner) })
  }))

  router.delete('/:id', asyncRoute(async (req, res) => {
    const existing = await AdminUser.findById(req.params.id)
    if (!existing) throw missingUser()
    if (existing.role === 'owner') {
      throw ownerProtected('The store owner account cannot be deleted.')
    }
    if (String(existing._id) === String(req.adminSession.user._id)) {
      throw authError(400, 'You cannot delete your own account.', 'SELF_MODIFICATION_NOT_ALLOWED')
    }

    const deleted = await AdminUser.findOneAndDelete({ _id: existing._id, role: { $in: ['admin', 'staff'] } })
    if (!deleted) {
      const current = await AdminUser.findById(req.params.id)
      if (current?.role === 'owner') throw ownerProtected('The store owner account cannot be deleted.')
      throw missingUser()
    }
    await AdminSession.deleteMany({ userId: existing._id })
    res.status(204).end()
  }))

  return router
}
