import { defineConfig } from 'vite'

// Keep all local fonts on the app origin so the CSP needs no data font exception.
export default defineConfig({build:{assetsInlineLimit:0}})
