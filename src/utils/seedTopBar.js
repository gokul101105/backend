import 'dotenv/config'
import { connectDB } from '../config/db.js'
import TopBarMessage from '../models/TopBarMessage.js'

const seed = [
  { text: 'December drop is here. Explore winter layers and graphic tees.', order: 0, active: true },
  { text: 'Free shipping on orders over ₹1499.', order: 1, active: true },
  { text: 'New drops every Friday.', order: 2, active: true }
]

async function run() {
  await connectDB()
  await TopBarMessage.deleteMany({})
  await TopBarMessage.insertMany(seed)
  console.log(`Seeded ${seed.length} top bar messages.`)
  process.exit(0)
}

run().catch(error => {
  console.error('Seed failed:', error)
  process.exit(1)
})
