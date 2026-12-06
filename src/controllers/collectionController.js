import { listPublicCollections } from '../operations/services/storefrontCatalogue.js'

export async function listCollections(req, res, next) {
  try {
    const rows = await listPublicCollections(req.query.active === 'true')
    res.json(rows)
  } catch (error) { next(error) }
}
