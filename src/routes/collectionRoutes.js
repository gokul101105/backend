import { Router } from 'express'
import { listCollections } from '../controllers/collectionController.js'

const router = Router()

router.get('/', listCollections)

export default router
