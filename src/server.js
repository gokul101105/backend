import './config/env.js'
import app from './app.js'
import { initArtwork } from './operations/services/artwork.js'
import { connectDB } from './config/db.js'
import { initAdminAuth } from './services/adminAuth.js'
import { initCustomerAuth } from './services/customerAuth.js'

const port = process.env.PORT || 4000

async function start() {
  await connectDB()
  await initArtwork()
  await initAdminAuth()
  await initCustomerAuth()
  app.listen(port, () => console.log(`API listening on http://localhost:${port}`))
}

start().catch(error => {
  console.error('Failed to start server:', error)
  process.exit(1)
})
