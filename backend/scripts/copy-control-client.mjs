// Prisma генерирует control-клиент в src/generated/control (JS + .d.ts), а tsc
// копирует в dist только скомпилированные .ts. Скрипт переносит клиент в dist,
// чтобы `node dist/src/main.js` находил его по тому же относительному пути.
import { cp, mkdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const backendDir = dirname(dirname(fileURLToPath(import.meta.url)))
const source = join(backendDir, 'src', 'generated', 'control')
const target = join(backendDir, 'dist', 'src', 'generated', 'control')

if (!existsSync(source)) {
  console.error('Нет src/generated/control: выполните npm run prisma:generate:control')
  process.exit(1)
}

await rm(target, { recursive: true, force: true })
await mkdir(dirname(target), { recursive: true })
await cp(source, target, { recursive: true })
console.log('control-клиент скопирован в dist')
