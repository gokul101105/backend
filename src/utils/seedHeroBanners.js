import 'dotenv/config'
import { connectDB } from '../config/db.js'
import HeroBanner from '../models/HeroBanner.js'

const seed = [
  { link: '/shop', imageUrl: '/images/banners/hero.webp', buttonLabel: 'Shop Now', active: true },
  { link: '/shop?category=oversized', imageUrl: '/images/categories/oversized.webp', buttonLabel: 'Shop Now', active: true },
  { link: '/shop?category=hoodies', imageUrl: '/images/categories/hoodies.webp', buttonLabel: 'Shop Now', active: true },
  { link: '/shop?category=football-jerseys', imageUrl: '/images/categories/jerseys.webp', buttonLabel: 'Shop Now', active: true }
]

async function run() {
  await connectDB()
  await HeroBanner.deleteMany({})
  await HeroBanner.insertMany(seed)
  console.log(`Seeded ${seed.length} hero banners.`)
  process.exit(0)
}

run().catch(error => {
  console.error('Seed failed:', error)
  process.exit(1)
})
