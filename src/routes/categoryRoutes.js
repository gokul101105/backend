import { Router } from 'express'
import { listCategories, saveCategory } from '../controllers/categoryController.js'

const router = Router()

router.get('/', listCategories)
router.post('/', saveCategory)

export default router
