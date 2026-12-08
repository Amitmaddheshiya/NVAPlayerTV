import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Listen on all interfaces — the QR activation page must be reachable
    // from phones on the same LAN (e.g. http://192.168.1.9:5173/activate).
    host: true,
  },
})
