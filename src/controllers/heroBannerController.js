import HeroBanner from '../models/HeroBanner.js'

const STRING_FIELDS = ['eyebrow', 'title', 'text', 'link', 'imageUrl', 'imageUrlMobile']

function trimStrings(input) {
  const trimmed = { ...input }
  for (const field of STRING_FIELDS) {
    if (typeof trimmed[field] === 'string') trimmed[field] = trimmed[field].trim()
  }
  return trimmed
}

export async function listHeroBanners(req, res, next) {
  try {
    const filter = {}
    if (req.query.active === 'true') filter.active = true
    const banners = await HeroBanner.find(filter).sort({ order: 1, createdAt: 1 })
    res.json(banners)
  } catch (error) {
    next(error)
  }
}

export async function saveHeroBanner(req, res, next) {
  try {
    const { id, _id, ...rawInput } = req.body
    const existingId = id || _id
    const input = trimStrings(rawInput)

    const banner = existingId
      ? await HeroBanner.findByIdAndUpdate(existingId, input, { new: true, runValidators: true, upsert: false })
      : await HeroBanner.create(input)

    if (!banner) {
      const error = new Error('Hero banner not found.')
      error.status = 404
      throw error
    }

    res.status(existingId ? 200 : 201).json(banner)
  } catch (error) {
    next(error)
  }
}
