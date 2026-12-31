import { Router } from 'express'
import { upload } from '../middleware/upload.js'
import { deleteCustomizationImage, deleteCustomizationOption, deleteCustomizationPreviewImage, listCustomizationOptions, saveCustomizationOption, uploadCustomizationImage, uploadCustomizationPreviewImage } from '../controllers/customizationController.js'

const router = Router()
router.get('/', listCustomizationOptions)
router.post('/:categorySlug/image', upload.single('file'), uploadCustomizationImage)
router.put('/:categorySlug/image', upload.single('file'), uploadCustomizationImage)
router.delete('/:categorySlug/image', deleteCustomizationImage)
router.post('/:categorySlug/preview/:color/:side', upload.single('file'), uploadCustomizationPreviewImage)
router.put('/:categorySlug/preview/:color/:side', upload.single('file'), uploadCustomizationPreviewImage)
router.delete('/:categorySlug/preview/:color/:side', deleteCustomizationPreviewImage)
router.put('/:categorySlug', saveCustomizationOption)
router.delete('/:categorySlug', deleteCustomizationOption)
export default router
