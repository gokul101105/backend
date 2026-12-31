import mongoose from 'mongoose'
import { isDeepStrictEqual } from 'node:util'

const identities = {
  products: 'id', categories: 'slug', collections: 'slug', sections: 'slug', designs: 'id', orders: 'orderId', returns: 'id', 'inventory-log': 'id', coupons: 'code'
}
const controlId = 'workspace'
const collection = () => mongoose.connection.db.collection('operational_records')
const conflict = (message, code) => Object.assign(new Error(message), { status: 409, code })

async function load(session) {
  const rows = await collection().find({}, { session }).sort({ position: 1, _id: 1 }).toArray()
  const data = {}
  for (const key of Object.keys(identities)) data[key] = []
  const control = rows.find(record => record._id === controlId)
  for (const record of rows) {
    if (Object.hasOwn(identities, record.type)) data[record.type].push(record.value)
    else if (['settings', 'content'].includes(record.type)) data[record.type] = record.value
  }
  return { data, ready: Boolean(control?.ready) }
}

function flatten(data) {
  const records = new Map()
  for (const [type, key] of Object.entries(identities)) {
    for (const [position, value] of (data[type] ?? []).entries()) {
      records.set(type + ':' + value[key], { type, position, value })
    }
  }
  for (const type of ['settings', 'content']) if (data[type]) records.set(type, { type, value: data[type] })
  return records
}

async function persist(before, after, session) {
  const changes = []
  for (const [_id, record] of after) {
    if (!isDeepStrictEqual(before.get(_id), record)) {
      changes.push({ replaceOne: { filter: { _id }, replacement: { _id, ...record }, upsert: true } })
    }
  }
  for (const _id of before.keys()) if (!after.has(_id)) changes.push({ deleteOne: { filter: { _id } } })
  if (changes.length) await collection().bulkWrite(changes, { session })
}

export const workspaceReady = async () => Boolean((await collection().findOne({ _id: controlId }))?.ready)
const needsImport = () => conflict('Import the shared workspace in Settings before using orders or inventory.', 'WORKSPACE_IMPORT_REQUIRED')

export async function readData(select) {
  const { data, ready } = await load()
  if (!ready) throw needsImport()
  return select(data)
}

async function change(mutate, importing) {
  try {
    await collection().updateOne({ _id: controlId }, { $setOnInsert: { ready: false, revision: 0 } }, { upsert: true })
  } catch (error) {
    if (error.code !== 11000) throw error
  }
  return mongoose.connection.transaction(async session => {
    await collection().updateOne({ _id: controlId }, { $inc: { revision: 1 } }, { session })
    const { data, ready } = await load(session)
    if (importing && ready) throw conflict('This shared workspace has already been imported.', 'WORKSPACE_ALREADY_IMPORTED')
    if (!importing && !ready) throw needsImport()
    const before = flatten(structuredClone(data))
    const value = await mutate(data, session)
    await persist(before, flatten(data), session)
    if (importing) await collection().updateOne({ _id: controlId }, { $set: { ready: true } }, { session })
    return value
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } })
}

export const writeData = mutate => change(mutate, false)
export const importData = data => change(draft => { Object.assign(draft, data) }, true)

export function findRecord(rows, key, id) {
  const row = rows.find(record => record[key] === id)
  if (!row) throw Object.assign(new Error('This record could not be found.'), { status: 404 })
  return row
}

export function collectionService(name, key, prepare, beforeRemove) {
  return {
    list: () => readData(data => data[name]),
    get: id => readData(data => data[name].find(row => row[key] === id) ?? null),
    create: input => writeData(data => {
      const row = prepare(data, input)
      if (!row[key] || data[name].some(record => record[key] === row[key])) {
        throw conflict('This record already exists or has an invalid identifier.')
      }
      data[name].push(row)
      return row
    }),
    update: (id, input) => writeData(data => {
      const current = findRecord(data[name], key, id)
      const next = prepare(data, { ...current, ...input }, current)
      Object.assign(current, next)
      return current
    }),
    remove: id => writeData(data => {
      const row = findRecord(data[name], key, id)
      beforeRemove?.(data, row)
      data[name] = data[name].filter(record => record !== row)
      return row
    })
  }
}
