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
          // Recharts (gráficos da área Custo) + o d3 que ele traz junto: chunk
          // separado pra a tela Custo não rebaixar 400 kB a cada deploy, e pra
          // quem nunca abre Custo nunca baixar gráfico nenhum.
          if (
            /node_modules\/(recharts|d3-|victory-|internmap|delaunator|robust-predicates|decimal\.js-light|fast-equals|eventemitter3)/.test(
              id,
            )
          ) {
            return 'graficos'
          }
        },
      },
    },
  },
})
