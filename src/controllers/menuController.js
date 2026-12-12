import MenuItem from '../models/MenuItem.js'

const STRING_FIELDS = ['label', 'link']

function trimStrings(input) {
  const trimmed = { ...input }
  for (const field of STRING_FIELDS) {
    if (typeof trimmed[field] === 'string') trimmed[field] = trimmed[field].trim()
  }
  return trimmed
}

export async function listMenuItems(req, res, next) {
  try {
    const filter = {}
    if (req.query.active === 'true') {
      filter.active = true
      // Public reads (nav/footer vs. the homepage's Section items) are
      // mutually exclusive — the admin's own unfiltered call still sees both.
      filter.section = req.query.section === 'true' ? { $ne: null } : null
    }
    const items = await MenuItem.find(filter).sort({ order: 1, createdAt: 1 })
    res.json(items)
  } catch (error) {
    next(error)
  }
}

export async function removeMenuItemsBySection(req, res, next) {
  try {
    await MenuItem.deleteMany({ section: req.params.sectionId })
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}

export async function saveMenuItem(req, res, next) {
  try {
    const { id, _id, ...rawInput } = req.body
    const existingId = id || _id
    const input = trimStrings(rawInput)

    const item = existingId
      ? await MenuItem.findByIdAndUpdate(existingId, input, { new: true, runValidators: true, upsert: false })
      : await MenuItem.create(input)

    if (!item) {
      const error = new Error('Menu item not found.')
      error.status = 404
      throw error
    }

    res.status(existingId ? 200 : 201).json(item)
  } catch (error) {
    next(error)
  }
}
