export function notFound(req, res) {
  res.status(404).json({ message: `Route ${req.method} ${req.originalUrl} not found.` })
}

export function errorHandler(err, req, res, _next) {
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
  console.error(err)
  res.status(err.status || 500).json({ message: err.message || 'Something went wrong.' })
}
