import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import mongoose from 'mongoose'
import AdminUser from '../models/AdminUser.js'
import AdminSession from '../models/AdminSession.js'
import AdminLoginAttempt from '../models/AdminLoginAttempt.js'

const deriveKey = promisify(scrypt)
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const dummyHash = `${'0'.repeat(32)}:${'0'.repeat(128)}`
const loginWindow = 15 * 60 * 1000
export const sessionDuration = 8 * 60 * 60 * 1000
export const normalizeEmail = email => typeof email === 'string' ? email.trim().toLowerCase() : ''
export const validEmail = email => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
export const validPassword = password => typeof password === 'string' && password.length >= 15 && password.length <= 128
export const digest = value => createHash('sha256').update(value).digest('hex')
export const temporaryPassword = () => randomBytes(24).toString('base64url')

export function authError(status, message, code, fields) {
  return Object.assign(new Error(message), { status, code, fields })
}

export const signInRequired = () => authError(401, 'Sign in to continue.', 'SIGN_IN_REQUIRED')

export function userView(user) {
  const { name, email, role, active, mustChangePassword } = user
  return { id: String(user._id), name, email, role, active, mustChangePassword }
}

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt, 64, scryptOptions)
  return salt.toString('hex') + ':' + key.toString('hex')
}

export async function verifyPassword(password, hash = dummyHash) {
  if (typeof password !== 'string' || !password.length || password.length > 128) return false
  const [salt, saved] = hash.split(':')
  const key = await deriveKey(password, Buffer.from(salt, 'hex'), 64, scryptOptions)
  return timingSafeEqual(key, Buffer.from(saved, 'hex')) && hash !== dummyHash
}

export const initAdminAuth = () => Promise.all([
  AdminUser.createIndexes(), AdminSession.createIndexes(), AdminLoginAttempt.createIndexes()
])

export async function newSession(user) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + sessionDuration)
  await AdminSession.create({
    _id: digest(token), userId: user._id, credentialVersion: user.credentialVersion, expiresAt
  })
  return { token, expiresAt }
}

export async function checkSession(token) {
  if (!token) return null
  const session = await AdminSession.findOne({ _id: digest(token), expiresAt: { $gt: new Date() } }).lean()
  if (!session) return null
  const user = await AdminUser.findOne({
    _id: session.userId, active: true, credentialVersion: session.credentialVersion
  })
  return user ? { user, expiresAt: session.expiresAt } : null
}

export async function limitLogin(ip, email) {
  const bucket = Math.floor(Date.now() / loginWindow)
  const expiresAt = new Date((bucket + 1) * loginWindow)
  const ipCount = await incrementCounter(digest(bucket + ':ip:' + ip), expiresAt)
  const identifier = digest(JSON.stringify([bucket, ip, validEmail(email) ? email : 'invalid']))
  if (ipCount > 50 || await incrementCounter(identifier, expiresAt) > 10) {
    throw authError(429, 'Too many sign-in attempts. Try again later.', 'LOGIN_LIMIT')
  }
}

async function incrementCounter(id, expiresAt) {
  const filter = { _id: id }
  const change = { $inc: { count: 1 }, $setOnInsert: { expiresAt } }
  try {
    const record = await AdminLoginAttempt.findOneAndUpdate(filter, change, { new: true, upsert: true })
    return record.count
  } catch (error) {
    if (error.code !== 11000) throw error
    const record = await AdminLoginAttempt.findOneAndUpdate(filter, change, { new: true })
    return record.count
  }
}

function isStandaloneTransactionError(error) {
  return error?.code === 20 || /Transaction numbers are only allowed on a replica set/i.test(error?.message ?? '')
}

export async function transferOwnership({ ownerId, credentialVersion, currentPassword, targetId }) {
  if (typeof currentPassword !== 'string' || !currentPassword.length || currentPassword.length > 128) {
    throw authError(400, 'Check the highlighted fields.', undefined, {
      currentPassword: 'Enter your current password.'
    })
  }
  if (String(targetId) === String(ownerId)) {
    throw authError(400, 'You are already the store owner.', 'ALREADY_OWNER')
  }

  const currentOwner = await AdminUser.findOne({
    _id: ownerId, role: 'owner', active: true, credentialVersion
  }).select('+passwordHash')
  if (!currentOwner) throw signInRequired()
  if (!await verifyPassword(currentPassword, currentOwner.passwordHash)) {
    throw authError(400, 'Check the highlighted fields.', undefined, {
      currentPassword: 'Current password is incorrect.'
    })
  }

  const target = await AdminUser.findById(targetId)
  if (!target) throw authError(404, 'Admin user not found.', 'USER_NOT_FOUND')
  if (target.role !== 'admin') {
    throw authError(400, 'Only an active Admin can become the store owner.', 'ADMIN_ROLE_REQUIRED')
  }
  if (!target.active) {
    throw authError(409, 'Reactivate this admin account before transferring ownership.', 'USER_INACTIVE')
  }
  if (target.mustChangePassword) {
    throw authError(409, 'This admin must set their password before becoming the store owner.', 'PASSWORD_SETUP_PENDING')
  }

  async function swapRoles(session) {
    const options = session ? { new: true, session } : { new: true }
    const previousOwner = await AdminUser.findOneAndUpdate(
      { _id: ownerId, role: 'owner', active: true, credentialVersion },
      { $set: { role: 'admin' }, $inc: { credentialVersion: 1 } },
      options
    )
    if (!previousOwner) {
      throw authError(409, 'Ownership could not be transferred. Refresh and try again.', 'TRANSFER_CONFLICT')
    }

    let newOwner = null
    try {
      newOwner = await AdminUser.findOneAndUpdate(
        { _id: target._id, role: 'admin', active: true, mustChangePassword: false },
        { $set: { role: 'owner' }, $inc: { credentialVersion: 1 } },
        options
      )
    } catch (error) {
      if (!session) {
        await AdminUser.findOneAndUpdate(
          { _id: previousOwner._id, role: 'admin' },
          { $set: { role: 'owner', credentialVersion } }
        ).catch(() => {})
      }
      throw error
    }
    if (!newOwner) {
      if (!session) {
        await AdminUser.findOneAndUpdate(
          { _id: previousOwner._id, role: 'admin' },
          { $set: { role: 'owner', credentialVersion } }
        ).catch(() => {})
      }
      throw authError(409, 'This admin is no longer eligible to become the store owner.', 'TRANSFER_CONFLICT')
    }
    return { previousOwner, newOwner }
  }

  if (mongoose.connection.readyState === 1) {
    try {
      return await mongoose.connection.transaction(session => swapRoles(session))
    } catch (error) {
      if (!isStandaloneTransactionError(error)) throw error
    }
  }
  return swapRoles(null)
}
