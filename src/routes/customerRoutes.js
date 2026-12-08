import { Router } from 'express'
import { getCustomer, saveAddress, updateProfile } from '../controllers/customerController.js'

const router = Router()

router.get('/:phone', getCustomer)
router.put('/:phone/profile', updateProfile)
router.put('/:phone/addresses', saveAddress)

export default router
