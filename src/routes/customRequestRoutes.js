import { Router } from 'express'
import { upload } from '../middleware/upload.js'
import { createCustomRequest, createCustomRequestDraft, downloadCustomRequestDesigns, listCustomRequests } from '../controllers/customRequestController.js'

// Mounted before the blanket admin-origin write guard (same reasoning as
// /api/orders and /api/contact) so the storefront can submit without an
// admin session; the GET routes (admin inbox + design download) gate
// themselves here directly.
export default function customRequestRoutes(guards) {
  const router = Router()
  // Each design side (front/back, plus any customer-added side such as a
  // sleeve) submits its files under a `design_<key>` field name, so the set
  // of field names isn't known upfront — upload.any() accepts them all and
  // the controller regroups req.files by fieldname.
  router.post('/', upload.any(), createCustomRequest)
  router.post('/drafts', upload.any(), createCustomRequestDraft)
  router.get('/', guards.requireSession, guards.requireReady, listCustomRequests)
  router.get('/:id/download', guards.requireSession, guards.requireReady, downloadCustomRequestDesigns)
  return router
}
