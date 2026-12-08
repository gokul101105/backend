import { Router } from 'express'
import { listFaq, replaceFaq } from '../controllers/faqController.js'

const router = Router()

router.get('/', listFaq)
router.put('/', replaceFaq)

export default router
