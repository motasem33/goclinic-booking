import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev server on port 5173. /api is proxied to the ASP.NET Core API so the
// frontend can call relative /api/... URLs in development without CORS issues.
// In production set VITE_API_URL to the real API base URL instead.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      // Screenshot thumbnails served by the API under /uploads/...
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 5173,
  },
})
