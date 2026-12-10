import { defineConfig } from 'vite'

export default defineConfig(({ command, mode }) => ({
  define: {
    __SAGARA_DEMO__: command === 'serve' && mode === 'demo',
  },
  server: {
    proxy: {
      '/simulator': {
        target: 'http://127.0.0.1:8787',
        rewrite: (path) => path.replace(/^\/simulator/, ''),
      },
    },
  },
}))
