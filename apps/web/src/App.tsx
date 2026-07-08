import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import Layout from './components/Layout'
import RequireAuth from './components/RequireAuth'
import Login from './pages/Login'
import ListaNotas from './pages/ListaNotas'
import NovaNota from './pages/NovaNota'
import ImportarLote from './pages/ImportarLote'
import DetalheNota from './pages/DetalheNota'
import FilaPagar from './pages/FilaPagar'
import ContasRecorrentes from './pages/ContasRecorrentes'
import Fornecedores from './pages/Fornecedores'
import DesempenhoGestores from './pages/DesempenhoGestores'
import Configuracoes from './pages/Configuracoes'
import Avisos from './pages/Avisos'
import PaginaGestor from './pages/PaginaGestor'

export default function App() {
  return (
    <BrowserRouter>
      <Toaster richColors closeButton position="top-right" toastOptions={{ style: { borderRadius: '16px' } }} />
      <Routes>
        {/* Página pública do gestor — fora do Layout admin de propósito */}
        <Route path="/a/:token" element={<PaginaGestor />} />
        <Route path="/login" element={<Login />} />

        <Route element={<RequireAuth />}>
          <Route element={<Layout />}>
            <Route path="/" element={<ListaNotas />} />
            <Route path="/a-pagar" element={<FilaPagar />} />
            <Route path="/contas" element={<ContasRecorrentes />} />
            <Route path="/fornecedores" element={<Fornecedores />} />
            <Route path="/desempenho" element={<DesempenhoGestores />} />
            <Route path="/nova" element={<NovaNota />} />
            <Route path="/importar" element={<ImportarLote />} />
            <Route path="/notas/:id" element={<DetalheNota />} />
            <Route path="/avisos" element={<Avisos />} />
            <Route path="/configuracoes" element={<Configuracoes />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
