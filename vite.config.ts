import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  // Relative asset paths ('./assets/...') so the same build works from a web
  // root, a sub-path, file:// and inside Android WebView / APK wrappers.
  base: './',
  plugins: [react()],
  server: { host: '0.0.0.0', port: 5173, allowedHosts: true },
  preview: { host: '0.0.0.0', port: 5173, allowedHosts: true },
  build: { target: 'es2020', cssCodeSplit: true, reportCompressedSize: false }
})
