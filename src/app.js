import express from 'express'
import cors from 'cors'
import heroBannerRoutes from './routes/heroBannerRoutes.js'
import topBarRoutes from './routes/topBarRoutes.js'
import menuRoutes from './routes/menuRoutes.js'
import categoryRoutes from './routes/categoryRoutes.js'
import productRoutes from './routes/productRoutes.js'
import collectionRoutes from './routes/collectionRoutes.js'
import uploadRoutes from './routes/uploadRoutes.js'
import adminAuthRoutes from './routes/adminAuthRoutes.js'
import adminUserRoutes from './routes/adminUserRoutes.js'
import workspaceRoutes from './routes/workspaceRoutes.js'
import orderRoutes from './routes/orderRoutes.js'
import pageRoutes from './routes/pageRoutes.js'
import faqRoutes from './routes/faqRoutes.js'
import contactRoutes from './routes/contactRoutes.js'
import wishlistRoutes from './routes/wishlistRoutes.js'
import recentlyViewedRoutes from './routes/recentlyViewedRoutes.js'
import customerRoutes from './routes/customerRoutes.js'
import customRequestRoutes from './routes/customRequestRoutes.js'
import customizationRoutes from './routes/customizationRoutes.js'
import { adminAuthConfig } from './config/adminAuth.js'
import { adminGuards } from './middleware/adminAuth.js'
import { serveImage } from './controllers/uploadController.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'

const app = express()
const config = adminAuthConfig()
const guards = adminGuards(config)
app.set('trust proxy', config.proxyHops)

app.use((_req, res, next) => {
  res.vary('Origin')
  next()
})
app.use(cors((req, callback) => {
  const origin = req.get('Origin')
  const isAdmin = config.adminOrigins.has(origin)
  const isPublic = config.publicOrigins.size === 0 || config.publicOrigins.has(origin)
  callback(null, { origin: Boolean(origin && (isAdmin || isPublic)), credentials: isAdmin })
}))
app.use('/api/admin/workspace', workspaceRoutes(guards))
app.use(express.json())
// Uploaded images are stored in MongoDB (see services/imageStore.js), not on
// disk — this reads the binary straight out of the database for each request.
app.get('/uploads/:id', serveImage)

// Public customer-checkout API: mounted before the blanket write-origin
// guard below (same reason /api/admin/workspace is mounted early) so the
// storefront — a different origin from the admin portal — can actually
// place orders here without an admin session.
app.use('/api/orders', orderRoutes)

// Public Contact Us submission — same early-mount reasoning as /api/orders;
// the router itself gates its own GET (admin inbox) with guards.requireSession.
app.use('/api/contact', contactRoutes(guards))

// Public customer data (wishlist, recently viewed, profile/addresses, custom
// design uploads) — same early-mount reasoning: these are all written by the
// storefront, trusting whatever phone the client's own fake-OTP login has,
// same trust level /api/orders already uses. No real customer auth exists
// yet (see prior discussion on that gap).
app.use('/api/wishlist', wishlistRoutes)
app.use('/api/recently-viewed', recentlyViewedRoutes)
app.use('/api/customers', customerRoutes)
app.use('/api/custom-requests', customRequestRoutes(guards))

app.use('/api', guards.verifyWriteOrigin)
app.get('/api/health', (req, res) => res.json({ status: 'ok' }))
app.use('/api/admin/auth', adminAuthRoutes(config, guards))
app.use('/api/admin/users', adminUserRoutes(guards))

function contentAccess(req, res, next) {
  if (['GET', 'HEAD'].includes(req.method) && req.query.active === 'true') return next()
  guards.requireSession(req, res, error => {
    if (error) return next(error)
    guards.requireReady(req, res, next)
  })
}

app.use('/api/hero-banners', contentAccess, heroBannerRoutes)
app.use('/api/topbar', contentAccess, topBarRoutes)
app.use('/api/menu', contentAccess, menuRoutes)
app.use('/api/products', contentAccess, productRoutes)
app.use('/api/categories', contentAccess, categoryRoutes)
app.use('/api/collections', contentAccess, collectionRoutes)
app.use('/api/pages', contentAccess, pageRoutes)
app.use('/api/faq', contentAccess, faqRoutes)
app.use('/api/custom-options', contentAccess, customizationRoutes)
app.use('/api/uploads', guards.requireSession, guards.requireReady, uploadRoutes)
app.use('/api/hero-banners', heroBannerRoutes)
app.use('/api/topbar', topBarRoutes)
app.use('/api/menu', menuRoutes)
app.use('/api/categories', categoryRoutes)
app.use('/api/uploads', uploadRoutes)

app.use(notFound)
app.use(errorHandler)

export default app
