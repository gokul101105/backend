import { productSkus } from './variants.js'
import { slugify, uniqueValue } from './slug.js'

export function suggestVariantSku(base, color, first, taken) {
  if (!base || !color) return ''
  if (first && !taken.has(base)) return base
  const suffix = slugify(color).toUpperCase() || 'COLOUR'
  return uniqueValue(base + '-' + suffix, taken)
}

export function nextProductSku(prefix, products) {
  if (!prefix) return ''
  const stem = prefix + '-'
  let latest = 0n
  for (const value of products.flatMap(productSkus)) {
    const sku = value.toUpperCase()
    if (!sku.startsWith(stem)) continue
    const suffix = sku.slice(stem.length)
    if (/^[0-9]+$/.test(suffix)) {
      const sequence = BigInt(suffix)
      if (sequence > latest) latest = sequence
    }
  }
  return stem + String(latest + 1n).padStart(3, '0')
}
