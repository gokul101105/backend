import FaqItem from '../models/FaqItem.js'
import { checkFields, clean } from '../operations/utils/validate.js'

// FaqEditor.jsx (reused as-is from the old local-storage-backed admin) keys
// every row by a plain `id` string, not Mongo's `_id` — mirror that field
// here instead of touching the component.
const withId = item => ({ ...item.toObject(), id: String(item._id) })

export async function listFaq(req, res, next) {
  try {
    const items = await FaqItem.find().sort({ order: 1, createdAt: 1 })
    res.json(items.map(withId))
  } catch (error) {
    next(error)
  }
}

// FaqEditor.jsx already operates on a whole-array draft with one Save button
// (same contract as PageEditor.jsx) — so this replaces the full set in one
// request (order = array position) instead of per-row create/update/delete.
export async function replaceFaq(req, res, next) {
  try {
    const input = Array.isArray(req.body) ? req.body : []
    const fields = {}
    if (input.length > 200) {
      fields.items = 'A page can have at most 200 FAQ items.'
      checkFields(fields)
    }
    const items = input.map((item, index) => {
      const key = item?.id ?? index
      if (!clean(item?.question)) fields[key + '.question'] = 'Enter a question.'
      if (!clean(item?.answer)) fields[key + '.answer'] = 'Enter an answer.'
      return { question: clean(item?.question), answer: clean(item?.answer), order: index, active: true }
    })
    checkFields(fields)
    await FaqItem.deleteMany({})
    const saved = items.length ? await FaqItem.insertMany(items) : []
    res.json(saved.map(withId))
  } catch (error) {
    next(error)
  }
}
