import { Router } from 'express'
import { listMenuItems, saveMenuItem } from '../controllers/menuController.js'

const router = Router()

router.get('/', listMenuItems)
router.post('/', saveMenuItem)

export default router
