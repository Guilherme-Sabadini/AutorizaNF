import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import RequireAuth from './components/RequireAuth'
import GuardaPapel from './components/GuardaPapel'
import { podeEscreverConfig, podeEscreverOperacional } from './lib/permissoes'

// Code splitting por rota: cada página vira um arquivo próprio, baixado só
// quando é aberta. O maior beneficiado é o GESTOR no celular (link do
// WhatsApp): antes a página pública baixava o app admin INTEIRO num bundle
// só; agora baixa só o que usa. No admin, a primeira tela também chega mais
// rápido e as demais carregam em milissegundos (mesma origem, HTTP/2).
const Layout = lazy(() => import('./components/Layout'))
const Login = lazy(() => import('./pages/Login'))
const Mesa = lazy(() => import('./pages/Mesa'))
const ListaNotas = lazy(() => import('./pages/ListaNotas'))
const Triagem = lazy(() => import('./pages/Triagem'))
const NovaNota = lazy(() => import('./pages/NovaNota'))
const ImportarLote = lazy(() => import('./pages/ImportarLote'))
const DetalheNota = lazy(() => import('./pages/DetalheNota'))
const Autorizados = lazy(() => import('./pages/Autorizados'))
const ContasRecorrentes = lazy(() => import('./pages/ContasRecorrentes'))
const Lembretes = lazy(() => import('./pages/Lembretes'))
const Fornecedores = lazy(() => import('./pages/Fornecedores'))
const FornecedorDetalhe = lazy(() => import('./pages/FornecedorDetalhe'))
const DesempenhoGestores = lazy(() => import('./pages/DesempenhoGestores'))
const Custo = lazy(() => import('./pages/Custo'))
const Veiculos = lazy(() => import('./pages/Veiculos'))
const VeiculoDetalhe = lazy(() => import('./pages/VeiculoDetalhe'))
const ItensCanonicos = lazy(() => import('./pages/ItensCanonicos'))
const ItemCusto = lazy(() => import('./pages/ItemCusto'))
const Configuracoes = lazy(() => import('./pages/Configuracoes'))
const Avisos = lazy(() => import('./pages/Avisos'))
const Lixeira = lazy(() => import('./pages/Lixeira'))
const LoteDetalhe = lazy(() => import('./pages/LoteDetalhe'))
const Regras = lazy(() => import('./pages/Regras'))
const AreaEstoque = lazy(() => import('./pages/AreaEstoque'))
const PaginaGestor = lazy(() => import('./pages/PaginaGestor'))
const PaginaAprovador = lazy(() => import('./pages/PaginaAprovador'))

// Fallback do Suspense enquanto o arquivo da página baixa (rápido — aparece
// só na primeira visita de cada tela)
function CarregandoPagina() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div
        aria-label="Carregando…"
        className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-blue-500"
      />
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Toaster richColors closeButton position="top-right" toastOptions={{ style: { borderRadius: '16px' } }} />
      <Suspense fallback={<CarregandoPagina />}>
        <Routes>
          {/* Página pública do gestor — fora do Layout admin de propósito */}
          <Route path="/a/:token" element={<PaginaGestor />} />
          {/* Página permanente do aprovador — pública, fora do Layout admin */}
          <Route path="/p/:token" element={<PaginaAprovador />} />
          <Route path="/login" element={<Login />} />

          <Route element={<RequireAuth />}>
            {/* Área do estoque — fora do Layout admin (papel 'estoque') */}
            <Route path="/estoque" element={<AreaEstoque />} />
            <Route element={<Layout />}>
              <Route path="/" element={<Mesa />} />
              <Route path="/notas" element={<ListaNotas />} />
              {/* Item 8 — modo triagem: uma nota por tela, com teclado */}
              <Route path="/triagem" element={<Triagem />} />
              <Route path="/autorizados" element={<Autorizados />} />
              <Route path="/contas" element={<ContasRecorrentes />} />
              <Route path="/lembretes" element={<Lembretes />} />
              <Route path="/fornecedores" element={<Fornecedores />} />
              <Route path="/fornecedores/:id" element={<FornecedorDetalhe />} />
              <Route path="/desempenho" element={<DesempenhoGestores />} />
              <Route path="/custo" element={<Custo />} />
              <Route path="/veiculos" element={<Veiculos />} />
              <Route path="/veiculos/:id" element={<VeiculoDetalhe />} />
              <Route path="/itens-canonicos" element={<ItensCanonicos />} />
              <Route path="/custo/item/:id" element={<ItemCusto />} />
              <Route path="/notas/:id" element={<DetalheNota />} />
              <Route path="/avisos" element={<Avisos />} />
              <Route path="/lixeira" element={<Lixeira />} />
              <Route path="/lotes/:id" element={<LoteDetalhe />} />
              {/* Operacional: operador+ (visualizador não cria/importa) */}
              <Route element={<GuardaPapel permitir={podeEscreverOperacional} />}>
                <Route path="/nova" element={<NovaNota />} />
                <Route path="/importar" element={<ImportarLote />} />
              </Route>
              {/* Configuração: administrador+ */}
              <Route element={<GuardaPapel permitir={podeEscreverConfig} />}>
                <Route path="/regras" element={<Regras />} />
                <Route path="/configuracoes" element={<Configuracoes />} />
              </Route>
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
