import { Router } from 'express'
import { createMessage, listMessages } from '../controllers/contactController.js'

// Mounted before the blanket admin-origin write guard (same reason
// /api/orders is) so the storefront — a different origin from the admin
// portal — can submit a message without an admin session. Reading the
// inbox is still admin-only, applied here directly since this router sits
// outside the app-wide contentAccess/verifyWriteOrigin chain.
export default function contactRoutes(guards) {
  const router = Router()
  router.post('/', createMessage)
  router.get('/', guards.requireSession, guards.requireReady, listMessages)
  return router
}
