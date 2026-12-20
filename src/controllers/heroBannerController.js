import HeroBanner from '../models/HeroBanner.js'

const STRING_FIELDS = ['link', 'imageUrl', 'imageUrlMobile', 'buttonLabel', 'buttonPosition', 'buttonColor']

function trimStrings(input) {
  const trimmed = { ...input }
  for (const field of STRING_FIELDS) {
    if (typeof trimmed[field] === 'string') trimmed[field] = trimmed[field].trim()
  }
  return trimmed
}

function readInput(req) {
  const { id, _id, createdAt, updatedAt, __v, ...rawInput } = req.body
  return trimStrings(rawInput)
}

function missing() {
  const error = new Error('Hero banner not found.')
  error.status = 404
  return error
}

export async function listHeroBanners(req, res, next) {
  try {
    const filter = {}
    if (req.query.active === 'true') filter.active = true
    const banners = await HeroBanner.find(filter).sort({ createdAt: 1 })
    res.json(banners)
  } catch (error) {
    next(error)
  }
}

export async function getHeroBanner(req, res, next) {
  try {
    const banner = await HeroBanner.findById(req.params.id)
    if (!banner) throw missing()
    res.json(banner)
  } catch (error) {
    next(error)
  }
}

export async function createHeroBanner(req, res, next) {
  try {
    const banner = await HeroBanner.create(readInput(req))
    res.status(201).json(banner)
  } catch (error) {
    next(error)
  }
}

export async function updateHeroBanner(req, res, next) {
  try {
    const banner = await HeroBanner.findByIdAndUpdate(req.params.id, readInput(req), {
      new: true, runValidators: true, upsert: false
    })
    if (!banner) throw missing()
    res.json(banner)
  } catch (error) {
    next(error)
  }
}

export async function deleteHeroBanner(req, res, next) {
  try {
    const banner = await HeroBanner.findByIdAndDelete(req.params.id)
    if (!banner) throw missing()
    res.status(204).end()
  } catch (error) {
    next(error)
  }
}
