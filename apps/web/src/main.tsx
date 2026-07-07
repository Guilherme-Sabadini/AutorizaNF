import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ApiError } from './lib/api'
import './index.css'
import App from './App'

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
      // Dados ficam "frescos" por 5 min: revisitar a tela é instantâneo
      staleTime: 1000 * 60 * 5,
      // Cache sobrevive 1h sem uso: revisitas continuam instantâneas
      gcTime: 1000 * 60 * 60,
      retry: 1,
      refetchOnWindowFocus: false,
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
