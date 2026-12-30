import { checkFields, clean } from '../operations/utils/validate.js'
import { readData, writeData } from '../operations/services/database.js'

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(clean(value)) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

function prepareCoupon(data, input, current) {
  const code = clean(input.code).toUpperCase()
  const type = clean(input.type)
  const start = clean(input.start)
  const end = clean(input.end)
  const percent = type === 'percent' ? Number(input.percent) : null
  const amount = type === 'flat' ? Number(input.amount) : null
  const minOrder = Number(input.minOrder)
  const limit = Number(input.limit)
  const fields = {}
  if (!/^[A-Z0-9]+$/.test(code)) fields.code = 'Use letters and numbers only.'
  else if (data.coupons.some(row => row.code === code && row.code !== current?.code)) fields.code = 'This code is already in use.'
  if (!['percent', 'flat'].includes(type)) fields.type = 'Choose a discount type.'
  if (type === 'percent' && (!Number.isFinite(percent) || percent < 1 || percent > 90)) fields.percent = 'Enter a percentage from 1 to 90.'
  if (type === 'flat' && (!Number.isFinite(amount) || amount <= 0)) fields.amount = 'Enter an amount above zero.'
  if (!Number.isFinite(minOrder) || minOrder < 0) fields.minOrder = 'Enter zero or a positive amount.'
  if (!validDate(start)) fields.start = 'Enter a start date.'
  if (!validDate(end)) fields.end = 'Enter an end date.'
  else if (validDate(start) && end < start) fields.end = 'End date cannot be before the start date.'
  if (!Number.isSafeInteger(limit) || limit < 1) fields.limit = 'Enter a whole usage limit above zero.'
  checkFields(fields)
  return { code, type, percent, amount, minOrder, start, end, limit, active: Boolean(input.active), used: Number(current?.used) || 0 }
}

function isCurrentlyValid(coupon, today = new Date().toISOString().slice(0, 10)) {
  return coupon.active && coupon.start <= today && coupon.end >= today && (Number(coupon.used) || 0) < coupon.limit
}

export async function listCoupons(req, res, next) {
  try {
    const rows = await readData(data => data.coupons)
    const code = clean(req.query.code).toUpperCase()
    const activeOnly = req.query.active === 'true'
    res.json(rows.filter(row => !code || row.code === code).filter(row => !activeOnly || isCurrentlyValid(row)).sort((a, b) => a.code.localeCompare(b.code)))
  } catch (error) { next(error) }
}

export async function createCoupon(req, res, next) {
  try {
    const saved = await writeData(data => {
      const row = prepareCoupon(data, req.body ?? {})
      data.coupons.push(row)
      return row
    })
    res.status(201).json(saved)
  } catch (error) { next(error) }
}

export async function updateCoupon(req, res, next) {
  try {
    const saved = await writeData(data => {
      const code = clean(req.params.code).toUpperCase()
      const current = data.coupons.find(row => row.code === code)
      if (!current) { const error = new Error('Coupon not found.'); error.status = 404; throw error }
      const nextCoupon = prepareCoupon(data, { ...current, ...(req.body ?? {}) }, current)
      const index = data.coupons.indexOf(current)
      data.coupons[index] = nextCoupon
      return nextCoupon
    })
    res.json(saved)
  } catch (error) { next(error) }
}

export async function deleteCoupon(req, res, next) {
  try {
    await writeData(data => {
      const code = clean(req.params.code).toUpperCase()
      const before = data.coupons.length
      data.coupons = data.coupons.filter(row => row.code !== code)
      if (data.coupons.length === before) { const error = new Error('Coupon not found.'); error.status = 404; throw error }
    })
    res.status(204).end()
  } catch (error) { next(error) }
}
