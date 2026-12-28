import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import mongoose from 'mongoose'
import { adminAuthConfig } from '../src/config/adminAuth.js'
import { adminGuards } from '../src/middleware/adminAuth.js'
import { errorHandler } from '../src/middleware/errorHandler.js'
import AdminSession from '../src/models/AdminSession.js'
import AdminUser from '../src/models/AdminUser.js'
import adminUserRoutes from '../src/routes/adminUserRoutes.js'
import { digest, hashPassword, newSession } from '../src/services/adminAuth.js'

const origin = 'http://localhost:5174'

async function withUserServer(fn) {
  const users = []
  const sessions = []
  let failPromotion = false

  const originals = {
    find: AdminUser.find,
    findById: AdminUser.findById,
    findOne: AdminUser.findOne,
    create: AdminUser.create,
    findOneAndUpdate: AdminUser.findOneAndUpdate,
    findOneAndDelete: AdminUser.findOneAndDelete,
    sessionCreate: AdminSession.create,
    sessionFindOne: AdminSession.findOne,
    sessionDeleteOne: AdminSession.deleteOne,
    sessionDeleteMany: AdminSession.deleteMany
  }

  function clone(doc) {
    return doc ? { ...doc } : null
  }

  function matches(user, filter) {
    for (const [key, expected] of Object.entries(filter)) {
      const actual = key === '_id' ? String(user._id) : user[key]
      if (expected && typeof expected === 'object' && '$in' in expected) {
        if (!expected.$in.includes(actual)) return false
      } else if (actual !== (key === '_id' ? String(expected) : expected)) {
        return false
      }
    }
    return true
  }

  function wrapUserQuery(result) {
    const promise = Promise.resolve(result)
    promise.select = () => Promise.resolve(result)
    return promise
  }

  AdminUser.find = async () => users.map(clone)
  AdminUser.findById = id => wrapUserQuery(clone(users.find(user => String(user._id) === String(id))))
  AdminUser.findOne = filter => wrapUserQuery(clone(users.find(user => matches(user, filter))))
  AdminUser.create = async doc => {
    if (users.some(user => user.email === doc.email)) {
      throw Object.assign(new Error('E11000'), { code: 11000 })
    }
    const created = {
      _id: new mongoose.Types.ObjectId(),
      active: true,
      mustChangePassword: false,
      credentialVersion: 0,
      ...doc
    }
    users.push(created)
    return clone(created)
  }
  AdminUser.findOneAndUpdate = async (filter, update) => {
    if (failPromotion && String(filter._id) === String(failPromotion) && update?.$set?.role === 'owner') {
      throw Object.assign(new Error('Simulated promotion failure'), { name: 'MongoServerError', status: 500 })
    }
    const found = users.find(user => matches(user, filter))
    if (!found) return null
    if (update.$set) Object.assign(found, update.$set)
    if (update.$inc) {
      for (const [field, delta] of Object.entries(update.$inc)) {
        found[field] = (found[field] ?? 0) + delta
      }
    }
    return clone(found)
  }
  AdminUser.findOneAndDelete = async filter => {
    const index = users.findIndex(user => matches(user, filter))
    if (index < 0) return null
    const [removed] = users.splice(index, 1)
    return clone(removed)
  }

  AdminSession.create = async doc => {
    const created = { ...doc }
    sessions.push(created)
    return created
  }
  AdminSession.findOne = filter => ({
    lean: async () => sessions.find(session =>
      session._id === filter._id && (!filter.expiresAt?.$gt || session.expiresAt > filter.expiresAt.$gt)
    ) ?? null
  })
  AdminSession.deleteOne = async ({ _id }) => {
    const index = sessions.findIndex(session => session._id === _id)
    if (index >= 0) sessions.splice(index, 1)
  }
  AdminSession.deleteMany = async ({ userId }) => {
    for (let index = sessions.length - 1; index >= 0; index--) {
      if (String(sessions[index].userId) === String(userId)) sessions.splice(index, 1)
    }
  }

  const prevOrigins = process.env.ADMIN_ORIGINS
  const prevEnv = process.env.NODE_ENV
  process.env.ADMIN_ORIGINS = origin
  process.env.NODE_ENV = 'test'

  const config = adminAuthConfig()
  const guards = adminGuards(config)
  const app = express()
  app.use(express.json())
  app.use('/api', guards.verifyWriteOrigin)
  app.use('/api/admin/users', adminUserRoutes(config, guards))
  app.post('/api/test-import', guards.requireSession, guards.requireReady, guards.requireAdmin, (_req, res) => {
    res.json({ ok: true })
  })
  app.use(errorHandler)

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port

  async function request(path, { method = 'GET', body, cookie } = {}) {
    const headers = { Origin: origin }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    const response = await fetch(base + '/api' + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body)
    })
    const json = await response.json().catch(() => null)
    const setCookie = response.headers.get('Set-Cookie')
    return { status: response.status, json, cookie: setCookie?.split(';')[0] }
  }

  async function seedUser({ name, email, role, password = 'a very long test password', active = true, mustChangePassword = false }) {
    const user = await AdminUser.create({
      name, email, role, active, mustChangePassword, passwordHash: await hashPassword(password)
    })
    const session = await newSession(user)
    return { user, password, cookie: config.cookieName + '=' + session.token }
  }

  try {
    await fn({ request, seedUser, users, sessions, setFailPromotion: value => { failPromotion = value }, digest, config })
  } finally {
    await new Promise(resolve => server.close(resolve))
    Object.assign(AdminUser, {
      find: originals.find,
      findById: originals.findById,
      findOne: originals.findOne,
      create: originals.create,
      findOneAndUpdate: originals.findOneAndUpdate,
      findOneAndDelete: originals.findOneAndDelete
    })
    Object.assign(AdminSession, {
      create: originals.sessionCreate,
      findOne: originals.sessionFindOne,
      deleteOne: originals.sessionDeleteOne,
      deleteMany: originals.sessionDeleteMany
    })
    if (prevOrigins === undefined) delete process.env.ADMIN_ORIGINS
    else process.env.ADMIN_ORIGINS = prevOrigins
    if (prevEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prevEnv
  }
}

test('adminUserRoutes supports admin role management, full admin access, and protections', async () => {
  await withUserServer(async ({ request, seedUser, users }) => {
    const owner = await seedUser({ name: 'Store Owner', email: 'owner@example.test', role: 'owner', password: 'owner password 12345' })
    const admin = await seedUser({ name: 'Primary Admin', email: 'admin@example.test', role: 'admin', password: 'admin password 12345' })
    const staff = await seedUser({ name: 'Team Staff', email: 'staff@example.test', role: 'staff', password: 'staff password 12345' })

    // Staff cannot access user management or admin-gated routes
    assert.equal((await request('/admin/users', { cookie: staff.cookie })).status, 403)
    assert.equal((await request('/test-import', { method: 'POST', cookie: staff.cookie, body: {} })).status, 403)

    // Admin has full access to Users and admin-gated import
    assert.equal((await request('/test-import', { method: 'POST', cookie: admin.cookie, body: {} })).status, 200)
    const listed = await request('/admin/users', { cookie: admin.cookie })
    assert.equal(listed.status, 200)
    assert.deepEqual(listed.json.map(user => user.role), ['owner', 'admin', 'staff'])

    // Creating owner is rejected; admin and staff are allowed; omitted defaults to staff
    const badOwner = await request('/admin/users', {
      method: 'POST', cookie: admin.cookie, body: { name: 'Bad', email: 'bad@example.test', role: 'owner' }
    })
    assert.equal(badOwner.status, 400)
    assert.equal(badOwner.json.fields.role, 'Choose Admin or Staff.')

    const createdAdmin = await request('/admin/users', {
      method: 'POST', cookie: admin.cookie, body: { name: 'Second Admin', email: 'admin2@example.test', role: 'admin' }
    })
    assert.equal(createdAdmin.status, 201)
    assert.equal(createdAdmin.json.user.role, 'admin')
    assert.equal(createdAdmin.json.user.mustChangePassword, true)
    assert.ok(createdAdmin.json.temporaryPassword.length >= 15)

    // Owner and self cannot be modified or reset via Users routes
    assert.equal((await request('/admin/users/' + owner.user._id, {
      method: 'PATCH', cookie: admin.cookie, body: { active: false }
    })).status, 403)
    assert.equal((await request('/admin/users/' + owner.user._id + '/reset-password', {
      method: 'POST', cookie: admin.cookie
    })).status, 403)
    assert.equal((await request('/admin/users/' + admin.user._id, {
      method: 'PATCH', cookie: admin.cookie, body: { role: 'staff' }
    })).status, 400)
    assert.equal((await request('/admin/users/' + admin.user._id + '/reset-password', {
      method: 'POST', cookie: admin.cookie
    })).status, 400)

    // Promote staff -> admin preserves credentialVersion; demoting admin -> staff increments credentialVersion
    const beforePromote = users.find(u => String(u._id) === String(staff.user._id)).credentialVersion
    const promoted = await request('/admin/users/' + staff.user._id, {
      method: 'PATCH', cookie: admin.cookie, body: { role: 'admin' }
    })
    assert.equal(promoted.status, 200)
    assert.equal(promoted.json.role, 'admin')
    assert.equal(users.find(u => String(u._id) === String(staff.user._id)).credentialVersion, beforePromote)
    assert.equal((await request('/admin/users', { cookie: staff.cookie })).status, 200)

    const demoted = await request('/admin/users/' + staff.user._id, {
      method: 'PATCH', cookie: admin.cookie, body: { role: 'staff' }
    })
    assert.equal(demoted.status, 200)
    assert.equal(demoted.json.role, 'staff')
    assert.equal(users.find(u => String(u._id) === String(staff.user._id)).credentialVersion, beforePromote + 1)
    assert.equal((await request('/admin/users', { cookie: staff.cookie })).status, 401)

    // Admin can reset another admin's password and delete non-owner accounts (not self or owner)
    const reset = await request('/admin/users/' + createdAdmin.json.user.id + '/reset-password', {
      method: 'POST', cookie: admin.cookie
    })
    assert.equal(reset.status, 200)
    assert.notEqual(reset.json.temporaryPassword, createdAdmin.json.temporaryPassword)

    assert.equal((await request('/admin/users/' + owner.user._id, { method: 'DELETE', cookie: admin.cookie })).status, 403)
    assert.equal((await request('/admin/users/' + admin.user._id, { method: 'DELETE', cookie: admin.cookie })).status, 400)
    const currentStaffCookie = 'dripp_admin_session=' + (await newSession(users.find(u => String(u._id) === String(staff.user._id)))).token
    assert.equal((await request('/admin/users/' + staff.user._id, { method: 'DELETE', cookie: currentStaffCookie })).status, 403)

    const deletedAdmin = await request('/admin/users/' + createdAdmin.json.user.id, {
      method: 'DELETE', cookie: admin.cookie
    })
    assert.equal(deletedAdmin.status, 204)
    assert.equal((await request('/admin/users/' + createdAdmin.json.user.id, {
      method: 'DELETE', cookie: admin.cookie
    })).status, 404)

    const deletedStaff = await request('/admin/users/' + staff.user._id, {
      method: 'DELETE', cookie: owner.cookie
    })
    assert.equal(deletedStaff.status, 204)
    assert.equal((await request('/admin/users', { cookie: currentStaffCookie })).status, 401)
  })
})

test('ownership transfer validates eligibility, password, session rotation, and rollback', async () => {
  await withUserServer(async ({ request, seedUser, users, setFailPromotion }) => {
    const owner = await seedUser({ name: 'Store Owner', email: 'owner@example.test', role: 'owner', password: 'owner password 12345' })
    const admin = await seedUser({ name: 'Active Admin', email: 'admin@example.test', role: 'admin', password: 'admin password 12345' })
    const pendingAdmin = await seedUser({ name: 'Pending Admin', email: 'pending@example.test', role: 'admin', mustChangePassword: true })
    const inactiveAdmin = await seedUser({ name: 'Inactive Admin', email: 'inactive@example.test', role: 'admin', active: false })
    const staff = await seedUser({ name: 'Staff Member', email: 'staff@example.test', role: 'staff' })

    // Only owner can call transfer-owner
    assert.equal((await request('/admin/users/' + pendingAdmin.user._id + '/transfer-owner', {
      method: 'POST', cookie: admin.cookie, body: { currentPassword: admin.password }
    })).status, 403)

    // Self, missing password, wrong password, and ineligible targets are rejected
    assert.equal((await request('/admin/users/' + owner.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: owner.password }
    })).status, 400)

    const emptyPwd = await request('/admin/users/' + admin.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: '' }
    })
    assert.equal(emptyPwd.status, 400)
    assert.equal(emptyPwd.json.fields.currentPassword, 'Enter your current password.')

    const wrongPwd = await request('/admin/users/' + admin.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: 'wrong password 12345' }
    })
    assert.equal(wrongPwd.status, 400)
    assert.equal(wrongPwd.json.fields.currentPassword, 'Current password is incorrect.')

    assert.equal((await request('/admin/users/' + staff.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: owner.password }
    })).status, 400)
    assert.equal((await request('/admin/users/' + inactiveAdmin.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: owner.password }
    })).status, 409)
    assert.equal((await request('/admin/users/' + pendingAdmin.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: owner.password }
    })).status, 409)

    // Simulated promotion failure restores previous owner role safely
    setFailPromotion(admin.user._id)
    const failedTransfer = await request('/admin/users/' + admin.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: owner.password }
    })
    assert.equal(failedTransfer.status, 500)
    assert.equal(users.find(u => String(u._id) === String(owner.user._id)).role, 'owner')
    assert.equal(users.find(u => String(u._id) === String(admin.user._id)).role, 'admin')
    setFailPromotion(null)

    // Successful ownership transfer rotates previous owner's cookie to admin and revokes prior sessions
    const transferred = await request('/admin/users/' + admin.user._id + '/transfer-owner', {
      method: 'POST', cookie: owner.cookie, body: { currentPassword: owner.password }
    })
    assert.equal(transferred.status, 200)
    assert.equal(transferred.json.previousOwner.role, 'admin')
    assert.equal(transferred.json.newOwner.role, 'owner')
    assert.ok(transferred.cookie)

    // Old owner cookie and old admin cookie are both invalid; refreshed cookie works as admin (not owner)
    assert.equal((await request('/admin/users', { cookie: owner.cookie })).status, 401)
    assert.equal((await request('/admin/users', { cookie: admin.cookie })).status, 401)
    assert.equal((await request('/admin/users', { cookie: transferred.cookie })).status, 200)
    assert.equal((await request('/admin/users/' + admin.user._id + '/transfer-owner', {
      method: 'POST', cookie: transferred.cookie, body: { currentPassword: owner.password }
    })).status, 403)
  })
})
