import { Router } from 'express'
import { listTopBarMessages, saveTopBarMessage } from '../controllers/topBarController.js'

const router = Router()

router.get('/', listTopBarMessages)
router.post('/', saveTopBarMessage)

export default router
