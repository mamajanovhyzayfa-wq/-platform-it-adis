import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // Сборка кладёт скомпилированные тесты в dist — их не запускаем повторно.
    exclude: ['**/node_modules/**', '**/dist/**'],
    // Тесты не должны зависеть от переменных окружения машины (например, PORT=0 от внешних инструментов).
    env: {
      NODE_ENV: 'test',
      PORT: '4000',
      // Каталог вложений не должен появляться в репозитории при импорте роутов.
      UPLOADS_DIR: '/tmp/itadis-test-uploads',
    },
  },
})
