import { Router } from 'express'
import { upload } from '../middleware/upload.js'
import { createCustomDesignRequest, listCustomDesignRequests } from '../controllers/customDesignController.js'

// Mounted before the blanket admin-origin write guard (same reasoning as
// /api/orders and /api/contact) so the storefront can submit without an
// admin session; the GET (admin inbox) gates itself here directly.
export default function customDesignRoutes(guards) {
  const router = Router()
  // Each design side (front/back, plus any customer-added side such as a
  // sleeve) submits its files under a `design_<key>` field name, so the set
  // of field names isn't known upfront — upload.any() accepts them all and
  // the controller regroups req.files by fieldname.
  router.post('/', upload.any(), createCustomDesignRequest)
  router.get('/', guards.requireSession, guards.requireReady, listCustomDesignRequests)
  return router
}
