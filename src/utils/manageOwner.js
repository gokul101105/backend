import '../config/env.js'
import mongoose from 'mongoose'
import { connectDB } from '../config/db.js'
import AdminUser from '../models/AdminUser.js'
import { hashPassword, initAdminAuth, normalizeEmail, validEmail, validPassword } from '../services/adminAuth.js'

async function run(command) {
  const password = process.env.ADMIN_OWNER_PASSWORD
  const email = normalizeEmail(process.env.ADMIN_OWNER_EMAIL)
  const name = process.env.ADMIN_OWNER_NAME?.trim() || 'Store owner'
  if (!['bootstrap', 'reset-password'].includes(command)) throw new Error('Choose bootstrap or reset-password.')
  if (!validPassword(password)) throw new Error('Supply ADMIN_OWNER_PASSWORD with 15 to 128 characters.')
  if (command === 'bootstrap' && (!validEmail(email) || name.length > 80)) {
    throw new Error('Supply a valid ADMIN_OWNER_EMAIL and a name up to 80 characters.')
  }
  await connectDB()
  await initAdminAuth()
  const passwordHash = await hashPassword(password)

  if (command === 'reset-password') {
    const result = await AdminUser.updateOne({ role: 'owner' }, {
      $set: { passwordHash, active: true, mustChangePassword: false },
      $inc: { credentialVersion: 1 }
    })
    if (!result.matchedCount) throw new Error('No owner account has been created.')
    console.log('Owner password reset. Previous sessions have expired.')
    return
  }

  if (await AdminUser.exists({ role: 'owner' })) throw new Error('An owner already exists. Use auth:reset-owner-password for recovery.')
  await AdminUser.create({ name, email, role: 'owner', passwordHash })
  console.log('Owner account created.')
}

try {
  await run(process.argv[2])
} catch (error) {
  console.error(error.code === 11000 ? 'The owner or email already exists.' : error.message)
  process.exitCode = 1
} finally {
  await mongoose.disconnect()
}
