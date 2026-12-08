import { Router } from 'express'
import { listFor, addRecentlyViewed } from '../controllers/productIdListController.js'

const router = Router()

router.get('/', listFor('recently-viewed'))
router.post('/', addRecentlyViewed)

export default router
