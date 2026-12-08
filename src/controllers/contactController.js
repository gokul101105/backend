import ContactMessage from '../models/ContactMessage.js'
import { checkFields, clean } from '../operations/utils/validate.js'

export async function createMessage(req, res, next) {
  try {
    const name = clean(req.body?.name)
    const email = clean(req.body?.email)
    const message = clean(req.body?.message)
    checkFields({
      ...(!name || name.length > 160 ? { name: 'Enter your name.' } : {}),
      ...(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { email: 'Enter a valid email address.' } : {}),
      ...(!message || message.length > 4000 ? { message: 'Enter a message up to 4,000 characters.' } : {}),
    })
    const saved = await ContactMessage.create({ name, email, message })
    res.status(201).json(saved)
  } catch (error) {
    next(error)
  }
}

export async function listMessages(req, res, next) {
  try {
    const messages = await ContactMessage.find().sort({ createdAt: -1 })
    res.json(messages)
  } catch (error) {
    next(error)
  }
}
