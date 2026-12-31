import { settings } from '../operations/services/workspace.js'

export async function requireStorefrontLive(req, res, next) {
  try {
    const value = await settings.get()
    if (value.comingSoon?.enabled) {
      return res.status(503).json({ message: 'Storefront is temporarily unavailable.', code: 'STOREFRONT_COMING_SOON' })
    }
    next()
  } catch (error) { next(error) }
}
