import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * CORS-allowlist: точный APP_ORIGIN и поддомены из APP_ORIGINS.
 * Без этого браузер с *.freebuff.site не получает ACAO и прячет реальную
 * ошибку API за «Не удалось войти».
 */
async function loadOrigins(values: Record<string, string>) {
  vi.resetModules()
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value)
  return import('../src/config/origins.js')
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('isAllowedOrigin', () => {
  it('разрешает основной APP_ORIGIN и его порт', async () => {
    const { isAllowedOrigin } = await loadOrigins({
      APP_ORIGIN: 'https://api.example.com:8443',
      APP_ORIGINS: '',
    })

    expect(isAllowedOrigin('https://api.example.com:8443')).toBe(true)
    expect(isAllowedOrigin('https://api.example.com')).toBe(false)
    expect(isAllowedOrigin('http://api.example.com:8443')).toBe(false)
  })

  it('разрешает поддомены *.freebuff.site и сам домен', async () => {
    const { isAllowedOrigin } = await loadOrigins({
      APP_ORIGIN: 'https://platform-it-adis-nmtovk.freebuff.site',
      APP_ORIGINS: 'https://*.freebuff.site',
    })

    expect(isAllowedOrigin('https://platform-it-adis-nmtovk.freebuff.site')).toBe(true)
    expect(isAllowedOrigin('https://platform-it-adis-nmtovk-preview.freebuff.site')).toBe(true)
    expect(isAllowedOrigin('https://freebuff.site')).toBe(true)
    expect(isAllowedOrigin('http://platform-it-adis-nmtovk.freebuff.site')).toBe(false)
  })

  it('не пропускает чужие домены и похожие суффиксы', async () => {
    const { isAllowedOrigin } = await loadOrigins({
      APP_ORIGIN: 'https://itadis.kg',
      APP_ORIGINS: 'https://*.freebuff.site',
    })

    expect(isAllowedOrigin('https://freebuff.site.evil.com')).toBe(false)
    expect(isAllowedOrigin('https://evil-freebuff.site')).toBe(false)
    expect(isAllowedOrigin('https://itadis.kg.evil.com')).toBe(false)
    expect(isAllowedOrigin('не-url')).toBe(false)
    expect(isAllowedOrigin('')).toBe(false)
  })
})
