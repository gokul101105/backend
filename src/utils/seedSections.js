import 'dotenv/config'
import { connectDB } from '../config/db.js'
import { writeData } from '../operations/services/database.js'

// One-time seed: these 7 tags are already in live use (ProductForm.jsx's old
// hardcoded PRODUCT_TAGS, storefront's SHOP_SECTION_TAGS/FilterPanel's
// Print entry) — seeding them as Sections catalogue rows keeps every
// existing product's tags manageable instead of the new Sections admin
// page starting empty.
const seed = [
  { name: 'New Arrivals', slug: 'new' },
  { name: 'Best Sellers', slug: 'bestseller' },
  { name: 'Trending Now', slug: 'trending' },
  { name: 'Featured Products', slug: 'featured' },
  { name: 'Limited Edition', slug: 'limited-edition' },
  { name: 'Back in Stock', slug: 'back-in-stock' },
  { name: 'Print', slug: 'print' }
]

async function run() {
  await connectDB()
  // Requires the shared workspace to already be imported (same prerequisite
  // as using Categories/Collections in the admin) — run this after that
  // import, not before.
  await writeData(data => {
    const existing = new Set(data.sections.map(row => row.slug))
    const additions = seed
      .filter(row => !existing.has(row.slug))
      .map((row, index) => ({ ...row, status: 'active', order: data.sections.length + index }))
    data.sections.push(...additions)
    return additions
  })
  console.log(`Seeded sections (skipping any slug that already existed).`)
  process.exit(0)
}

run().catch(error => {
  console.error('Seed failed:', error)
  process.exit(1)
})
