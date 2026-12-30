import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { customerAuthConfig } from '../src/config/customerAuth.js'
import { adminAuthConfig } from '../src/config/adminAuth.js'
import { customerGuards } from '../src/middleware/customerAuth.js'
import { consumeOtpChallenge, createOtpChallenge, limitOtp } from '../src/services/customerAuth.js'
import { errorHandler } from '../src/middleware/errorHandler.js'
import CustomerOtpChallenge from '../src/models/CustomerOtpChallenge.js'
import CustomerOtpAttempt from '../src/models/CustomerOtpAttempt.js'
import CustomerSession from '../src/models/CustomerSession.js'
import Customer from '../src/models/Customer.js'
import CustomerAuthIdentity from '../src/models/CustomerAuthIdentity.js'

function mockChallengeAndAttemptStore() {
  const originals = {
    challengeFindOne: CustomerOtpChallenge.findOne,
    challengeCreate: CustomerOtpChallenge.create,
    challengeUpdateOne: CustomerOtpChallenge.updateOne,
    challengeFindOneAndUpdate: CustomerOtpChallenge.findOneAndUpdate,
    challengeDeleteOne: CustomerOtpChallenge.deleteOne,
    attemptFindOneAndUpdate: CustomerOtpAttempt.findOneAndUpdate,
  }
  const challenges = []
  const attempts = new Map()
  let nextId = 1

  CustomerOtpChallenge.findOne = (query) => {
    const matches = challenges.filter(
      (c) => c.phone === query.phone && c.purpose === query.purpose && c.consumed === query.consumed
    )
    const latest = matches[matches.length - 1] ?? null
    return {
      sort: async () => latest,
    }
  }
  CustomerOtpChallenge.create = async (doc) => {
    const created = { _id: `chg_${nextId++}`, attempts: 0, consumed: false, ...doc }
    challenges.push(created)
    return created
  }
  CustomerOtpChallenge.updateOne = async (filter, update) => {
    const target = challenges.find((c) => c._id === filter._id)
    if (!target) return
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) target[k] = (target[k] ?? 0) + v
    }
    if ('consumed' in update) target.consumed = update.consumed
  }
  CustomerOtpChallenge.findOneAndUpdate = async (filter, update) => {
    const target = challenges.find(
      (c) => c._id === filter._id && (!('consumed' in filter) || c.consumed === filter.consumed)
    )
    if (!target) return null
    Object.assign(target, update.$set ?? update)
    return target
  }
  CustomerOtpChallenge.deleteOne = async ({ _id }) => {
    const idx = challenges.findIndex((c) => c._id === _id)
    if (idx >= 0) challenges.splice(idx, 1)
  }
  CustomerOtpAttempt.findOneAndUpdate = async ({ _id }) => {
    const existing = attempts.get(_id) ?? { _id, count: 0 }
    existing.count += 1
    attempts.set(_id, existing)
    return existing
  }

  return {
    challenges,
    attempts,
    restore() {
      CustomerOtpChallenge.findOne = originals.challengeFindOne
      CustomerOtpChallenge.create = originals.challengeCreate
      CustomerOtpChallenge.updateOne = originals.challengeUpdateOne
      CustomerOtpChallenge.findOneAndUpdate = originals.challengeFindOneAndUpdate
      CustomerOtpChallenge.deleteOne = originals.challengeDeleteOne
      CustomerOtpAttempt.findOneAndUpdate = originals.attemptFindOneAndUpdate
    },
  }
}

test('customerAuthConfig caps cooldown at 15s max and removes IP rate limit config', () => {
  const highEnv = customerAuthConfig({
    NODE_ENV: 'development',
    OTP_RESEND_COOLDOWN_MS: '60000',
    OTP_SEND_MAX_PER_IP_15MIN: '5',
  })
  assert.equal(highEnv.otpResendCooldownMs, 15000)
  assert.equal('otpSendMaxPerIp15Min' in highEnv, false)
  assert.equal(customerAuthConfig({ NODE_ENV: 'development' }).otpResendCooldownMs, 15000)
})

test('shared IP never blocks unrelated customers while per-phone limit remains active', async () => {
  const store = mockChallengeAndAttemptStore()
  const config = customerAuthConfig({ NODE_ENV: 'test', OTP_SEND_MAX_PER_PHONE_15MIN: '3' })
  const guards = customerGuards(config)

  try {
    // 25 different customers sharing the exact same public IP succeed
    for (let i = 0; i < 25; i++) {
      const phone = `98765432${String(i).padStart(2, '0')}`
      let nextErr = null
      await guards.rateLimitOtp({ ip: '203.0.113.10', body: { phone } }, {}, (e) => {
        nextErr = e
      })
      assert.equal(nextErr, undefined)
    }

    // Repeated requests for the same phone exceed per-phone limit (3 in 15m) -> 429
    for (let i = 0; i < 3; i++) {
      await limitOtp('203.0.113.99', '+919999900001', config)
    }
    await assert.rejects(
      () => limitOtp('203.0.113.99', '+919999900001', config),
      (err) => err.status === 429 && err.code === 'OTP_RATE_LIMITED'
    )

    // Another customer on the same IP is completely unaffected
    await limitOtp('203.0.113.99', '+919999900002', config)
  } finally {
    store.restore()
  }
})

test('createOtpChallenge enforces <= 15s cooldown with retryAfterMs, recovers after cooldown, and cleans up temporary SMS failures', async () => {
  const store = mockChallengeAndAttemptStore()
  const config = customerAuthConfig({
    NODE_ENV: 'test',
    ALLOW_DEV_OTP: 'true',
    OTP_RESEND_COOLDOWN_MS: '45000',
    OTP_MAX_ATTEMPTS: '3',
  })

  try {
    const first = await createOtpChallenge({ phone: '+919876543210', purpose: 'login', config })
    assert.equal(first.cooldownMs, 15000)
    assert.ok(first.devCode)

    // Immediate resend triggers 429 OTP_COOLDOWN with retryAfterMs <= 15000
    await assert.rejects(
      () => createOtpChallenge({ phone: '+919876543210', purpose: 'login', config }),
      (err) =>
        err.status === 429
        && err.code === 'OTP_COOLDOWN'
        && err.retryAfterMs > 0
        && err.retryAfterMs <= 15000
        && /Please wait \d+ seconds? before trying again\./.test(err.message)
    )

    // Simulate cooldown reaching zero -> manual resend succeeds and invalidates old OTP
    store.challenges[0].lastSentAt = new Date(Date.now() - 16000)
    const resent = await createOtpChallenge({ phone: '+919876543210', purpose: 'login', config })
    assert.equal(store.challenges[0].consumed, true)
    assert.equal(store.challenges[1].consumed, false)

    // Incorrect OTP increments attempts; max attempts returns 429
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        () => consumeOtpChallenge({ phone: '+919876543210', purpose: 'login', code: '000000' }),
        (err) => err.status === 401 && err.code === 'OTP_INVALID'
      )
    }
    await assert.rejects(
      () => consumeOtpChallenge({ phone: '+919876543210', purpose: 'login', code: resent.devCode }),
      (err) => err.status === 429 && err.code === 'OTP_MAX_ATTEMPTS'
    )

    // Expired OTP returns 410 OTP_EXPIRED
    store.challenges[1].lastSentAt = new Date(Date.now() - 20000)
    const fresh = await createOtpChallenge({ phone: '+919876543210', purpose: 'login', config })
    store.challenges[2].expiresAt = new Date(Date.now() - 1000)
    await assert.rejects(
      () => consumeOtpChallenge({ phone: '+919876543210', purpose: 'login', code: fresh.devCode }),
      (err) => err.status === 410 && err.code === 'OTP_EXPIRED'
    )

    // Concurrent valid OTP consumption allows only one winner (replay protection)
    store.challenges[2].lastSentAt = new Date(Date.now() - 20000)
    const finalChallenge = await createOtpChallenge({ phone: '+919876543210', purpose: 'login', config })
    const results = await Promise.allSettled([
      consumeOtpChallenge({ phone: '+919876543210', purpose: 'login', code: finalChallenge.devCode }),
      consumeOtpChallenge({ phone: '+919876543210', purpose: 'login', code: finalChallenge.devCode }),
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1)
  } finally {
    store.restore()
  }
})

test('createOtpChallenge deletes un-sent challenge on SMS provider failure so manual retry is not blocked', async () => {
  const store = mockChallengeAndAttemptStore()
  // No ALLOW_DEV_OTP & no SMS provider env -> resolveSmsProvider rejects in non-dev mode
  const failConfig = customerAuthConfig({
    NODE_ENV: 'production',
    MSG91_AUTH_KEY: 'prod-msg91-key',
    CORS_ORIGIN: 'https://www.thedrippstore.com',
    CUSTOMER_LINK_TICKET_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  })

  try {
    await assert.rejects(
      () => createOtpChallenge({ phone: '+919876543210', purpose: 'login', config: failConfig }),
      (err) => err.status === 503
    )
    assert.equal(store.challenges.length, 0)
  } finally {
    store.restore()
  }
})

test('errorHandler preserves 502/503/504 codes and retryAfterMs, and dev CORS allows localhost/127.0.0.1 loopback credentials', async () => {
  const devCors = adminAuthConfig({ NODE_ENV: 'development', CORS_ORIGIN: 'http://localhost:5173,http://localhost:5174/' })
  assert.equal(devCors.publicOrigins.has('http://localhost:5173'), true)
  assert.equal(devCors.publicOrigins.has('http://127.0.0.1:5173'), true)
  assert.equal(devCors.publicOrigins.has('http://localhost:5174'), true)

  const prodCors = adminAuthConfig({
    NODE_ENV: 'production',
    ADMIN_ORIGINS: 'https://admin.thedrippstore.com',
    CORS_ORIGIN: 'https://www.thedrippstore.com',
  })
  assert.equal(prodCors.publicOrigins.has('http://127.0.0.1:5173'), false)

  const app = express()
  app.get('/t504', () => {
    throw Object.assign(new Error('SMS verification timed out. Please try again.'), { status: 504, code: 'MSG91_TIMEOUT' })
  })
  app.get('/t429', () => {
    throw Object.assign(new Error('Please wait 9 seconds before trying again.'), { status: 429, code: 'OTP_COOLDOWN', retryAfterMs: 9000 })
  })
  app.post('/duplicate', () => {
    throw Object.assign(new Error('E11000 duplicate key error'), {
      code: 11000,
      keyPattern: { slug: 1 },
      keyValue: { slug: 'hoodies' }
    })
  })
  app.use(errorHandler)

  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const res504 = await fetch(`http://127.0.0.1:${port}/t504`)
    assert.equal(res504.status, 504)
    assert.deepEqual(await res504.json(), { message: 'SMS verification timed out. Please try again.', code: 'MSG91_TIMEOUT' })

    const res429 = await fetch(`http://127.0.0.1:${port}/t429`)
    assert.equal(res429.status, 429)
    const body429 = await res429.json()
    assert.equal(body429.code, 'OTP_COOLDOWN')
    assert.equal(body429.retryAfterMs, 9000)

    const duplicate = await fetch(`http://127.0.0.1:${port}/duplicate`, { method: 'POST' })
    assert.equal(duplicate.status, 409)
    assert.deepEqual(await duplicate.json(), {
      message: 'This slug is already in use.',
      code: 'DUPLICATE_KEY',
      fields: { slug: 'This slug is already in use.' }
    })
  } finally {
    server.close()
  }
})
