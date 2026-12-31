import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import mongoose from 'mongoose'
import { adminAuthConfig } from '../src/config/adminAuth.js'
import AdminUser from '../src/models/AdminUser.js'
import AdminSession from '../src/models/AdminSession.js'
import { digest, hashPassword, initAdminAuth, verifyPassword } from '../src/services/adminAuth.js'

const origin = process.env.ADMIN_ORIGINS
const storefront = process.env.CORS_ORIGIN
const testUri = process.env.TEST_MONGODB_URI
let Node_env =   process.env.NODE_ENV

test('password hashing uses a fresh salt and verifies only the correct password', async () => {
  const password = 'a sufficiently long password'
  const first = await hashPassword(password)
  assert.notEqual(first, await hashPassword(password))
  assert.equal(await verifyPassword(password, first), true)
  assert.equal(await verifyPassword('incorrect password', first), false)
  assert.equal(await verifyPassword(password), false)
})

test('production admin cookies require secure, exact origins', () => {
  assert.throws(() => adminAuthConfig({ NODE_ENV: 'production', ADMIN_ORIGINS: 'http://admin.example.test' }))
  assert.throws(() => adminAuthConfig({ NODE_ENV: 'production', ADMIN_ORIGINS: '*' }))
  const config = adminAuthConfig({ NODE_ENV: 'production', ADMIN_ORIGINS: 'https://admin.example.test' })
  assert.equal(config.cookieName, '__Host-dripp_admin_session')
  assert.deepEqual(config.cookieOptions, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
})

test('admin accounts, sessions and public content against MongoDB', { skip: !testUri && 'Set TEST_MONGODB_URI for integration tests.' }, async t => {
  let server
  const dbName = 'dripp_auth_test_' + randomUUID().replaceAll('-', '')
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    try {
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase()
    } finally {
      await mongoose.disconnect()
    }
  })
  process.env.ADMIN_ORIGINS = origin
  process.env.CORS_ORIGIN = storefront
  process.env.NODE_ENV = Node_env
  await mongoose.connect(testUri, { dbName, serverSelectionTimeoutMS: 5000 })
  await initAdminAuth()
  const { default: app } = await import('../src/app.js')
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port

  async function request(path, options = {}) {
    const { method = 'GET', body, cookie, requestOrigin = origin } = options
    const headers = { Origin: requestOrigin }
    if (body) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    const response = await fetch(base + '/api' + path, { method, headers, body: body && JSON.stringify(body) })
    const json = await response.json().catch(() => null)
    const setCookie = response.headers.get('Set-Cookie')
    return { status: response.status, json, headers: response.headers, cookie: setCookie?.split(';')[0], setCookie }
  }

  const signIn = (email, password) => request('/admin/auth/login', { method: 'POST', body: { email, password } })
  const me = cookie => request('/admin/auth/me', { cookie })
  const changePassword = (cookie, currentPassword, password) =>
    request('/admin/auth/password', { method: 'POST', cookie, body: { currentPassword, password } })
  const ownerPassword = 'a test owner password'
  const owner = await AdminUser.create({
    email: 'owner@example.test', name: 'Owner', role: 'owner', passwordHash: await hashPassword(ownerPassword)
  })

  await t.test('anonymous access and foreign origins cannot modify public content', async () => {
    assert.equal((await me()).status, 401)
    for (const path of ['/topbar', '/menu', '/hero-banners']) {
      assert.equal((await request(path)).status, 401)
      const publicRead = await request(path + '?active=true', { requestOrigin: storefront })
      assert.equal(publicRead.status, 200)
      assert.equal(publicRead.headers.get('access-control-allow-credentials'), null)
      assert.equal((await request(path, { method: 'POST', body: {} })).status, 401)
      assert.equal((await request(path, { method: 'POST', requestOrigin: storefront })).status, 403)
    }
    assert.equal((await request('/uploads', { method: 'POST' })).status, 401)
  })

  const ownerLogin = await signIn(' OWNER@example.test ', ownerPassword)
  const ownerCookie = ownerLogin.cookie
  assert.equal(ownerLogin.status, 200)
  assert.match(ownerLogin.setCookie, /HttpOnly; SameSite=Lax/)
  assert.equal(ownerLogin.headers.get('access-control-allow-origin'), origin)
  assert.equal(ownerLogin.headers.get('access-control-allow-credentials'), 'true')
  assert.equal(ownerLogin.headers.get('cache-control'), 'no-store')
  assert.equal((await me(ownerCookie)).json.user.role, 'owner')
  const storedSession = await AdminSession.findById(digest(ownerCookie.split('=')[1]))
  assert.ok(storedSession.expiresAt > new Date())
  assert.equal(await AdminSession.findById(ownerCookie.split('=')[1]), null)

  await t.test('owner can edit content and active-only reads stay filtered', async () => {
    for (const active of [true, false]) {
      const result = await request('/topbar', {
        method: 'POST', cookie: ownerCookie, body: { text: 'Test message', order: 0, active }
      })
      assert.equal(result.status, 201)
    }
    assert.equal((await request('/topbar', { cookie: ownerCookie })).json.length, 2)
    assert.equal((await request('/topbar?active=true', { requestOrigin: storefront })).json.length, 1)
    assert.equal((await request('/topbar', { method: 'POST', cookie: ownerCookie, requestOrigin: storefront })).status, 403)
    assert.equal((await request('/uploads', { method: 'POST', cookie: ownerCookie })).status, 400)
  })

  await t.test('hero banner mobile photos can be added, replaced and cleared', async () => {
    const mobilePhoto = '/uploads/mobile-hero'
    const created = await request('/hero-banners', {
      method: 'POST', cookie: ownerCookie, body: { link: '/shop', imageUrl: '/uploads/main-hero' }
    })
    assert.equal(created.status, 201)
    assert.equal(created.json.imageUrlMobile, '')
    const id = created.json._id
    const bannerPath = '/hero-banners/' + id

    for (const [input, expected] of [['  ' + mobilePhoto + '  ', mobilePhoto], ['/uploads/replacement', '/uploads/replacement'], ['', '']]) {
      const saved = await request(bannerPath, {
        method: 'PUT', cookie: ownerCookie, body: { imageUrlMobile: input }
      })
      assert.equal(saved.status, 200)
      assert.equal(saved.json.imageUrlMobile, expected)
      const publicRead = await request('/hero-banners?active=true', { requestOrigin: storefront })
      const banner = publicRead.json.find(item => item._id === id)
      assert.equal(banner.imageUrlMobile, expected)
      assert.equal(banner.imageUrl, '/uploads/main-hero')
      assert.equal(banner.link, '/shop')
    }
  })

  async function createUser(name, email, role = 'staff') {
    const result = await request('/admin/users', { method: 'POST', cookie: ownerCookie, body: { name, email, role } })
    assert.equal(result.status, 201)
    assert.equal(result.json.user.role, role)
    return result.json
  }

  const rejectedOwner = await request('/admin/users', {
    method: 'POST', cookie: ownerCookie, body: { name: 'Second Owner', email: 'second-owner@example.test', role: 'owner' }
  })
  assert.equal(rejectedOwner.status, 400)
  assert.ok(rejectedOwner.json.fields?.role)

  const staff = await createUser('Staff A', 'staff@example.test', 'staff')
  const admin = await createUser('Admin A', 'admin@example.test', 'admin')
  const staffId = staff.user.id
  const staffPath = '/admin/users/' + staffId
  const adminPath = '/admin/users/' + admin.user.id
  const nextPassword = 'new secure staff password'

  await t.test('role permissions, forced password change, and session invalidation', async () => {
    const members = await request('/admin/users', { cookie: ownerCookie })
    assert.equal(members.json.length, 3)
    assert.deepEqual(members.json.map(user => user.role), ['owner', 'admin', 'staff'])
    assert.equal(JSON.stringify(members.json).includes(staff.temporaryPassword), false)
    assert.ok(members.json.every(user => !('passwordHash' in user) && !('credentialVersion' in user)))
    const duplicate = await request('/admin/users', {
      method: 'POST', cookie: ownerCookie, body: { name: 'Duplicate', email: ' STAFF@example.test ', role: 'staff' }
    })
    assert.equal(duplicate.status, 409)
    assert.equal((await request('/admin/users/' + owner.id, {
      method: 'PATCH', cookie: ownerCookie, body: { active: false }
    })).status, 403)

    const temporary = await signIn(staff.user.email, staff.temporaryPassword)
    assert.equal(temporary.json.user.mustChangePassword, true)
    assert.equal((await request('/topbar', { cookie: temporary.cookie })).json.code, 'PASSWORD_CHANGE_REQUIRED')
    const updated = await changePassword(temporary.cookie, staff.temporaryPassword, nextPassword)
    assert.equal(updated.json.user.mustChangePassword, false)
    assert.equal((await me(temporary.cookie)).status, 401)
    assert.equal((await request('/admin/users', { cookie: updated.cookie })).status, 403)
    assert.equal((await request(staffPath + '/reset-password', { method: 'POST', cookie: updated.cookie })).status, 403)
    assert.equal((await request('/menu', { cookie: updated.cookie })).status, 200)

    const adminTemp = await signIn(admin.user.email, admin.temporaryPassword)
    const adminPassword = 'new secure admin password'
    const adminSession = await changePassword(adminTemp.cookie, admin.temporaryPassword, adminPassword)
    assert.equal((await request('/admin/users', { cookie: adminSession.cookie })).status, 200)
    assert.equal((await request('/admin/users/' + owner.id, {
      method: 'PATCH', cookie: adminSession.cookie, body: { active: false }
    })).status, 403)
    assert.equal((await request(adminPath, {
      method: 'PATCH', cookie: adminSession.cookie, body: { role: 'staff' }
    })).status, 400)
    assert.equal((await request(adminPath + '/transfer-owner', {
      method: 'POST', cookie: adminSession.cookie, body: { currentPassword: adminPassword }
    })).status, 403)

    const promoted = await request(staffPath, { method: 'PATCH', cookie: adminSession.cookie, body: { role: 'admin' } })
    assert.equal(promoted.status, 200)
    assert.equal(promoted.json.role, 'admin')
    assert.equal((await request('/admin/users', { cookie: updated.cookie })).status, 200)
    const demoted = await request(staffPath, { method: 'PATCH', cookie: adminSession.cookie, body: { role: 'staff' } })
    assert.equal(demoted.status, 200)
    assert.equal(demoted.json.role, 'staff')
    assert.equal((await me(updated.cookie)).status, 401)
    const refreshedStaff = await signIn(staff.user.email, nextPassword)

    const otherSession = await signIn(staff.user.email, nextPassword)
    const setActive = active => request(staffPath, { method: 'PATCH', cookie: ownerCookie, body: { active } })
    assert.equal((await setActive(false)).json.active, false)
    assert.equal((await me(refreshedStaff.cookie)).status, 401)
    assert.equal((await me(otherSession.cookie)).status, 401)
    assert.equal((await signIn(staff.user.email, nextPassword)).status, 401)
    assert.equal((await setActive(true)).json.active, true)
    assert.equal((await me(otherSession.cookie)).status, 401)

    const reactivated = await signIn(staff.user.email, nextPassword)
    const reset = await request(staffPath + '/reset-password', { method: 'POST', cookie: ownerCookie })
    assert.equal(reset.status, 200)
    assert.equal((await me(reactivated.cookie)).status, 401)
    assert.equal((await signIn(staff.user.email, nextPassword)).status, 401)
    const afterReset = await signIn(staff.user.email, reset.json.temporaryPassword)
    assert.equal(afterReset.json.user.mustChangePassword, true)

    const logout = await request('/admin/auth/logout', { method: 'POST', cookie: afterReset.cookie })
    assert.equal(logout.status, 204)
    assert.match(logout.setCookie, /Expires=Thu, 01 Jan 1970/)
    assert.equal((await me(afterReset.cookie)).status, 401)

    const wrongTransfer = await request(adminPath + '/transfer-owner', {
      method: 'POST', cookie: ownerCookie, body: { currentPassword: 'wrong password here' }
    })
    assert.equal(wrongTransfer.status, 400)
    assert.ok(wrongTransfer.json.fields?.currentPassword)

    const transferred = await request(adminPath + '/transfer-owner', {
      method: 'POST', cookie: ownerCookie, body: { currentPassword: ownerPassword }
    })
    assert.equal(transferred.status, 200)
    assert.equal(transferred.json.previousOwner.role, 'admin')
    assert.equal(transferred.json.newOwner.role, 'owner')
    assert.equal((await me(ownerCookie)).status, 401)
    assert.equal((await me(transferred.cookie)).json.user.role, 'admin')
    assert.equal((await me(adminSession.cookie)).status, 401)

    const newOwnerLogin = await signIn(admin.user.email, adminPassword)
    assert.equal(newOwnerLogin.json.user.role, 'owner')
    const transferBack = await request('/admin/users/' + owner.id + '/transfer-owner', {
      method: 'POST', cookie: newOwnerLogin.cookie, body: { currentPassword: adminPassword }
    })
    assert.equal(transferBack.status, 200)
    assert.equal(transferBack.json.newOwner.role, 'owner')

    assert.equal((await request('/admin/users/' + owner.id, {
      method: 'DELETE', cookie: transferBack.cookie
    })).status, 403)
    const deletableStaffSession = await signIn(staff.user.email, reset.json.temporaryPassword)
    const deleteStaff = await request(staffPath, { method: 'DELETE', cookie: transferBack.cookie })
    assert.equal(deleteStaff.status, 204)
    assert.equal((await me(deletableStaffSession.cookie)).status, 401)
    assert.equal((await signIn(staff.user.email, reset.json.temporaryPassword)).status, 401)
  })

  await t.test('expired sessions and excessive attempts are rejected', async () => {
    const freshOwner = await signIn(owner.email, ownerPassword)
    const freshSession = await AdminSession.findById(digest(freshOwner.cookie.split('=')[1]))
    await AdminSession.updateOne({ _id: freshSession._id }, { expiresAt: new Date(0) })
    assert.equal((await me(freshOwner.cookie)).status, 401)
    for (let attempt = 0; attempt < 10; attempt++) {
      assert.equal((await signIn('unknown@example.test', 'wrong')).status, 401)
    }
    assert.equal((await signIn('unknown@example.test', 'wrong')).status, 429)
  })
})
