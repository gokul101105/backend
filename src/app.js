import express from 'express'
import cors from 'cors'
import heroBannerRoutes from './routes/heroBannerRoutes.js'
import topBarRoutes from './routes/topBarRoutes.js'
import menuRoutes from './routes/menuRoutes.js'
import categoryRoutes from './routes/categoryRoutes.js'
import productRoutes from './routes/productRoutes.js'
import collectionRoutes from './routes/collectionRoutes.js'
import collectionImageRoutes from './routes/collectionImageRoutes.js'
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
import couponRoutes from './routes/couponRoutes.js'
import settingsRoutes from './routes/settingsRoutes.js'
import customerAuthRoutes from './routes/customerAuthRoutes.js'
import customerAdminRoutes from './routes/customerAdminRoutes.js'
import paymentRoutes from './routes/paymentRoutes.js'
import { adminAuthConfig } from './config/adminAuth.js'
import { adminGuards } from './middleware/adminAuth.js'
import { customerAuthConfig } from './config/customerAuth.js'
import { customerGuards } from './middleware/customerAuth.js'
import { serveImage } from './controllers/uploadController.js'
import { getCollectionImage } from './controllers/collectionImageController.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'

const app = express()
const config = adminAuthConfig()
const guards = adminGuards(config)
const customerConfig = customerAuthConfig()
const custGuards = customerGuards(customerConfig)
app.set('trust proxy', config.proxyHops)

app.use((_req, res, next) => {
  res.vary('Origin')
  next()
})
app.use(cors((req, callback) => {
  const origin = req.get('Origin')
  const isAdmin = config.adminOrigins.has(origin)
  const isExplicitPublic = config.publicOrigins.has(origin)
  const isDevLoopback = Boolean(config.devLoopbackPublic && origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
  const isOpenPublic = config.publicOrigins.size === 0
  // Credentials are only ever enabled for an exact, explicitly configured
  // origin (admin or CORS_ORIGIN, plus localhost/127.0.0.1 loopback in
  // local non-production dev) — never for arbitrary origins.
  callback(null, {
    origin: Boolean(origin && (isAdmin || isExplicitPublic || isOpenPublic)),
    credentials: isAdmin || isExplicitPublic || isDevLoopback
  })
}))
app.use('/api/admin/workspace', workspaceRoutes(guards))
app.use(express.json())
// Uploaded images are stored in MongoDB (see services/imageStore.js), not on
// disk — this reads the binary straight out of the database for each request.
app.get('/uploads/:id', serveImage)
// Public collection banner image, same reasoning as /uploads/:id above: no
// admin session exists on the storefront origin, so <img src> must work
// unauthenticated.
app.get('/api/collections/:slug/image', getCollectionImage)

// Public customer-checkout API: mounted before the blanket write-origin
// guard below (same reason /api/admin/workspace is mounted early) so the
// storefront — a different origin from the admin portal — can actually
// place orders here without an admin session. optionalCustomerSession lets
// a logged-in customer's verified phone override anything the body/query
// claims, while guest checkout (no session) is unchanged.
app.use('/api/orders', orderRoutes(custGuards, customerConfig))
app.use('/api', paymentRoutes)

// Public Contact Us submission — same early-mount reasoning as /api/orders;
// the router itself gates its own GET (admin inbox) with guards.requireSession.
app.use('/api/contact', contactRoutes(guards))

// Customer auth: OTP send/verify, Google sign-in, session lifecycle, cart
// merge support. Mounted early for the same reason as /api/orders — the
// storefront origin has no admin session and must reach these without one.
app.use('/api/auth/customer', customerAuthRoutes(customerConfig, custGuards))

// Public customer data (wishlist, recently viewed, profile/addresses, custom
// design uploads) — mounted early for the same cross-origin reason as
// /api/orders. optionalCustomerSession now resolves identity from the
// verified session when present; wishlist requires one (account-synced),
// recently-viewed and legacy phone-based lookups still work for guests.
app.use('/api/wishlist', custGuards.optionalCustomerSession, wishlistRoutes)
app.use('/api/recently-viewed', custGuards.optionalCustomerSession, recentlyViewedRoutes)
app.use('/api/customers', custGuards.requireCustomerSession, customerRoutes)
app.use('/api/custom-requests', customRequestRoutes(guards))

app.use('/api', guards.verifyWriteOrigin)
app.get('/api/health', (req, res) => res.json({ status: 'ok' }))
app.use('/api/admin/auth', adminAuthRoutes(config, guards))
app.use('/api/admin/users', adminUserRoutes(config, guards))
app.use('/api/admin/customers', customerAdminRoutes(guards))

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
app.use('/api/coupons', contentAccess, couponRoutes)
app.use('/api/settings', (req, res, next) => {
  if (req.method === 'GET' && req.query.public === 'true') return next()
  guards.requireSession(req, res, error => error ? next(error) : guards.requireReady(req, res, next))
}, settingsRoutes)
app.use('/api/uploads', guards.requireSession, guards.requireReady, uploadRoutes)
app.use('/api/admin/collections', guards.requireSession, guards.requireReady, collectionImageRoutes)
app.use('/api/hero-banners', heroBannerRoutes)
app.use('/api/topbar', topBarRoutes)
app.use('/api/menu', menuRoutes)
app.use('/api/categories', categoryRoutes)
app.use('/api/uploads', uploadRoutes)

app.use(notFound)
app.use(errorHandler)

export default app
