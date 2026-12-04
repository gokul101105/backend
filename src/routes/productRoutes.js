import { Router } from 'express'
import {
  createProduct, deleteProduct, getProduct, listProducts, updateProduct
} from '../controllers/productController.js'

const router = Router()

router.get('/', listProducts)
router.post('/', createProduct)
router.get('/:idOrSlug', getProduct)
router.put('/:id', updateProduct)
router.delete('/:id', deleteProduct)

export default router
