import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In local dev, /api is proxied to the Python backend.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
