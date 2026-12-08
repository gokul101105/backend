import Customer from '../models/Customer.js'
import { checkFields, clean } from '../operations/utils/validate.js'

async function ensureCustomer(phone) {
  let customer = await Customer.findOne({ phone })
  if (!customer) customer = await Customer.create({ phone })
  return customer
}

export async function getCustomer(req, res, next) {
  try {
    const phone = clean(req.params.phone)
    checkFields(phone ? {} : { phone: 'A phone number is required.' })
    res.json(await ensureCustomer(phone))
  } catch (error) {
    next(error)
  }
}

export async function updateProfile(req, res, next) {
  try {
    const phone = clean(req.params.phone)
    checkFields(phone ? {} : { phone: 'A phone number is required.' })
    const name = clean(req.body?.name)
    const email = clean(req.body?.email)
    const fields = {}
    if (!name || name.length > 160) fields.name = 'Enter your name.'
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Enter a valid email address.'
    checkFields(fields)
    const customer = await ensureCustomer(phone)
    customer.name = name
    customer.email = email
    await customer.save()
    res.json(customer)
  } catch (error) {
    next(error)
  }
}

// Mirrors the exact validation and upsert-by-id/clear-other-defaults
// semantics storefront/src/services/userService.js's saveAddress already
// has today, just moved server-side.
export async function saveAddress(req, res, next) {
  try {
    const phone = clean(req.params.phone)
    checkFields(phone ? {} : { phone: 'A phone number is required.' })
    const input = req.body ?? {}
    const fields = {}
    if (!clean(input.line1)) fields.line1 = 'Address is required'
    if (!clean(input.city)) fields.city = 'City is required'
    if (!clean(input.state)) fields.state = 'State is required'
    if (!/^\d{6}$/.test(clean(input.pincode))) fields.pincode = 'Enter a valid 6-digit pincode'
    checkFields(fields)

    const customer = await ensureCustomer(phone)
    const id = clean(input.id) || ('a' + Date.now())
    const address = {
      id,
      name: clean(input.name),
      line1: clean(input.line1),
      city: clean(input.city),
      state: clean(input.state),
      pincode: clean(input.pincode),
      isDefault: Boolean(input.isDefault)
    }
    if (address.isDefault) customer.addresses.forEach(existing => { existing.isDefault = false })
    const index = customer.addresses.findIndex(existing => existing.id === id)
    if (index >= 0) customer.addresses[index] = address
    else customer.addresses.push(address)
    await customer.save()
    res.json(customer)
  } catch (error) {
    next(error)
  }
}
