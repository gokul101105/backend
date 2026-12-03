import 'dotenv/config'
import { connectDB } from '../config/db.js'
import Category from '../models/Category.js'

const seed = [
  { name: 'Oversized T-Shirts', slug: 'oversized', imageUrl: '/images/categories/oversized.webp', order: 0, active: true },
  { name: 'Regular Fit T-Shirts', slug: 'regular-fit', imageUrl: '/images/categories/regular.webp', order: 1, active: true },
  { name: 'Hoodies', slug: 'hoodies', imageUrl: '/images/categories/hoodies.webp', order: 2, active: true },
  { name: 'Football Jerseys', slug: 'football-jerseys', imageUrl: '/images/categories/jerseys.webp', order: 3, active: true },
  { name: 'Graphic Tees', slug: 'graphic-tees', imageUrl: 'https://placehold.co/600x600/png?text=Graphic+Tees', order: 4, active: true },
  { name: 'Polo T-Shirts', slug: 'polos', imageUrl: 'https://placehold.co/600x600/png?text=Polos', order: 5, active: true },
  { name: 'Sweatshirts', slug: 'sweatshirts', imageUrl: 'https://placehold.co/600x600/png?text=Sweatshirts', order: 6, active: true },
  { name: 'Long Sleeves', slug: 'long-sleeves', imageUrl: 'https://placehold.co/600x600/png?text=Long+Sleeves', order: 7, active: true },
  { name: 'Tank Tops', slug: 'tank-tops', imageUrl: 'https://placehold.co/600x600/png?text=Tank+Tops', order: 8, active: true },
  { name: 'Joggers', slug: 'joggers', imageUrl: 'https://placehold.co/600x600/png?text=Joggers', order: 9, active: true }
]

async function run() {
  await connectDB()
  await Category.deleteMany({})
  await Category.insertMany(seed)
  console.log(`Seeded ${seed.length} categories.`)
  process.exit(0)
}

run().catch(error => {
  console.error('Seed failed:', error)
  process.exit(1)
})
