import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // `pnpm dev` proxies API calls to a local `tango serve`, so the browser sees
  // one origin and no CORS setup is needed. Override with TANGO_SERVER.
  const tangoServer = env.TANGO_SERVER || 'http://localhost:8002'
  const proxy = { target: tangoServer, changeOrigin: true }

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': path.resolve(import.meta.dirname, './src') },
    },
    build: {
      // `tango serve` embeds this build from public/ui/. The default "assets"
      // directory would shadow the /assets/* client routes there.
      assetsDir: 'static',
    },
    server: {
      proxy: {
        '/tango': proxy,
        '/server-info': proxy,
        '/health': proxy,
      },
    },
  }
})
