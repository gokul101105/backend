import ProductIdList from '../models/ProductIdList.js'
import { checkFields, clean } from '../operations/utils/validate.js'
import { authError } from '../services/customerAuth.js'

const MAX_RECENTLY_VIEWED = 8

// Wishlist/recently-viewed identity now prefers the verified session phone
// (req.customer, set by optionalCustomerSession) over whatever phone the
// client claims in the query/body — closing the trust gap app.js used to
// document. Recently-viewed still falls back to a client-supplied phone so
// guests (no session) keep working, matching existing guest-browsing
// behavior; wishlist is account-synced per spec and requires a session.

async function getProductIds(phone, kind) {
  const doc = await ProductIdList.findOne({ phone, kind })
  return doc?.productIds ?? []
}

export function listFor(kind) {
  return async (req, res, next) => {
    try {
      const phone = req.customer?.phone || clean(req.query.phone)
      if (!phone) return res.json([])
      res.json(await getProductIds(phone, kind))
    } catch (error) {
      next(error)
    }
  }
}

export async function replaceWishlist(req, res, next) {
  try {
    const phone = req.customer?.phone
    if (!phone) throw authError(401, 'Sign in to manage your wishlist.', 'SIGN_IN_REQUIRED')
    const productIds = Array.isArray(req.body?.productIds) ? req.body.productIds.map(String) : []
    await ProductIdList.findOneAndUpdate({ phone, kind: 'wishlist' }, { productIds }, { upsert: true })
    res.json(productIds)
  } catch (error) {
    next(error)
  }
}

export async function addRecentlyViewed(req, res, next) {
  try {
    const phone = req.customer?.phone || clean(req.body?.phone)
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
