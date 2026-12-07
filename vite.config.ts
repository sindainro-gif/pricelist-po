import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // penanda versi di menu samping, untuk memastikan browser sudah memuat versi terbaru
  define: { __VERSI__: JSON.stringify(new Date().toISOString().slice(0, 16).replace("T", " ")) },
})
