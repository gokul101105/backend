import Category from '../models/Category.js'

const STRING_FIELDS = ['name', 'slug', 'imageUrl']

function trimStrings(input) {
  const trimmed = { ...input }
  for (const field of STRING_FIELDS) {
    if (typeof trimmed[field] === 'string') trimmed[field] = trimmed[field].trim()
  }
  return trimmed
}

export async function listCategories(req, res, next) {
  try {
    const filter = {}
    if (req.query.active === 'true') filter.active = true
    const categories = await Category.find(filter).sort({ order: 1, createdAt: 1 })
    res.json(categories)
  } catch (error) {
    next(error)
  }
}

// Accepts either the Mongo _id or the category's slug — admin screens that
// only know the slug (e.g. the catalogue's own category list) can delete
// without first resolving an _id.
export async function deleteCategory(req, res, next) {
  try {
    const { idOrSlug } = req.params
    const filter = idOrSlug.match(/^[0-9a-f]{24}$/i) ? { _id: idOrSlug } : { slug: idOrSlug }
    const category = await Category.findOneAndDelete(filter)
    if (!category) {
      const error = new Error('Category not found.')
      error.status = 404
      throw error
    }
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}

export async function saveCategory(req, res, next) {
  try {
    const { id, _id, ...rawInput } = req.body
    const existingId = id || _id
    const input = trimStrings(rawInput)

    const category = existingId
      ? await Category.findByIdAndUpdate(existingId, input, { new: true, runValidators: true, upsert: false })
      : await Category.create(input)

    if (!category) {
      const error = new Error('Category not found.')
      error.status = 404
      throw error
    }

    res.status(existingId ? 200 : 201).json(category)
  } catch (error) {
    next(error)
  }
}
