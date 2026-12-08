import { Router } from 'express'
import { listFor, replaceWishlist } from '../controllers/productIdListController.js'

const router = Router()

router.get('/', listFor('wishlist'))
router.put('/', replaceWishlist)

export default router
