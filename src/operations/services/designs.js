import { collectionService, findRecord, writeData } from './database.js'
import { checkFields, clean, imageUrlAllowed, makeId } from '../utils/validate.js'

export const designs = collectionService('designs', 'id', (_data, input, current) => {
  const name = clean(input.name)
  const imageUrl = clean(input.imageUrl)
  const images = Array.isArray(input.images) ? input.images.filter(image => image?.url) : (current?.images ?? [])
  const fields = {}
  if (!name) fields.name = 'Enter a design name.'
  if (!imageUrlAllowed(imageUrl)) fields.imageUrl = 'Enter a valid image URL.'
  else if (!imageUrl) fields.imageUrl = 'Upload a design image.'
  checkFields(fields)

  return {
    id: current?.id ?? makeId('design'),
    name,
    description: clean(input.description),
    imageUrl,
    images
  }
}, (data, design) => {
  if (data.products.some(product => product.designId === design.id)) {
    throw new Error('Remove this print design from its linked products before deleting it.')
  }
})

designs.bulkRemove = ids => writeData(data => {
  const selected = ids.map(id => findRecord(data.designs, 'id', id))
  if (selected.some(design => data.products.some(product => product.designId === design.id))) {
    throw new Error('Remove linked print designs from their products before deleting them.')
  }
  data.designs = data.designs.filter(design => !ids.includes(design.id))
  return selected
})
