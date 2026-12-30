export function notFound(req, res) {
  res.status(404).json({ message: `Route ${req.method} ${req.originalUrl} not found.` })
}

export function errorHandler(err, req, res, _next) {
  if (err?.code === 11000) {
    const field = Object.keys(err.keyPattern ?? err.keyValue ?? {})[0] ?? null
    const message = field === 'slug'
      ? 'This slug is already in use.'
      : field === 'email'
        ? 'This email address is already in use.'
        : 'This value is already in use.'
    return res.status(409).json({
      message,
      code: 'DUPLICATE_KEY',
      ...(field ? { fields: { [field]: message } } : {})
    })
  }
  if (err.name === 'ValidationError') {
    const fields = Object.fromEntries(Object.entries(err.errors).map(([key, value]) => [key, value.message]))
    return res.status(400).json({ message: 'Check the highlighted fields.', fields })
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ message: 'That record id is not valid.' })
  }
  if (err.name === 'MulterError' || /^Only JPG, PNG/.test(err.message)) {
    return res.status(400).json({ message: err.message })
  }
  // FieldError (validation) and plain `new Error('...')` throws from the
  // operations layer carry no .status of their own — the workspace RPC
  // dispatcher defaults them to 400 the same way; REST routes need the same
  // rule so a validation failure (e.g. a slug collision) reports 400 with
  // field messages instead of falling through to a generic 500.
  if (err.fields || err.constructor === Error) err.status ??= 400
  if (err.status >= 400 && err.status < 500) {
    if (err.retryAfterMs) res.set('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)))
    return res.status(err.status).json({
      message: err.message,
      code: err.code,
      fields: err.fields,
      ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {})
    })
  }
  if (err.status >= 500 && err.status < 600 && typeof err.code === 'string') {
    console.error(req.method, req.originalUrl, err.status, err.code)
    return res.status(err.status).json({ message: err.message, code: err.code })
  }
  console.error(err.name, err.code ?? '')
  res.status(500).json({ message: 'Something went wrong. Please try again.' })
}
