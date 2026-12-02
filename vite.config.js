import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // В разработке лендинг ходит в API по тому же origin (/api), а Vite
    // проксирует запросы на локальный backend. В продакшене это делает
    // reverse-proxy (Caddy/nginx); адрес можно переопределить через VITE_API_URL.
    proxy: {
      '/api': { target: 'http://127.0.0.1:4102', changeOrigin: true },
      '/uploads': { target: 'http://127.0.0.1:4102', changeOrigin: true },
    },
  },
})
