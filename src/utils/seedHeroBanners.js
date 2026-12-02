import 'dotenv/config'
import { connectDB } from '../config/db.js'
import HeroBanner from '../models/HeroBanner.js'

const seed = [
  {
    eyebrow: 'THE STREETWEAR COLLECTION', title: 'WEAR YOUR VIBE.',
    text: 'Printed tees, oversized fits and streetwear for wherever the day takes you.',
    link: '/shop', imageUrl: '/images/banners/hero.webp', imageUrlMobile: '/images/banners/hero-mobile.webp',
    order: 0, active: true
  },
  {
    eyebrow: 'OVERSIZED EDIT', title: 'FLAT 20% OFF.',
    text: 'On every oversized tee this week only. Drop into something looser.',
    link: '/shop?category=oversized', imageUrl: '/images/categories/oversized.webp',
    order: 1, active: true
  },
  {
    eyebrow: 'WINTER DROP', title: 'HOODIES FROM RS 999.',
    text: 'Washed, zip and pullover hoodies built for the cold. Limited stock.',
    link: '/shop?category=hoodies', imageUrl: '/images/categories/hoodies.webp',
    order: 2, active: true
  },
  {
    eyebrow: 'MATCH DAY', title: 'NEW JERSEYS IN.',
    text: 'Fresh football jerseys just landed. Gear up before they sell out.',
    link: '/shop?category=football-jerseys', imageUrl: '/images/categories/jerseys.webp',
    order: 3, active: true
  }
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
