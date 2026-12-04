import { products } from '../operations/services/catalog.js'

function notFound() {
  const error = new Error('Product not found.')
  error.status = 404
  return error
}

export async function listProducts(req, res, next) {
  try {
    let all = await products.list()
    if (req.query.active === 'true') all = all.filter(product => product.status === 'published')
    res.json(all)
  } catch (error) { next(error) }
}

// Looks up by either the workspace `id` (admin editing by id) or `slug`
// (storefront reading by slug) — the two never collide in format.
export async function getProduct(req, res, next) {
  try {
    const all = await products.list()
    const product = all.find(item => item.id === req.params.idOrSlug || item.slug === req.params.idOrSlug)
    if (!product || (req.query.active === 'true' && product.status !== 'published')) throw notFound()
    res.json(product)
  } catch (error) { next(error) }
}

export async function createProduct(req, res, next) {
  try {
    res.status(201).json(await products.create(req.body))
  } catch (error) { next(error) }
}

// Body shape: { changes: {...fields...}, options: { expectedStock, removedVariantIds, variantOrder } }
// — mirrors products.update's existing (id, changes, options) signature exactly.
export async function updateProduct(req, res, next) {
  try {
    res.json(await products.update(req.params.id, req.body.changes, req.body.options))
  } catch (error) { next(error) }
}

export async function deleteProduct(req, res, next) {
  try {
    await products.remove(req.params.id)
    res.status(204).end()
  } catch (error) { next(error) }
}
