import { readData, writeData } from './database.js'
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

export const exportStorefrontCatalogue = () => readData(data => {
  const displayRows = kind => [...data[kind]].sort((a, b) => a.order - b.order).map(row => {
    const url = storefrontImageUrl(data.content[catalogueMediaKeys[kind]][row.slug]?.imageUrl ?? '')
    const base = { slug: row.slug, name: row.name, order: row.order, status: row.status,
      imageUrl: catalogueImageAllowed(url) ? url : '' }
    return kind === 'categories' ? base : { ...base, description: row.description, productIds: row.productIds }
  })
  return { version: 1, categories: displayRows('categories'), collections: displayRows('collections') }
})
