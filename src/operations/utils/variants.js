import { clean, SIZES } from './validate.js'

export const variantStock = variant => SIZES.reduce((sum, size) => sum + variant.stock[size], 0)
export const totalStock = product => product.variants.reduce((sum, variant) => sum + variantStock(variant), 0)
export const productSkus = product => [product.sku, ...product.variants.map(variant => variant.sku)]
export const variantPrice = (product, variant) => variant.priceOverride ?? product.price
export const variantMrp = (product, variant) => variant.mrpOverride ?? product.mrp

export function variantImage(product, variant) {
  return variant.images.find(image => image.url)?.url || product.images.find(image => image.url)?.url || ''
}

export function variantSnapshot(variant) {
  return {
    variantId: variant?.id ?? null,
    color: variant?.color ?? '',
    sku: variant?.sku ?? ''
  }
}

export function migrateVariants(data) {
  data.products = data.products.map(product => {
    const { color, stock, ...rest } = product
    return {
      ...rest,
      variants: product.variants ?? [{
        id: product.id + '-default', color: clean(color) || 'Unspecified', sku: product.sku,
        stock, priceOverride: null, mrpOverride: null, images: []
      }]
    }
  })
  const primary = new Map(data.products.map(product => [product.id, product.variants[0]]))
  const backfill = row => row.variantId ? row : { ...row, ...variantSnapshot(primary.get(row.productId)) }
  data.orders = data.orders.map(order => ({ ...order, items: order.items.map(backfill) }))
  data['inventory-log'] = data['inventory-log'].map(backfill)
  return data
}
