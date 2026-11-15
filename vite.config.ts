import { defineConfig } from 'vite';
export default defineConfig({
  server: { port: 5179, strictPort: true },
  build: { rollupOptions: { input: { main: 'index.html', freeform: 'freeform.html', stamps: 'stamps.html' } } },
});
