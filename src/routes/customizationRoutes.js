import { Router } from 'express'
import { deleteCustomizationOption, listCustomizationOptions, saveCustomizationOption } from '../controllers/customizationController.js'

const router = Router()
router.get('/', listCustomizationOptions)
router.put('/:categorySlug', saveCustomizationOption)
router.delete('/:categorySlug', deleteCustomizationOption)
export default router
