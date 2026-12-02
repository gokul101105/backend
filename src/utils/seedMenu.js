import 'dotenv/config'
import { connectDB } from '../config/db.js'
import MenuItem from '../models/MenuItem.js'

const seed = [
  { label: 'Home', link: '/', order: 0, active: true },
  { label: 'Shop All', link: '/shop', order: 1, active: true },
  { label: 'Oversized', link: '/shop?category=oversized', order: 2, active: true },
  { label: 'Regular Fit', link: '/shop?category=regular-fit', order: 3, active: true },
  { label: 'Hoodies', link: '/shop?category=hoodies', order: 4, active: true },
  { label: 'Football Jerseys', link: '/shop?category=football-jerseys', order: 5, active: true },
  { label: 'Custom T-shirts', link: '/custom', order: 6, active: true },
  { label: 'Collections', link: '/collections', order: 7, active: true },
  { label: 'Street Art', link: '/collections/street-art', order: 8, active: false }
]

async function run() {
  await connectDB()
  await MenuItem.deleteMany({})
  await MenuItem.insertMany(seed)
  console.log(`Seeded ${seed.length} menu items.`)
  process.exit(0)
}

run().catch(error => {
  console.error('Seed failed:', error)
  process.exit(1)
})
