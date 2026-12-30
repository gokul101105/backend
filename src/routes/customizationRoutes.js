import { Router } from 'express'
import { upload } from '../middleware/upload.js'
import { deleteCustomizationImage, deleteCustomizationOption, listCustomizationOptions, saveCustomizationOption, uploadCustomizationImage } from '../controllers/customizationController.js'

const router = Router()
router.get('/', listCustomizationOptions)
router.post('/:categorySlug/image', upload.single('file'), uploadCustomizationImage)
router.put('/:categorySlug/image', upload.single('file'), uploadCustomizationImage)
router.delete('/:categorySlug/image', deleteCustomizationImage)
router.put('/:categorySlug', saveCustomizationOption)
router.delete('/:categorySlug', deleteCustomizationOption)
export default router
