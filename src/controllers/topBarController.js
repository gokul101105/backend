import TopBarMessage from '../models/TopBarMessage.js'

export async function listTopBarMessages(req, res, next) {
  try {
    const filter = {}
    if (req.query.active === 'true') filter.active = true
    const messages = await TopBarMessage.find(filter).sort({ order: 1, createdAt: 1 })
    res.json(messages)
  } catch (error) {
    next(error)
  }
}

export async function saveTopBarMessage(req, res, next) {
  try {
    const { id, _id, ...rawInput } = req.body
    const existingId = id || _id
    const input = { ...rawInput }
    if (typeof input.text === 'string') input.text = input.text.trim()

    const message = existingId
      ? await TopBarMessage.findByIdAndUpdate(existingId, input, { new: true, runValidators: true, upsert: false })
      : await TopBarMessage.create(input)

    if (!message) {
      const error = new Error('Top bar message not found.')
      error.status = 404
      throw error
    }

    res.status(existingId ? 200 : 201).json(message)
  } catch (error) {
    next(error)
  }
}
