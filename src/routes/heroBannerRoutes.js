import { Router } from 'express'
import {
  createHeroBanner, deleteHeroBanner, getHeroBanner, listHeroBanners, updateHeroBanner
} from '../controllers/heroBannerController.js'

const router = Router()

router.get('/', listHeroBanners)
router.post('/', createHeroBanner)
router.get('/:id', getHeroBanner)
router.put('/:id', updateHeroBanner)
router.delete('/:id', deleteHeroBanner)

export default router
