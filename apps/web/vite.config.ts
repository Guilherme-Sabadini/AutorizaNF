import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
  },
  build: {
    rollupOptions: {
      output: {
        // Vendor React num chunk próprio e estável: só muda quando as libs
        // sobem de versão, então o navegador o mantém em cache entre deploys
        // (as páginas mudam com frequência; o React, quase nunca). Forma de
        // função porque o rolldown (Vite 8) não aceita o formato de objeto.
        manualChunks(id: string) {
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(id)) {
            return 'react'
          }
        },
      },
    },
  },
})
