import { imageUrlAllowed } from './validate.js'

export const catalogueMediaKeys = { categories: 'categoryMedia', collections: 'collectionMedia' }

const sharedImages = [
  'categories/oversized.webp', 'categories/regular.webp', 'categories/hoodies.webp',
  'categories/jerseys.webp', 'banners/hero.webp', 'banners/print-edit.webp'
]
const demoPaths = new Set(sharedImages)

export function storefrontImageUrl(url) {
  return url.startsWith('/demo/') && demoPaths.has(url.slice(6)) ? '/images/' + url.slice(6) : url
}

export function cataloguePreviewUrl(url) {
  return url.startsWith('/images/') && demoPaths.has(url.slice(8)) ? '/demo/' + url.slice(8) : url
}

export function catalogueImageAllowed(url) {
  return imageUrlAllowed(url) && (!url || url.startsWith('/') || /^https:\/\//i.test(url))
}

export function migrateCatalogueMedia(data) {
  for (const [kind, key] of Object.entries(catalogueMediaKeys)) {
    const media = data.content[key] ?? {}
    const moved = []
    data[kind] = data[kind].map(({ imageUrl, imageFileName, ...row }) => {
      if ((imageUrl || imageFileName) && !Object.hasOwn(media, row.slug)) {
        moved.push([row.slug, { imageUrl: storefrontImageUrl(imageUrl ?? ''), imageFileName: imageFileName ?? '' }])
      }
      return { status: 'active', ...row }
    })
    data.content[key] = { ...Object.fromEntries(moved), ...media }
  }
  return data
}
