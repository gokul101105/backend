import { Router } from 'express'
import { deleteCategory, listCategories, saveCategory } from '../controllers/categoryController.js'

const router = Router()

router.get('/', listCategories)
router.post('/', saveCategory)
router.delete('/:idOrSlug', deleteCategory)

export default router
