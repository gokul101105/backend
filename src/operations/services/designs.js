import { collectionService } from './database.js'
import { checkFields, clean, imageUrlAllowed, makeId } from '../utils/validate.js'

export const designs = collectionService('designs', 'id', (_data, input, current) => {
  const name = clean(input.name)
  const imageUrl = clean(input.imageUrl)
  const imageFileName = clean(input.imageFileName)
  const fields = {}
  if (!name) fields.name = 'Enter a design name.'
  if (!imageUrlAllowed(imageUrl)) fields.imageUrl = 'Enter a valid image URL.'
  else if (!imageUrl && !imageFileName) fields.imageUrl = 'Enter an image URL or choose a JPG or PNG file.'
  else if (imageFileName && !/\.(jpe?g|png)$/i.test(imageFileName)) fields.imageUrl = 'Choose a JPG or PNG file.'
  checkFields(fields)

  return {
    id: current?.id ?? makeId('design'),
    name,
    description: clean(input.description),
    imageUrl,
    imageFileName
  }
}, (data, design) => {
  if (data.products.some(product => product.designId === design.id)) {
    throw new Error('Remove this print design from its linked products before deleting it.')
  }
})
