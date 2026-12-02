import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readSync, closeSync, unlinkSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import { badRequest, payloadTooLarge } from '../../lib/errors.js'
import { requireAuth } from '../../middleware/auth.js'

/**
 * Загрузка вложений: фото и документы для чата и решений домашних заданий.
 *
 * Файлы складываются в локальный каталог `UPLOADS_DIR` и отдаются статически по `/uploads`.
 * Для нескольких инстансов или Serverless этот каталог нужно заменить на объектное
 * хранилище (S3/R2), интерфейс ответа при этом не меняется.
 */

export const uploadsDir = resolve(process.env.UPLOADS_DIR ?? 'uploads')
if (!existsSync(uploadsDir)) mkdirSync(uploadsDir, { recursive: true })

const MAX_SIZE_BYTES = 10 * 1024 * 1024

/** Разрешённые типы: изображения, PDF, офисные документы и архивы с кодом. */
const allowedMimeTypes = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/heic', '.heic'],
  ['image/gif', '.gif'],
  ['application/pdf', '.pdf'],
  ['text/plain', '.txt'],
  ['text/markdown', '.md'],
  ['application/zip', '.zip'],
  ['application/x-zip-compressed', '.zip'],
  ['application/msword', '.doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/vnd.ms-excel', '.xls'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx'],
])

/**
 * Проверка содержимого файла по сигнатуре.
 *
 * Клиентский Content-Type можно подделать, поэтому для форматов с известной
 * сигнатурой файл обязан ей соответствовать — иначе он удаляется и не попадает
 * в общий каталог /uploads.
 */
const signatures: Array<{ mime: RegExp; test: (head: Buffer) => boolean }> = [
  { mime: /^image\/jpeg$/, test: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
  { mime: /^image\/png$/, test: (h) => h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: /^image\/gif$/, test: (h) => h.subarray(0, 4).toString('latin1') === 'GIF8' },
  {
    mime: /^image\/webp$/,
    test: (h) => h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  { mime: /^image\/heic$/, test: (h) => h.subarray(4, 8).toString('latin1') === 'ftyp' },
  { mime: /^application\/pdf$/, test: (h) => h.subarray(0, 5).toString('latin1') === '%PDF-' },
  {
    mime: /^(application\/zip|application\/x-zip-compressed|application\/vnd\.openxmlformats-officedocument\..+|application\/vnd\.ms-(excel|powerpoint))$/,
    test: (h) => h.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) || h.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])),
  },
  {
    mime: /^(application\/msword|application\/vnd\.ms-excel)$/,
    test: (h) => h.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
  },
]

/** Совпадает ли содержимое файла с заявленным типом (текстовые форматы не проверяются). */
export function matchesDeclaredType(path: string, mimetype: string): boolean {
  const rule = signatures.find((item) => item.mime.test(mimetype))
  if (!rule) return true

  const head = Buffer.alloc(16)
  const fd = openSync(path, 'r')
  try {
    const read = readSync(fd, head, 0, head.length, 0)
    return rule.test(head.subarray(0, read))
  } finally {
    closeSync(fd)
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, uploadsDir),
  filename: (_req, file, callback) => {
    const extension = allowedMimeTypes.get(file.mimetype) ?? (extname(file.originalname).toLowerCase() || '.bin')
    callback(null, `${randomUUID()}${extension}`)
  },
})

const upload = multer({
  storage,
  limits: { fileSize: MAX_SIZE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      callback(badRequest(`Тип файла не поддерживается: ${file.mimetype}`))
      return
    }
    callback(null, true)
  },
})

export const uploadsRouter = Router()

uploadsRouter.post('/', requireAuth, (req, res, next) => {
  upload.single('file')(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        next(payloadTooLarge('Файл больше 10 МБ'))
        return
      }
      next(badRequest(`Не удалось принять файл: ${error.code}`))
      return
    }
    if (error) {
      next(error)
      return
    }

    if (!req.file) {
      next(badRequest('Файл не передан: ожидается поле file'))
      return
    }

    if (!matchesDeclaredType(req.file.path, req.file.mimetype)) {
      unlinkSync(req.file.path)
      next(badRequest('Содержимое файла не соответствует его типу'))
      return
    }

    const origin = `${req.protocol}://${req.get('host')}`
    res.status(201).json({
      name: req.file.originalname.slice(0, 255),
      url: `${origin}/uploads/${req.file.filename}`,
      mimeType: req.file.mimetype,
      size: req.file.size,
      isImage: req.file.mimetype.startsWith('image/'),
    })
  })
})
