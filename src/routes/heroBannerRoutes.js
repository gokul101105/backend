import { Router } from 'express'
import { listHeroBanners, saveHeroBanner } from '../controllers/heroBannerController.js'

const router = Router()

router.get('/', listHeroBanners)
router.post('/', saveHeroBanner)

export default router
