import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { verifyMsg91AccessToken } from '../src/services/msg91Auth.js'
import customerAuthRoutes from '../src/routes/customerAuthRoutes.js'
import { customerAuthConfig } from '../src/config/customerAuth.js'
import { errorHandler } from '../src/middleware/errorHandler.js'
import Customer from '../src/models/Customer.js'
import CustomerAuthIdentity from '../src/models/CustomerAuthIdentity.js'
import CustomerOtpAttempt from '../src/models/CustomerOtpAttempt.js'
import CustomerSession from '../src/models/CustomerSession.js'

test('verifyMsg91AccessToken validates token with MSG91 and normalizes Indian phone', async () => {
  let capturedUrl = ''
  let capturedOptions = null
  const mockFetch = async (url, options) => {
    capturedUrl = url
    capturedOptions = options
    return {
      ok: true,
      async json() {
        return { type: 'success', message: '919876543210' }
      }
    }
  }

  const phone = await verifyMsg91AccessToken('jwt-token-123', 'test-auth-key', mockFetch)
  assert.equal(phone, '+919876543210')
  assert.equal(capturedUrl, 'https://control.msg91.com/api/v5/widget/verifyAccessToken')
  assert.equal(capturedOptions.method, 'POST')
  assert.equal(capturedOptions.headers.authkey, 'test-auth-key')
  assert.deepEqual(JSON.parse(capturedOptions.body), { 'access-token': 'jwt-token-123' })
  assert.ok(capturedOptions.signal)
})

test('verifyMsg91AccessToken rejects missing auth key or access token', async () => {
  await assert.rejects(
    () => verifyMsg91AccessToken('token', ''),
    (err) => err.status === 503 && err.code === 'MSG91_NOT_CONFIGURED'
  )
  await assert.rejects(
    () => verifyMsg91AccessToken('   ', 'test-auth-key'),
    (err) => err.status === 400 && err.code === 'ACCESS_TOKEN_REQUIRED'
  )
})

test('verifyMsg91AccessToken rejects invalid MSG91 response or non-phone identifier', async () => {
  await assert.rejects(
    () => verifyMsg91AccessToken('bad-token', 'test-auth-key', async () => ({
      ok: false,
      async json() {
        return { type: 'error', message: 'Invalid token' }
      }
    })),
    (err) => err.status === 401 && err.code === 'MSG91_TOKEN_INVALID'
  )

  await assert.rejects(
    () => verifyMsg91AccessToken('email-token', 'test-auth-key', async () => ({
      ok: true,
      async json() {
        return { type: 'success', message: 'user@example.com' }
      }
    })),
    (err) => err.status === 401 && err.code === 'MSG91_INVALID_PHONE'
  )
})

test('verifyMsg91AccessToken maps network failure to 502 and timeout to 504', async () => {
  await assert.rejects(
    () => verifyMsg91AccessToken('token', 'test-auth-key', async () => {
      throw new Error('ECONNREFUSED')
    }),
    (err) => err.status === 502 && err.code === 'MSG91_UNREACHABLE'
  )

  await assert.rejects(
    () => verifyMsg91AccessToken('token', 'test-auth-key', async () => {
      throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    }),
    (err) => err.status === 504 && err.code === 'MSG91_TIMEOUT'
  )
})

// --- Route-level tests with mocked Mongoose models and mocked fetch --------

async function withAuthServer(fn) {
  const state = {
    customers: [],
    identities: [],
    attempts: new Map(),
    sessions: [],
    nextId: 1,
    rateLimitBlock: false,
    failIdentityCreate: false,
    currentCustomer: null,
    verifyGoogle: async () => { throw new Error('verifyGoogle mock not set') }
  }

  const originals = {
    findIdentity: CustomerAuthIdentity.findOne,
    findIdentities: CustomerAuthIdentity.find,
    createIdentity: CustomerAuthIdentity.create,
    updateIdentity: CustomerAuthIdentity.updateOne,
    createCustomer: Customer.create,
    findCustomers: Customer.find,
    findCustomerById: Customer.findById,
    updateCustomer: Customer.updateOne,
    findByIdAndUpdateCustomer: Customer.findByIdAndUpdate,
    deleteCustomer: Customer.deleteOne,
    createAttempt: CustomerOtpAttempt.create,
    createSession: CustomerSession.create,
    fetch: globalThis.fetch
  }

  CustomerAuthIdentity.findOne = async ({ provider, subject, customerId }) =>
    state.identities.find((i) =>
      (!provider || i.provider === provider)
      && (subject === undefined || i.subject === subject)
      && (customerId === undefined || String(i.customerId) === String(customerId))
    ) ?? null
  CustomerAuthIdentity.find = ({ customerId, provider }) => ({
    lean: async () => state.identities.filter((i) => {
      const idOk = customerId && typeof customerId === 'object' && '$in' in customerId
        ? customerId.$in.some((id) => String(id) === String(i.customerId))
        : String(i.customerId) === String(customerId)
      const providerOk = !provider || i.provider === provider
      return idOk && providerOk
    })
  })
  CustomerAuthIdentity.create = async (doc) => {
    if (state.failIdentityCreate) throw new Error('DB identity write failed')
    if (state.identities.some((i) => i.provider === doc.provider && i.subject === doc.subject)) {
      throw Object.assign(new Error('E11000'), { code: 11000 })
    }
    const created = { _id: `id_${state.nextId++}`, ...doc }
    state.identities.push(created)
    return created
  }
  CustomerAuthIdentity.updateOne = async ({ provider, customerId }, { subject }) => {
    if (state.identities.some((i) => i.provider === provider && i.subject === subject && String(i.customerId) !== String(customerId))) {
      throw Object.assign(new Error('E11000'), { code: 11000 })
    }
    const existing = state.identities.find((i) => i.provider === provider && String(i.customerId) === String(customerId))
    if (existing) existing.subject = subject
    else state.identities.push({ _id: `id_${state.nextId++}`, provider, customerId, subject })
  }

  Customer.create = async (doc) => {
    if (doc.phone && state.customers.some((c) => c.phone === doc.phone)) {
      throw Object.assign(new Error('E11000'), { code: 11000 })
    }
    const created = {
      _id: `cust_${state.nextId++}`,
      status: 'active',
      addresses: [],
      credentialVersion: 0,
      createdAt: new Date(),
      ...doc
    }
    state.customers.push(created)
    return created
  }
  Customer.find = ({ email, status }) => ({
    lean: async () => state.customers.filter((c) => {
      const emailOk = email instanceof RegExp ? email.test(c.email ?? '') : c.email === email
      const statusOk = !status || c.status === status
      return emailOk && statusOk
    })
  })
  Customer.findById = (id) => {
    const found = state.customers.find((c) => String(c._id) === String(id)) ?? null
    const obj = found ? { ...found } : null
    if (obj) obj.select = () => ({ lean: async () => found })
    return Object.assign(Promise.resolve(found), { select: () => ({ lean: async () => (found ? { ...found } : null) }) })
  }
  Customer.updateOne = async ({ _id }, update) => {
    const found = state.customers.find((c) => String(c._id) === String(_id))
    if (found) Object.assign(found, update)
  }
  Customer.findByIdAndUpdate = async (id, update) => {
    const nextPhone = update.$set ? update.$set.phone : update.phone
    if (nextPhone && state.customers.some((c) => c.phone === nextPhone && String(c._id) !== String(id))) {
      throw Object.assign(new Error('E11000'), { code: 11000 })
    }
    const found = state.customers.find((c) => String(c._id) === String(id))
    if (found) {
      if (update.$set) Object.assign(found, update.$set)
      else if (update.$unset) {
        for (const key of Object.keys(update.$unset)) delete found[key]
      } else Object.assign(found, update)
    }
    return found
  }
  Customer.deleteOne = async ({ _id }) => {
    state.customers = state.customers.filter((c) => String(c._id) !== String(_id))
  }

  const origFindOneAndUpdateAttempt = CustomerOtpAttempt.findOneAndUpdate
  CustomerOtpAttempt.create = async (doc) => {
    if (state.attempts.has(doc._id)) throw Object.assign(new Error('E11000'), { code: 11000 })
    state.attempts.set(doc._id, doc)
    return doc
  }
  CustomerOtpAttempt.findOneAndUpdate = async ({ _id }) => {
    const existing = state.attempts.get(_id) ?? { _id, count: 0 }
    existing.count += 1
    state.attempts.set(_id, existing)
    return existing
  }
  CustomerSession.create = async (doc) => {
    state.sessions.push(doc)
    return doc
  }
  const origFindSession = CustomerSession.findOne
  const origDeleteSession = CustomerSession.deleteOne
  CustomerSession.findOne = ({ _id, expiresAt }) => ({
    lean: async () => {
      const s = state.sessions.find((row) => row._id === _id)
      if (!s) return null
      if (expiresAt?.$gt && !(s.expiresAt > expiresAt.$gt)) return null
      return s
    }
  })
  CustomerSession.deleteOne = async ({ _id }) => {
    state.sessions = state.sessions.filter((row) => row._id !== _id)
  }

  const config = customerAuthConfig({ NODE_ENV: 'test', MSG91_AUTH_KEY: 'test-msg91-key', GOOGLE_CLIENT_ID: 'test-google-client-id' })
  const guards = {
    rateLimitOtp: (req, _res, next) => {
      if (state.rateLimitBlock) {
        return next(Object.assign(new Error('Too many code requests. Try again later.'), { status: 429, code: 'OTP_RATE_LIMITED' }))
      }
      next()
    },
    requireCustomerSession: (req, _res, next) => {
      if (!state.currentCustomer) {
        return next(Object.assign(new Error('Sign in to continue.'), { status: 401, code: 'SIGN_IN_REQUIRED' }))
      }
      req.customer = state.currentCustomer
      next()
    }
  }

  const app = express()
  app.use(express.json())
  app.use('/api/auth/customer', customerAuthRoutes(config, guards, {
    verifyGoogleToken: async (idToken) => state.verifyGoogle(idToken)
  }))
  app.use(errorHandler)

  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/auth/customer`

  const call = async (path, body) => {
    const res = await originals.fetch(baseUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) }
  }

  try {
    await fn({ state, call, realFetch: originals.fetch, setMockMsg91: (handler) => { globalThis.fetch = handler } })
  } finally {
    server.close()
    CustomerAuthIdentity.findOne = originals.findIdentity
    CustomerAuthIdentity.find = originals.findIdentities
    CustomerAuthIdentity.create = originals.createIdentity
    CustomerAuthIdentity.updateOne = originals.updateIdentity
    Customer.create = originals.createCustomer
    Customer.find = originals.findCustomers
    Customer.findById = originals.findCustomerById
    Customer.updateOne = originals.updateCustomer
    Customer.findByIdAndUpdate = originals.findByIdAndUpdateCustomer
    Customer.deleteOne = originals.deleteCustomer
    CustomerOtpAttempt.create = originals.createAttempt
    CustomerOtpAttempt.findOneAndUpdate = origFindOneAndUpdateAttempt
    CustomerSession.create = originals.createSession
    CustomerSession.findOne = origFindSession
    CustomerSession.deleteOne = origDeleteSession
    globalThis.fetch = originals.fetch
  }
}

test('customerAuthRoutes: new registration, ticket replay protection, returning login, and token reuse', async () => {
  await withAuthServer(async ({ state, call, setMockMsg91 }) => {
    setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919876543210' } } }))

    // 1. New customer gets verificationTicket
    const first = await call('/otp/msg91', { accessToken: 'tok-1' })
    assert.equal(first.status, 200)
    assert.equal(first.body.status, 'new')
    assert.ok(first.body.verificationTicket)

    // 2. Reusing same MSG91 accessToken is rejected
    const reusedTok = await call('/otp/msg91', { accessToken: 'tok-1' })
    assert.equal(reusedTok.status, 401)
    assert.equal(reusedTok.body.code, 'MSG91_TOKEN_REUSED')

    // 3. Complete profile creates customer + identity and sets session cookie
    const reg = await call('/profile/complete', {
      verificationTicket: first.body.verificationTicket,
      name: 'Test Customer',
      email: 'test@example.com'
    })
    assert.equal(reg.status, 201)
    assert.equal(reg.body.customer.phone, '+919876543210')
    assert.match(reg.headers.get('set-cookie') ?? '', /dripp_customer_session=/)

    // 4. Reusing same verificationTicket is rejected
    const reusedTicket = await call('/profile/complete', {
      verificationTicket: first.body.verificationTicket,
      name: 'Test Customer',
      email: 'test@example.com'
    })
    assert.equal(reusedTicket.status, 401)
    assert.equal(reusedTicket.body.code, 'VERIFICATION_EXPIRED')

    // 5. Returning customer logs in directly
    const returning = await call('/otp/msg91', { accessToken: 'tok-2' })
    assert.equal(returning.status, 200)
    assert.equal(returning.body.status, 'returning')
    assert.equal(returning.body.customer.phone, '+919876543210')
    assert.equal(state.customers.length, 1)
  })
})

test('customerAuthRoutes: concurrent registration, duplicate phone 409, and rollback on identity failure', async () => {
  await withAuthServer(async ({ state, call, setMockMsg91 }) => {
    setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919111122222' } } }))

    // Rollback test when identity creation fails
    const t0 = await call('/otp/msg91', { accessToken: 'tok-rollback' })
    state.failIdentityCreate = true
    const failedReg = await call('/profile/complete', {
      verificationTicket: t0.body.verificationTicket,
      name: 'Rollback User',
      email: 'rb@example.com'
    })
    assert.equal(failedReg.status, 400)
    assert.equal(state.customers.length, 0, 'Orphan customer must be rolled back when identity creation fails')
    state.failIdentityCreate = false

    // Concurrent registration with two separate tickets for same phone
    const t1 = await call('/otp/msg91', { accessToken: 'tok-c1' })
    const t2 = await call('/otp/msg91', { accessToken: 'tok-c2' })
    const [r1, r2] = await Promise.all([
      call('/profile/complete', { verificationTicket: t1.body.verificationTicket, name: 'User 1', email: 'u1@example.com' }),
      call('/profile/complete', { verificationTicket: t2.body.verificationTicket, name: 'User 2', email: 'u2@example.com' })
    ])
    const statuses = [r1.status, r2.status].sort()
    assert.deepEqual(statuses, [201, 409])
    const conflict = r1.status === 409 ? r1 : r2
    assert.equal(conflict.body.code, 'PHONE_IN_USE')
    assert.equal(state.customers.length, 1)
  })
})

test('customerAuthRoutes: mobile number change and rate limiting', async () => {
  await withAuthServer(async ({ state, call, setMockMsg91 }) => {
    const cust = await Customer.create({ phone: '+919000000001', name: 'Alice' })
    await CustomerAuthIdentity.create({ provider: 'mobile', subject: '+919000000001', customerId: cust._id })
    await Customer.create({ phone: '+919000000002', name: 'Bob' })
    await CustomerAuthIdentity.create({ provider: 'mobile', subject: '+919000000002', customerId: 'cust_other' })
    state.currentCustomer = cust

    // Attempt to change to Bob's number -> 409 PHONE_IN_USE
    setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919000000002' } } }))
    const dup = await call('/mobile/change/msg91', { accessToken: 'tok-dup' })
    assert.equal(dup.status, 409)
    assert.equal(dup.body.code, 'PHONE_IN_USE')

    // Change to unused number -> 200
    setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919000000003' } } }))
    const ok = await call('/mobile/change/msg91', { accessToken: 'tok-ok' })
    assert.equal(ok.status, 200)
    assert.equal(ok.body.customer.phone, '+919000000003')

    // Rate limiting -> 429
    state.rateLimitBlock = true
    const limited = await call('/otp/msg91', { accessToken: 'tok-rate' })
    assert.equal(limited.status, 429)
    assert.equal(limited.body.code, 'OTP_RATE_LIMITED')
  })
})

test('customerAuthRoutes: mobile-change rollback unsets phone for Google-only user and restores prior phone', async () => {
  await withAuthServer(async ({ state, call, setMockMsg91 }) => {
    // 1. Google-only customer with no previous phone
    const googleUser = await Customer.create({ name: 'Google User', email: 'g@example.com' })
    const taken = await Customer.create({ phone: '+919000000010', name: 'Taken' })
    await CustomerAuthIdentity.create({ provider: 'mobile', subject: '+919000000010', customerId: taken._id })

    // Force CustomerAuthIdentity.updateOne to fail with E11000 after Customer.findByIdAndUpdate succeeds
    const origUpdateOne = CustomerAuthIdentity.updateOne
    CustomerAuthIdentity.updateOne = async () => {
      throw Object.assign(new Error('E11000'), { code: 11000 })
    }

    try {
      state.currentCustomer = googleUser
      setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919000000011' } } }))
      const res1 = await call('/mobile/change/msg91', { accessToken: 'tok-g-rollback' })
      assert.equal(res1.status, 409)
      assert.equal('phone' in googleUser, false, 'phone should be unset for Google-only user on rollback')
      assert.equal('phoneVerifiedAt' in googleUser, false, 'phoneVerifiedAt should be unset for Google-only user on rollback')

      // 2. Customer with existing phone + phoneVerifiedAt
      const prevVerifiedAt = new Date('2026-01-01T00:00:00.000Z')
      const mobileUser = await Customer.create({ phone: '+919000000012', phoneVerifiedAt: prevVerifiedAt, name: 'Mobile User' })
      state.currentCustomer = mobileUser
      setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919000000013' } } }))
      const res2 = await call('/mobile/change/msg91', { accessToken: 'tok-m-rollback' })
      assert.equal(res2.status, 409)
      assert.equal(mobileUser.phone, '+919000000012')
      assert.equal(mobileUser.phoneVerifiedAt, prevVerifiedAt)
    } finally {
      CustomerAuthIdentity.updateOne = origUpdateOne
    }
  })
})

test('customerAuthConfig: validates required production env vars and retains development defaults', () => {
  const validProd = {
    NODE_ENV: 'production',
    MSG91_AUTH_KEY: 'prod-msg91-key',
    CORS_ORIGIN: 'https://www.thedrippstore.com',
    CUSTOMER_LINK_TICKET_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  }

  assert.doesNotThrow(() => customerAuthConfig(validProd))

  assert.throws(
    () => customerAuthConfig({ ...validProd, MSG91_AUTH_KEY: '' }),
    /MSG91_AUTH_KEY/
  )
  assert.throws(
    () => customerAuthConfig({ ...validProd, CORS_ORIGIN: '' }),
    /CORS_ORIGIN/
  )
  assert.throws(
    () => customerAuthConfig({ ...validProd, CORS_ORIGIN: 'http://www.thedrippstore.com' }),
    /CORS_ORIGIN/
  )
  assert.throws(
    () => customerAuthConfig({ ...validProd, CUSTOMER_LINK_TICKET_SECRET: '' }),
    /CUSTOMER_LINK_TICKET_SECRET/
  )
  assert.throws(
    () => customerAuthConfig({ ...validProd, CUSTOMER_LINK_TICKET_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }),
    /CUSTOMER_LINK_TICKET_SECRET/
  )

  // Development mode retains permissive defaults
  const devCfg = customerAuthConfig({ NODE_ENV: 'development', ALLOW_DEV_OTP: 'true' })
  assert.equal(devCfg.devOtpBypassEnabled, true)
  assert.equal(devCfg.cookieOptions.secure, false)
})

test('customerAuthRoutes: session cookie persists across /me and clears on /logout', async () => {
  await withAuthServer(async ({ state, realFetch, setMockMsg91 }) => {
    const cust = await Customer.create({ phone: '+919876543299', name: 'Persist User' })
    await CustomerAuthIdentity.create({ provider: 'mobile', subject: '+919876543299', customerId: cust._id })
    setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919876543299' } } }))

    const origFindCustomer = Customer.findOne
    Customer.findOne = async ({ _id, status, credentialVersion }) =>
      state.customers.find(
        (c) => String(c._id) === String(_id) && c.status === status && c.credentialVersion === credentialVersion
      ) ?? null

    try {
      // Login via MSG91 -> receive Set-Cookie
      const config = customerAuthConfig({ NODE_ENV: 'test', MSG91_AUTH_KEY: 'test-msg91-key' })
      const { customerGuards } = await import('../src/middleware/customerAuth.js')
      const guards = customerGuards(config)
      const app = express()
      app.use(express.json())
      app.use('/api/auth/customer', customerAuthRoutes(config, guards))
      app.use(errorHandler)

      const srv = http.createServer(app)
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
      const base = `http://127.0.0.1:${srv.address().port}/api/auth/customer`

      try {
        const loginRes = await realFetch(`${base}/otp/msg91`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: 'tok-persist' })
        })
        assert.equal(loginRes.status, 200)
        const setCookie = loginRes.headers.get('set-cookie') ?? ''
        const cookiePair = setCookie.split(';')[0]
        assert.match(cookiePair, /^dripp_customer_session=/)

        // Refresh -> GET /me with cookie succeeds
        const meRes = await realFetch(`${base}/me`, { headers: { Cookie: cookiePair } })
        assert.equal(meRes.status, 200)
        const meBody = await meRes.json()
        assert.equal(meBody.customer.phone, '+919876543299')

        // Expired session -> 401
        state.sessions[0].expiresAt = new Date(Date.now() - 1000)
        const expiredRes = await realFetch(`${base}/me`, { headers: { Cookie: cookiePair } })
        assert.equal(expiredRes.status, 401)

        // Restore expiry, then logout -> subsequent /me is 401
        state.sessions[0].expiresAt = new Date(Date.now() + 60_000)
        const logoutRes = await realFetch(`${base}/logout`, { method: 'POST', headers: { Cookie: cookiePair } })
        assert.equal(logoutRes.status, 204)
        const afterLogout = await realFetch(`${base}/me`, { headers: { Cookie: cookiePair } })
        assert.equal(afterLogout.status, 401)
      } finally {
        srv.close()
      }
    } finally {
      Customer.findOne = origFindCustomer
    }
  })
})

test('customerAuthRoutes: Google sign-in prompts mobile OTP linking on email match and supports linking or separate account', async () => {
  await withAuthServer(async ({ state, call, setMockMsg91 }) => {
    const mobileCust = await Customer.create({
      phone: '+919876543210',
      name: 'Existing Mobile User',
      email: 'SharedUser@gmail.com'
    })
    await CustomerAuthIdentity.create({
      provider: 'mobile',
      subject: '+919876543210',
      customerId: mobileCust._id
    })

    // 1. Unverified Google email does not expose maskedPhone or trigger link prompt
    state.verifyGoogle = async () => ({
      sub: 'google-unverified',
      email: 'shareduser@gmail.com',
      emailVerified: false,
      name: 'Unverified'
    })
    const unverifiedRes = await call('/google', { idToken: 'tok-unverified' })
    assert.equal(unverifiedRes.status, 200)
    assert.equal(unverifiedRes.body.status, 'returning')
    assert.equal(state.customers.length, 2)

    // 2. Verified Google email matching mobile account case-insensitively returns link_required
    state.verifyGoogle = async () => ({
      sub: 'google-sub-1',
      email: 'shareduser@gmail.com',
      emailVerified: true,
      name: 'Shared User'
    })
    const linkPrompt = await call('/google', { idToken: 'tok-link' })
    assert.equal(linkPrompt.status, 200)
    assert.equal(linkPrompt.body.status, 'link_required')
    assert.equal(linkPrompt.body.email, 'shareduser@gmail.com')
    assert.equal(linkPrompt.body.maskedPhone, '+91 •••••3210')
    assert.ok(linkPrompt.body.googleLinkTicket)
    assert.equal(state.customers.length, 2)

    // 3. Wrong mobile number returns 409 PHONE_MISMATCH and preserves googleLinkTicket for retry
    setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919000009999' } } }))
    const wrongPhone = await call('/google/link-with-mobile', {
      googleLinkTicket: linkPrompt.body.googleLinkTicket,
      accessToken: 'msg-wrong-phone'
    })
    assert.equal(wrongPhone.status, 409)
    assert.equal(wrongPhone.body.code, 'PHONE_MISMATCH')

    // 4. Matching mobile number + OTP links Google to existing account and sets session cookie
    setMockMsg91(async () => ({ ok: true, async json() { return { type: 'success', message: '919876543210' } } }))
    const linked = await call('/google/link-with-mobile', {
      googleLinkTicket: linkPrompt.body.googleLinkTicket,
      accessToken: 'msg-right-phone'
    })
    assert.equal(linked.status, 200)
    assert.equal(linked.body.status, 'returning')
    assert.equal(linked.body.customer.id, String(mobileCust._id))
    assert.deepEqual(linked.body.customer.authMethods.sort(), ['google', 'mobile'])
    assert.match(linked.headers.get('set-cookie') ?? '', /dripp_customer_session=/)

    // 5. Consumed googleLinkTicket cannot be replayed
    const replay = await call('/google/create-separate', {
      googleLinkTicket: linkPrompt.body.googleLinkTicket
    })
    assert.equal(replay.status, 401)
    assert.equal(replay.body.code, 'GOOGLE_LINK_EXPIRED')

    // 6. Subsequent Google sign-in logs straight into the linked account
    const direct = await call('/google', { idToken: 'tok-link-again' })
    assert.equal(direct.status, 200)
    assert.equal(direct.body.customer.id, String(mobileCust._id))

    // 7. Create separate Google account path when user has another Google account matching an existing mobile email
    state.verifyGoogle = async () => ({
      sub: 'google-sub-2',
      email: 'shareduser@gmail.com',
      emailVerified: true,
      name: 'Separate User'
    })
    const prompt2 = await call('/google', { idToken: 'tok-sep' })
    assert.equal(prompt2.body.status, 'link_required')

    const separate = await call('/google/create-separate', {
      googleLinkTicket: prompt2.body.googleLinkTicket
    })
    assert.equal(separate.status, 201)
    assert.equal(separate.body.status, 'returning')
    assert.notEqual(separate.body.customer.id, String(mobileCust._id))
    assert.deepEqual(separate.body.customer.authMethods, ['google'])
    assert.match(separate.headers.get('set-cookie') ?? '', /dripp_customer_session=/)

    // 8. Subsequent Google sign-in with google-sub-2 logs straight into the separate Google account
    const directSep = await call('/google', { idToken: 'tok-sep-again' })
    assert.equal(directSep.status, 200)
    assert.equal(directSep.body.customer.id, separate.body.customer.id)
  })
})
