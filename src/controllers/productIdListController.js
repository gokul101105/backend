import ProductIdList from '../models/ProductIdList.js'
import { checkFields, clean } from '../operations/utils/validate.js'

const MAX_RECENTLY_VIEWED = 8

async function getProductIds(phone, kind) {
  const doc = await ProductIdList.findOne({ phone, kind })
  return doc?.productIds ?? []
}

export function listFor(kind) {
  return async (req, res, next) => {
    try {
      const phone = clean(req.query.phone)
      if (!phone) return res.json([])
      res.json(await getProductIds(phone, kind))
    } catch (error) {
      next(error)
    }
  }
}

export async function replaceWishlist(req, res, next) {
  try {
    const phone = clean(req.body?.phone)
    checkFields(phone ? {} : { phone: 'A phone number is required.' })
    const productIds = Array.isArray(req.body?.productIds) ? req.body.productIds.map(String) : []
    await ProductIdList.findOneAndUpdate({ phone, kind: 'wishlist' }, { productIds }, { upsert: true })
    res.json(productIds)
  } catch (error) {
    next(error)
  }
}

export async function addRecentlyViewed(req, res, next) {
  try {
    const phone = clean(req.body?.phone)
    const productId = clean(req.body?.productId)
    checkFields({
      ...(phone ? {} : { phone: 'A phone number is required.' }),
      ...(productId ? {} : { productId: 'A product id is required.' })
    })
    const existing = await getProductIds(phone, 'recently-viewed')
    const productIds = [productId, ...existing.filter(id => id !== productId)].slice(0, MAX_RECENTLY_VIEWED)
    await ProductIdList.findOneAndUpdate({ phone, kind: 'recently-viewed' }, { productIds }, { upsert: true })
    res.json(productIds)
  } catch (error) {
    next(error)
  }
}
