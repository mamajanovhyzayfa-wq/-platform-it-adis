import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { matchesDeclaredType } from '../src/modules/uploads/uploads.routes.js'

const dir = mkdtempSync(join(tmpdir(), 'itadis-uploads-'))
let counter = 0

function file(bytes: Buffer | string): string {
  const path = join(dir, `f${counter++}`)
  writeFileSync(path, bytes)
  return path
}

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('проверка содержимого загрузок', () => {
  it('принимает настоящий PNG', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')])
    expect(matchesDeclaredType(file(png), 'image/png')).toBe(true)
  })

  it('отклоняет HTML, выданный за PNG', () => {
    expect(matchesDeclaredType(file('<script>alert(1)</script>'), 'image/png')).toBe(false)
  })

  it('отклоняет текст, выданный за JPEG или PDF', () => {
    const text = file('просто текст')
    expect(matchesDeclaredType(text, 'image/jpeg')).toBe(false)
    expect(matchesDeclaredType(text, 'application/pdf')).toBe(false)
  })

  it('принимает PDF и ZIP по сигнатуре', () => {
    expect(matchesDeclaredType(file('%PDF-1.7\n...'), 'application/pdf')).toBe(true)
    expect(matchesDeclaredType(file(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])), 'application/zip')).toBe(true)
  })

  it('не ограничивает текстовые форматы сигнатурой', () => {
    expect(matchesDeclaredType(file('# заметка'), 'text/markdown')).toBe(true)
  })
})
