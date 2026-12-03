export class FieldError extends Error {
  constructor(fields) {
    super(Object.values(fields)[0] || 'Check the highlighted fields.')
    this.fields = fields
  }
}

export function checkFields(fields) {
  if (Object.keys(fields).length) throw new FieldError(fields)
}

export const clean = value => String(value ?? '').trim()
export const numeric = value => clean(value) !== '' && Number.isFinite(Number(value))
export const whole = value => numeric(value) && Number.isSafeInteger(Number(value))
export const SIZES = ['S', 'M', 'L', 'XL']
export const isLow = (units, limit) => units >= 1 && units <= limit

export function imageUrlAllowed(value) {
  return !value || /^\/(?![\/\\])/.test(value) || /^https?:\/\/[^\s]+$/i.test(value)
}

export function makeId(prefix) {
  const crypto = globalThis.crypto
  const suffix = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('')
  return prefix + '-' + suffix
}
