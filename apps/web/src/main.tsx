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
      // Etapa 6.2: dados sempre FRESCOS — 30s de staleTime + revalidação ao
      // voltar o foco pra janela. A revisita continua instantânea porque o
      // cache antigo aparece NA HORA (placeholderData) enquanto o novo chega.
      staleTime: 1000 * 30,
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
