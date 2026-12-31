import multer from 'multer'

const imageExtensions = new Map([['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp']])

// Memory storage — the file's bytes land in req.file.buffer rather than on
// local disk, so the controller can hand them straight to imageStore.js to
// be saved into MongoDB.
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 20 },
  fileFilter: (req, file, cb) => {
    if (!imageExtensions.has(file.mimetype)) return cb(new Error('Only JPG, PNG, or WEBP images are allowed.'))
    cb(null, true)
  }
})

