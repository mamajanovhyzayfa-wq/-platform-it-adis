/**
 * Статический лендинг + прокси к API.
 *
 * Сайт публикуется как статика, поэтому запросы лендинга к /api/* и /uploads/*
 * попадали в обработчик ассетов и возвращали 405 — форма заявки и вход не работали.
 * Теперь Worker сам переправляет их на backend. Адрес API задаётся переменной
 * API_ORIGIN (по умолчанию — боевой сервер).
 */
const DEFAULT_API_ORIGIN = 'http://178.95.255.37.nip.io:4000'

function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/uploads/')
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!isApiPath(url.pathname)) return env.ASSETS.fetch(request)

    const origin = (env.API_ORIGIN || DEFAULT_API_ORIGIN).replace(/\/+$/, '')
    const headers = new Headers(request.headers)
    // Host/Origin относятся к сайту, а не к API: CORS на backend проверяет exact-origin.
    for (const name of ['host', 'origin', 'referer', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cdn-loop']) {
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
    } catch {
      return new Response(
        JSON.stringify({ error: { code: 'API_UNAVAILABLE', message: 'Сервис временно недоступен. Попробуйте ещё раз.' } }),
        { status: 502, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } },
      )
    }

    const responseHeaders = new Headers(upstream.headers)
    // Тело уже распаковано Worker'ом — заголовки исходного сжатия недействительны.
    for (const name of ['content-encoding', 'content-length', 'transfer-encoding']) {
      responseHeaders.delete(name)
    }
    responseHeaders.set('cache-control', 'no-store')

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  },
}
