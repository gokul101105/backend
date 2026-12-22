import { Router } from 'express'
import { upload } from '../middleware/upload.js'
import { deleteCollectionImage, uploadCollectionImage } from '../controllers/collectionImageController.js'

const router = Router()

router.post('/:slug/image', upload.single('file'), uploadCollectionImage)
router.put('/:slug/image', upload.single('file'), uploadCollectionImage)
router.delete('/:slug/image', deleteCollectionImage)

export default router
