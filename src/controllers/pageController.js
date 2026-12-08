import Page from '../models/Page.js'
import { checkFields, clean } from '../operations/utils/validate.js'

const DEFAULT_PAGES = [
  { slug: 'about', title: 'About' },
  { slug: 'shipping', title: 'Shipping' },
  { slug: 'returns', title: 'Returns' },
  { slug: 'privacy', title: 'Privacy' },
  { slug: 'terms', title: 'Terms' },
]

// Pages are a fixed, admin-editable set (no add/delete in the UI) — this
// idempotently creates any that are missing so a fresh database needs no
// separate manual seed step before the admin's Pages tab can show them.
async function ensureSeeded() {
  await Page.bulkWrite(DEFAULT_PAGES.map(page => ({
    updateOne: { filter: { slug: page.slug }, update: { $setOnInsert: { ...page, body: '' } }, upsert: true }
  })), { ordered: false })
}

export async function listPages(req, res, next) {
  try {
    await ensureSeeded()
    const pages = await Page.find().sort({ slug: 1 })
    res.json(pages)
  } catch (error) {
    next(error)
  }
}

export async function savePages(req, res, next) {
  try {
    const input = Array.isArray(req.body) ? req.body : []
    const bySlug = new Map(input.map(page => [page?.slug, page]))
    const fields = {}
    for (const { slug } of DEFAULT_PAGES) {
      if (!clean(bySlug.get(slug)?.title)) fields[slug + '.title'] = 'Enter a page title.'
    }
    checkFields(fields)
    await Page.bulkWrite(DEFAULT_PAGES.map(({ slug }) => {
      const page = bySlug.get(slug)
      return {
        updateOne: {
          filter: { slug },
          update: { title: clean(page.title), body: String(page.body ?? '') },
          upsert: true
        }
      }
    }))
    const pages = await Page.find().sort({ slug: 1 })
    res.json(pages)
  } catch (error) {
    next(error)
  }
}
