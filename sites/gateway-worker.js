/**
 * Отдельный шлюз к API ITadis.
 *
 * Зачем отдельный сервис: кнопка «Publish» в Freebuff пересобирает лендинг и
 * перезаписывает его воркер заглушкой `env.ASSETS.fetch`, из-за чего прокси
 * /api внутри лендинга пропадал и вход отвечал 405. Этот шлюз публикуется
 * один раз и живёт отдельно, поэтому сборка лендинга его не затрагивает.
 *
 * Адрес API задаётся переменной API_ORIGIN (по умолчанию — боевой сервер).
 * CORS шлюз выставляет сам: боевой backend пока отдаёт ACAO=http://localhost:8081
 * (на сервере не применён APP_ORIGINS), из-за чего браузер лендинга блокировал
 * кросс-доменные ответы. Запросы лендинга авторизуются Bearer-токеном, куки не
 * используются, поэтому шлюз разрешает только те origin, что перечислены в
 * ALLOWED_ORIGIN_SUFFIXES, и никогда не включает allow-credentials.
 */
// Адрес боевого API. Голый IP воркер использовать не может: Cloudflare
// отвечает на такой upstream `403 error code: 1003` (direct IP access not
// allowed), поэтому берём домен nip.io, который резолвится в тот же
// 178.95.255.37. Порт 4000 открыт наружу и отвечает напрямую.
const DEFAULT_API_ORIGIN = 'http://178.95.255.37.nip.io:4000'

// Разрешённые источники лендинга: свой домен Freebuff и локальная разработка.
const ALLOWED_ORIGIN_SUFFIXES = ['.freebuff.site']
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/

function allowedOrigin(request) {
  const origin = request.headers.get('Origin')
  if (!origin) return null
  let host
  try {
    host = new URL(origin).hostname
  } catch {
    return null
  }
  if (LOCAL_ORIGIN.test(origin)) return origin
  if (ALLOWED_ORIGIN_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))) {
    return origin
  }
  return null
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/' || url.pathname === '/healthz') {
      return json({ service: 'itadis-api-gateway', status: 'ok' })
    }

    const origin = (env.API_ORIGIN || DEFAULT_API_ORIGIN).replace(/\/+$/, '')
    const corsOrigin = allowedOrigin(request)

    // Preflight обсуживается здесь: backend отвечает на него чужим ACAO.
    if (request.method.toUpperCase() === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(corsOrigin, request) })
    }

    const headers = new Headers(request.headers)
    // Host относится к шлюзу, а не к API; остальное (Origin, Authorization,
    // Content-Type, Cookie) должно дойти до backend без изменений.
    for (const name of ['host', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cdn-loop']) {
      headers.delete(name)
    }

    const method = request.method.toUpperCase()
    const hasBody = method !== 'GET' && method !== 'HEAD'

    let upstream
    try {
      upstream = await fetch(origin + url.pathname + url.search, {
        method,
        headers,
        body: hasBody ? request.body : undefined,
        redirect: 'manual',
      })
    } catch (error) {
      console.error('[gateway] upstream error', origin, error?.message ?? error)
      return json(
        { error: { code: 'API_UNAVAILABLE', message: 'Сервис временно недоступен. Попробуйте ещё раз.' } },
        502,
      )
    }

    const responseHeaders = new Headers(upstream.headers)
    // Тело уже распаковано и не имеет исходной длины.
    for (const name of ['content-encoding', 'content-length', 'transfer-encoding']) {
      responseHeaders.delete(name)
    }
    // CORS backend'а заменяем своим (см. заголовок файла).
    for (const name of [...responseHeaders.keys()]) {
      if (name.startsWith('access-control-')) responseHeaders.delete(name)
    }
    for (const [name, value] of Object.entries(corsHeaders(corsOrigin, request))) {
      responseHeaders.set(name, value)
    }
    responseHeaders.set('cache-control', 'no-store')

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  },
}

function corsHeaders(corsOrigin, request) {
  if (!corsOrigin) return { vary: 'Origin' }
  const headers = {
    'access-control-allow-origin': corsOrigin,
    vary: 'Origin',
    'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE',
    'access-control-allow-headers':
      request.headers.get('Access-Control-Request-Headers') ?? 'content-type,authorization',
    'access-control-max-age': '600',
  }
  return headers
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
