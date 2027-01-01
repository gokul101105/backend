import { Router, json } from 'express'
import multer from 'multer'
import { asyncRoute } from '../middleware/adminAuth.js'
import { authError } from '../services/adminAuth.js'
import { adjustStock, adjustVariantStock, categories, collections, inventoryLog, products, reorder, sections } from '../operations/services/catalog.js'
import { designs } from '../operations/services/designs.js'
import { returns } from '../operations/services/returns.js'
import { addOrderNote, cancelOrder, orders, recordSelfDelivery, setEstimatedDelivery, updateOrderStatus } from '../operations/services/workflows.js'
import { exportStorefrontCatalogue, saveCatalogueMedia } from '../operations/services/storefrontCatalogue.js'
import { catalogueMedia, dashboard, importWorkspace, settings, snapshot } from '../operations/services/workspace.js'
import { workspaceReady } from '../operations/services/database.js'
import { createManualOrder, recordOrderPayment } from '../operations/services/manualOrders.js'
import { getArtwork, saveArtwork } from '../operations/services/artwork.js'

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } })
const commands = new Map()
function expose(name, service, methods) {
  for (const method of methods) commands.set(name + '.' + method, service[method])
}
expose('products', products, ['list', 'get', 'create', 'update', 'remove', 'duplicate', 'setStatus'])
for (const [name, service] of Object.entries({ categories, collections, sections, designs })) {
  expose(name, service, ['list', 'get', 'create', 'update', 'remove', 'bulkRemove'])
}
expose('inventoryLog', inventoryLog, ['list'])
expose('orders', orders, ['list', 'get'])
expose('returns', returns, ['list', 'get', 'options', 'eligibleOrders', 'create', 'approve', 'reject', 'receive', 'refund'])
expose('settings', settings, ['get', 'update'])
for (const [name, handler] of Object.entries({
  adjustStock, adjustVariantStock, reorder, cancelOrder, updateOrderStatus, catalogueMedia, dashboard,
  exportStorefrontCatalogue, saveCatalogueMedia, snapshot, recordOrderPayment, recordSelfDelivery, setEstimatedDelivery
})) commands.set(name, handler)

export default function workspaceRoutes({ requireSession, requireReady, requireAdmin, verifyWriteOrigin }) {
  const router = Router()
  router.use(verifyWriteOrigin, requireSession, requireReady)
  router.get('/status', asyncRoute(async (_req, res) => res.json({ ready: await workspaceReady() })))
  router.post('/import', requireAdmin, json({ limit: '12mb' }), asyncRoute(async (req, res) => {
    if (await workspaceReady()) throw authError(409, 'The shared workspace has already been imported.', 'WORKSPACE_ALREADY_IMPORTED')
    res.json(await importWorkspace(req.body?.data, req.body?.confirm === true))
  }))
  router.post('/command', json({ limit: '256kb' }), asyncRoute(async (req, res) => {
    const { command, args = [] } = req.body ?? {}
    if (!Array.isArray(args)) throw authError(400, 'Invalid workspace request.')
    const action = commands.get(command)
    if (!action && command !== 'orders.create' && command !== 'addOrderNote') throw authError(404, 'Workspace operation not found.')
    try {
      const result = command === 'orders.create' ? await createManualOrder(args[0], String(req.adminSession.user._id))
        : command === 'addOrderNote' ? await addOrderNote(args[0], args[1], req.adminSession.user.name)
        : await action(...args)
      res.json(result ?? null)
    } catch (error) {
      if (error.fields || error.constructor === Error) error.status ??= 400
      throw error
    }
  }))
  router.post('/artwork', upload.single('file'), asyncRoute(async (req, res) => {
    if (!await workspaceReady()) throw authError(409, 'Import the shared workspace first.', 'WORKSPACE_IMPORT_REQUIRED')
    res.status(201).json(await saveArtwork(req.file, String(req.adminSession.user._id)))
  }))
  router.get('/artwork/:id', asyncRoute(async (req, res) => {
    const image = await getArtwork(req.params.id, String(req.adminSession.user._id))
    if (!image) throw authError(404, 'Artwork not found.')
    res.set('X-Content-Type-Options', 'nosniff')
    if (req.query.download === '1') res.attachment(image.name)
    res.type(image.mime).send(Buffer.from(image.bytes.value()))
  }))
  return router
}
