import { useEffect, useState } from 'react'

const API_URL =
  import.meta.env.VITE_API_URL ??
  'https://autorizanf-api.guilhermesabadiniii.workers.dev'

type StatusCheck = 'carregando' | 'ok' | 'erro'

interface HealthDbResponse {
  gestores?: number
}

function Indicador({
  status,
  textoOk,
  textoErro,
}: {
  status: StatusCheck
  textoOk: string
  textoErro: string
}) {
  const cor =
    status === 'carregando'
      ? 'bg-gray-400 animate-pulse'
      : status === 'ok'
        ? 'bg-green-500'
        : 'bg-red-500'

  const texto =
    status === 'carregando' ? 'Verificando…' : status === 'ok' ? textoOk : textoErro

  return (
    <div className="flex items-center gap-3">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${cor}`} />
      <span className="text-sm text-gray-700">{texto}</span>
    </div>
  )
}

export default function App() {
  const [apiStatus, setApiStatus] = useState<StatusCheck>('carregando')
  const [dbStatus, setDbStatus] = useState<StatusCheck>('carregando')
  const [gestores, setGestores] = useState<number | null>(null)

  useEffect(() => {
    let ativo = true

    fetch(`${API_URL}/api/health`)
      .then((res) => {
        if (!ativo) return
        setApiStatus(res.ok ? 'ok' : 'erro')
      })
      .catch(() => {
        if (ativo) setApiStatus('erro')
      })

    fetch(`${API_URL}/api/health/db`)
      .then(async (res) => {
        if (!ativo) return
        if (!res.ok) {
          setDbStatus('erro')
          return
        }
        const dados = (await res.json()) as HealthDbResponse
        if (!ativo) return
        setGestores(typeof dados.gestores === 'number' ? dados.gestores : null)
        setDbStatus('ok')
      })
      .catch(() => {
        if (ativo) setDbStatus('erro')
      })

    return () => {
      ativo = false
    }
  }, [])

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gray-100 px-4 font-sans antialiased">
      <main className="w-full max-w-md rounded-3xl bg-white p-8 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
          AutorizaNF
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Autorização de Notas Fiscais · Barbieri Transportes
        </p>
        <p className="mt-4 text-sm text-gray-600">Etapa 0 — Fundação instalada</p>

        <div className="mt-6 space-y-3 border-t border-gray-100 pt-6">
          <Indicador
            status={apiStatus}
            textoOk="API online"
            textoErro="API fora do ar"
          />
          <Indicador
            status={dbStatus}
            textoOk={
              gestores !== null
                ? `Banco conectado (${gestores} ${gestores === 1 ? 'gestor' : 'gestores'})`
                : 'Banco conectado'
            }
            textoErro="Banco não conectado"
          />
        </div>
      </main>

      <footer className="mt-8 text-xs text-gray-400">
        Uso interno · Barbieri Transportes
      </footer>
    </div>
  )
}
