import { Router } from 'express'
import { listMenuItems, removeMenuItemsBySection, saveMenuItem } from '../controllers/menuController.js'

const router = Router()

router.get('/', listMenuItems)
router.post('/', saveMenuItem)
router.delete('/section/:sectionId', removeMenuItemsBySection)

export default router
