import { findRecord, readData, writeData } from './database.js'
import { catalogueImageAllowed, catalogueMediaKeys, storefrontImageUrl } from '../utils/catalogueImages.js'
import { checkFields, clean } from '../utils/validate.js'

export const saveCatalogueMedia = (kind, changes) => writeData(data => {
  if (!Object.hasOwn(catalogueMediaKeys, kind)) throw new Error('Choose categories or collections.')
  const key = catalogueMediaKeys[kind]
  const fields = {}
  const slugs = new Set(data[kind].map(item => item.slug))
  const edits = Object.entries(changes).map(([slug, image]) => {
    const imageUrl = storefrontImageUrl(clean(image.imageUrl))
    if (!slugs.has(slug)) fields[slug] = 'This catalogue entry was removed. Reload to see the latest list.'
    else if (!catalogueImageAllowed(imageUrl)) fields[slug] = 'Enter an HTTPS URL or a bundled storefront path.'
    return [slug, { imageUrl, imageFileName: clean(image.imageFileName) }]
  })
  checkFields(fields)
  data.content[key] = { ...data.content[key], ...Object.fromEntries(edits) }
  return data.content[key]
})

function displayRows(data, kind) {
  return [...data[kind]].sort((a, b) => a.order - b.order).map(row => {
    const media = data.content[catalogueMediaKeys[kind]][row.slug]
    // An uploaded, byte-backed image (see imageStore.js) takes priority over
    // a legacy hand-typed URL — the dedicated image route resolves the id
    // behind this path at request time, so there's nothing stale to clean up
    // here if the bytes are later replaced or deleted.
    const url = kind === 'collections' && media?.imageId
      ? `/api/collections/${row.slug}/image`
      : storefrontImageUrl(media?.imageUrl ?? '')
    const base = { slug: row.slug, name: row.name, order: row.order, status: row.status,
      imageUrl: catalogueImageAllowed(url) ? url : '' }
    return kind === 'categories' ? base : { ...base, description: row.description, productIds: row.productIds }
  })
}

export const exportStorefrontCatalogue = () => readData(data => (
  { version: 1, categories: displayRows(data, 'categories'), collections: displayRows(data, 'collections') }
))

// Public, storefront-facing read of collections — merges each collection's
// core record with its storefront banner image (stored separately in
// content.collectionMedia), same shape exportStorefrontCatalogue already
// produces, just live instead of a manual export snapshot.
export const listPublicCollections = activeOnly => readData(data => {
  const rows = displayRows(data, 'collections')
  return activeOnly ? rows.filter(row => row.status === 'active') : rows
})

// Collection image CRUD (bytes live in the uploaded_images Mongo collection,
// see services/imageStore.js — this just tracks which image id belongs to
// which collection slug, alongside the existing imageUrl/imageFileName
// fields the generic saveCatalogueMedia RPC still owns).
export const setCollectionImage = (slug, imageId) => writeData(data => {
  findRecord(data.collections, 'slug', slug)
  const key = catalogueMediaKeys.collections
  const previous = data.content[key][slug]
  data.content[key] = { ...data.content[key], [slug]: { imageUrl: '', imageFileName: '', imageId } }
  return { previousImageId: previous?.imageId || null }
})

export const clearCollectionImage = slug => writeData(data => {
  findRecord(data.collections, 'slug', slug)
  const key = catalogueMediaKeys.collections
  const previous = data.content[key][slug]
  data.content[key] = { ...data.content[key], [slug]: { imageUrl: '', imageFileName: '', imageId: '' } }
  return { previousImageId: previous?.imageId || null }
})

export const getCollectionImageId = slug => readData(data => data.content[catalogueMediaKeys.collections][slug]?.imageId || null)
