import { Router } from 'express'
import { createCoupon, deleteCoupon, listCoupons, updateCoupon } from '../controllers/couponController.js'

const router = Router()
router.get('/', listCoupons)
router.post('/', createCoupon)
router.put('/:code', updateCoupon)
router.delete('/:code', deleteCoupon)
export default router
