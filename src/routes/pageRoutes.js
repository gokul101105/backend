import { Router } from 'express'
import { listPages, savePages } from '../controllers/pageController.js'

const router = Router()

router.get('/', listPages)
router.put('/', savePages)

export default router
