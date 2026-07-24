import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ApiError } from './lib/api'
import { iniciarTema } from './lib/tema'
import './index.css'
import App from './App'

// Tema claro/escuro ANTES de renderizar — evita o "flash" claro em quem
// escolheu escuro, e vale nas telas fora do Layout (login, páginas públicas).
iniciarTema()

// Com as páginas em lazy loading, um DEPLOY troca os nomes dos chunks — quem
// estiver com o app aberto na hora falharia ao navegar pra uma tela ainda não
// baixada (import() de um arquivo que não existe mais). O Vite avisa por este
// evento; recarregar pega o index novo e resolve sozinho.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  window.location.reload()
})

// React Query dá a fluidez do Multa Control: ao voltar numa tela, os dados
// aparecem NA HORA (do cache) e só então são revalidados em segundo plano —
// sem o "flash" de skeleton a cada navegação.
const queryClient = new QueryClient({
  // Qualquer ação (salvar, enviar, marcar…) que falhar vira um toast amigável,
  // num lugar só — as telas não precisam repetir o tratamento de erro.
  mutationCache: new MutationCache({
    onError: (erro) => {
      const mensagem =
        erro instanceof ApiError ? erro.message : 'Algo deu errado. Tente de novo.'
      toast.error(mensagem)
    },
  }),
  defaultOptions: {
    queries: {
      // O banco D1 fica nos EUA: cada revalidação é uma viagem de rede cara pra
      // quem está no Brasil. 2 min de staleTime evita rebuscar a cada troca de
      // aba (e o refetchOnWindowFocus só dispara depois desse prazo). A revisita
      // continua instantânea porque o cache antigo aparece NA HORA
      // (placeholderData); toda ação (salvar/enviar) invalida o que precisa, então
      // o dado nunca fica velho de verdade.
      staleTime: 1000 * 60 * 2,
      // Cache sobrevive 1h sem uso: revisitas continuam instantâneas
      gcTime: 1000 * 60 * 60,
      retry: 1,
      refetchOnWindowFocus: true,
      // Mantém os dados anteriores enquanto busca os novos (sem tela vazia)
      placeholderData: (anterior: unknown) => anterior,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
