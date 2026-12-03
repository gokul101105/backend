export function slugify(value) {
  return String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

export function uniqueValue(base, taken) {
  let candidate = base
  let suffix = 2
  while (taken.has(candidate)) candidate = base + '-' + suffix++
  return candidate
}
