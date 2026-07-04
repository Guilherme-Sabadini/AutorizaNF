import { BrowserRouter, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import ListaNotas from './pages/ListaNotas'
import NovaNota from './pages/NovaNota'
import DetalheNota from './pages/DetalheNota'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<ListaNotas />} />
          <Route path="/nova" element={<NovaNota />} />
          <Route path="/notas/:id" element={<DetalheNota />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
