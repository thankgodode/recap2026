import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const exportOrigin = loadEnv(mode, '.', 'VITE_').VITE_EXPORT_API_ORIGIN?.trim()
  if (exportOrigin && new URL(exportOrigin).origin !== exportOrigin.replace(/\/$/, '')) {
    throw new Error('VITE_EXPORT_API_ORIGIN must be a site origin without a path or credentials.')
  }
  if (exportOrigin && !exportOrigin.startsWith('https://')) {
    throw new Error('VITE_EXPORT_API_ORIGIN must use HTTPS.')
  }

  return {
    plugins: [react()],
    build: mode === 'backend' ? {
      outDir: 'dist-backend',
      rollupOptions: { input: ['index.html', 'background-renderer.html'] },
    } : undefined,
  }
})
