import express from 'express'
import cors from 'cors'
import heroBannerRoutes from './routes/heroBannerRoutes.js'
import topBarRoutes from './routes/topBarRoutes.js'
import menuRoutes from './routes/menuRoutes.js'
import categoryRoutes from './routes/categoryRoutes.js'
import uploadRoutes from './routes/uploadRoutes.js'
import { uploadsDir } from './middleware/upload.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'

const app = express()
const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean)

app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : true }))
app.use(express.json())
app.use('/uploads', express.static(uploadsDir))

app.get('/api/health', (req, res) => res.json({ status: 'ok' }))
app.use('/api/hero-banners', heroBannerRoutes)
app.use('/api/topbar', topBarRoutes)
app.use('/api/menu', menuRoutes)
app.use('/api/categories', categoryRoutes)
app.use('/api/uploads', uploadRoutes)

app.use(notFound)
app.use(errorHandler)

export default app
