import dns from 'node:dns'
import mongoose from 'mongoose'

// Node's resolver can pick up a broken link-local DNS server on some Windows
// setups, which fails mongodb+srv:// SRV lookups with ECONNREFUSED even
// though the OS resolver works fine. Force a public resolver for Node's own
// DNS queries so the SRV lookup succeeds.
dns.setServers(['8.8.8.8', '1.1.1.1'])

export async function connectDB() {
  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error('MONGODB_URI is not set.')
  mongoose.set('strictQuery', true)
  await mongoose.connect(uri)
  console.log('MongoDB connected')
}
