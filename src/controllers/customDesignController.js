import CustomDesignRequest from '../models/CustomDesignRequest.js'
import { saveImage } from '../services/imageStore.js'
import { checkFields, clean } from '../operations/utils/validate.js'

const MAX_SIDES = 6
const MAX_FILES_PER_SIDE = 5
const FIELD_PATTERN = /^design_([a-zA-Z0-9_-]{1,64})$/

// The storefront can't know its field names upfront (a customer may add
// "sides" like a sleeve or pocket beyond front/back), so every file rides in
// under `design_<key>` and upload.any() takes whatever arrives; `sidesMeta`
// (a small JSON array of {key,label}) is what turns that flat file list back
// into an ordered, labelled set of sides.
export async function createCustomDesignRequest(req, res, next) {
  try {
    const name = clean(req.body?.name)
    const phone = clean(req.body?.phone)

    let sidesMeta
    try {
      sidesMeta = JSON.parse(req.body?.sidesMeta || '[]')
    } catch {
      sidesMeta = []
    }
    if (!Array.isArray(sidesMeta)) sidesMeta = []
    sidesMeta = sidesMeta
      .filter((s) => s && typeof s.key === 'string' && typeof s.label === 'string')
      .slice(0, MAX_SIDES)

    const filesByKey = new Map()
    for (const file of req.files ?? []) {
      const match = FIELD_PATTERN.exec(file.fieldname)
      if (!match) continue
      const key = match[1]
      const list = filesByKey.get(key) ?? []
      if (list.length < MAX_FILES_PER_SIDE) list.push(file)
      filesByKey.set(key, list)
    }

    const totalFiles = sidesMeta.reduce((sum, s) => sum + (filesByKey.get(s.key)?.length ?? 0), 0)
    checkFields({
      ...(name ? {} : { name: 'Enter your name.' }),
      ...(phone ? {} : { phone: 'Enter a phone number.' }),
      ...(totalFiles ? {} : { design: 'Upload at least one design to continue.' })
    })

    const sides = await Promise.all(
      sidesMeta.map(async (s) => {
        const files = filesByKey.get(s.key) ?? []
        const imageUrls = await Promise.all(files.map((f) => saveImage(f).then((id) => `/uploads/${id}`)))
        return { key: clean(s.key), label: clean(s.label), imageUrls }
      })
    )

    const saved = await CustomDesignRequest.create({
      name,
      phone,
      category: clean(req.body?.category),
      size: clean(req.body?.size),
      color: clean(req.body?.color),
      qty: Number(req.body?.qty) || 1,
      placement: clean(req.body?.placement),
      sides
    })
    res.status(201).json(saved)
  } catch (error) {
    next(error)
  }
}

export async function listCustomDesignRequests(req, res, next) {
  try {
    const requests = await CustomDesignRequest.find().sort({ createdAt: -1 })
    res.json(requests)
  } catch (error) {
    next(error)
  }
}
