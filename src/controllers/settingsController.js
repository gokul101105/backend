import { settings } from '../operations/services/workspace.js'

export async function getSettings(req, res, next) {
  try {
    const value = await settings.get()
    if (req.query.public === 'true') {
      const { storeName, email, phone, address, shippingFee, freeShippingThreshold, comingSoon } = value
      return res.json({ storeName, email, phone, address, shippingFee, freeShippingThreshold, comingSoon })
    }
    res.json(value)
  } catch (error) { next(error) }
}

export async function updateSettings(req, res, next) {
  try {
    res.json(await settings.update(req.body ?? {}))
  } catch (error) { next(error) }
}
