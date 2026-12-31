import { Router } from 'express'
import { upload } from '../middleware/upload.js'
import { createCustomRequest, createCustomRequestDraft, downloadCustomRequestDesigns, listCustomRequests } from '../controllers/customRequestController.js'
import { requireStorefrontLive } from '../middleware/storefrontAvailability.js'

// Mounted before the blanket admin-origin write guard (same reasoning as
// /api/orders and /api/contact) so the storefront can submit without an
// admin session; the GET routes (admin inbox + design download) gate
// themselves here directly.
export default function customRequestRoutes(guards) {
  const router = Router()
  router.use((req, res, next) => ['GET'].includes(req.method) ? next() : requireStorefrontLive(req, res, next))
  // Each design side (front/back, plus any customer-added side such as a
  // sleeve) submits its files under a `design_<key>` field name, so the set
  // of field names isn't known upfront — upload.any() accepts them all and
  // the controller regroups req.files by fieldname.
  // Drafts deliberately use a separate handler: they must never require the
  // contact fields that are collected later by the normal checkout flow.
  router.post('/drafts', upload.any(), createCustomRequestDraft)
  // Legacy direct-submit endpoint retained for older clients/admin records.
  router.post('/', upload.any(), createCustomRequest)
  router.get('/', guards.requireSession, guards.requireReady, listCustomRequests)
  router.get('/:id/download', guards.requireSession, guards.requireReady, downloadCustomRequestDesigns)
  return router
}
