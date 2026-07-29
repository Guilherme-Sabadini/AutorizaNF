// Área do pessoal do ESTOQUE (papel 'estoque'). Tela própria, FORA do Layout
// admin — a pessoa do estoque não vê nada do resto do sistema. Mostra a fila de
// notas de estoque pendentes; em cada uma dá pra ver o documento, conferir o
// código de estoque (quando pedido) e AUTORIZAR (aprovador final → vai pro
// financeiro) ou RECUSAR (com motivo). Operador+ também acessa pra conferir.
import {
  CaretUp,
  CheckCircle,
  FileText,
  Package,
  Paperclip,
  Truck,
} from '@phosphor-icons/react'
import { useCallback, useMemo, useState, type ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import {
  abrirArquivoProtegido,
  anexarEstoque,
  autorizarEstoque,
  caminhoArquivoEstoque,
  codigoEstoque,
  logout,
  naoEMinhaEstoque,
  placaEstoque,
  recusarEstoque,
  type FilaEstoque,
  type ItemEstoque,
} from '../lib/api'
import { useFilaEstoque } from '../hooks/queries'
import NaoEMinha from '../components/NaoEMinha'
import { cnpj as fmtCnpj, dataBr, dinheiro, TIPO_LABEL } from '../lib/formato'
import { useSessao } from '../stores/sessao'

export default function AreaEstoque() {
  const navigate = useNavigate()
  const usuario = useSessao((s) => s.usuario)
  const setUsuario = useSessao((s) => s.setUsuario)

  // Item 8 (28/07): a fila mora no React Query — revisita instantânea (cache)
  // em vez do refetch frio de sempre; as mutações editam o cache in-place.
  const qc = useQueryClient()
  const filaQuery = useFilaEstoque()
  const fila = filaQuery.data?.fila ?? []
  const aprovadores = filaQuery.data?.aprovadores ?? []
  const estado: 'carregando' | 'ok' | 'erro' = filaQuery.isPending
    ? 'carregando'
    : filaQuery.isError && !filaQuery.data
      ? 'erro'
      : 'ok'
  const carregar = useCallback(() => filaQuery.refetch(), [filaQuery])

  async function sair() {
    await logout()
    setUsuario(null)
    navigate('/login', { replace: true })
  }

  // Remove a nota da fila (após autorizar/recusar/devolver) direto no cache.
  const removerDaFila = useCallback(
    (notaId: string) => {
      qc.setQueryData(['estoque', 'fila'], (dados: FilaEstoque | undefined) =>
        dados ? { ...dados, fila: dados.fila.filter((n) => n.nota_id !== notaId) } : dados,
      )
    },
    [qc],
  )

  // Atualiza os códigos de uma nota na fila (após conferir código).
  const atualizarCodigos = useCallback(
    (notaId: string, codigos: ItemEstoque['codigos']) => {
      qc.setQueryData(['estoque', 'fila'], (dados: FilaEstoque | undefined) =>
        dados
          ? { ...dados, fila: dados.fila.map((n) => (n.nota_id === notaId ? { ...n, codigos } : n)) }
          : dados,
      )
    },
    [qc],
  )

  return (
    <div className="flex min-h-screen flex-col bg-[var(--fundo-sutil-2)] font-sans antialiased">
      <header className="border-b border-[var(--separador)] bg-[var(--fundo-elevado)]">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <img src="/blue-logo.png" alt="Blue" className="h-7 w-auto object-contain" />
            <span className="text-sm font-semibold tracking-tight text-[var(--texto)]">
              Estoque · AutorizaNF
            </span>
          </div>
          <div className="flex items-center gap-3">
            {usuario?.nome && (
              <span className="hidden text-xs text-[var(--texto-2)] sm:inline">{usuario.nome}</span>
            )}
            <button
              type="button"
              onClick={sair}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
            Notas para conferência
          </h1>
          <button
            type="button"
            onClick={() => void carregar()}
            className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
          >
            {filaQuery.isFetching ? 'Atualizando…' : 'Atualizar'}
          </button>
        </div>

        {estado === 'carregando' && (
          <div className="card animate-fade-in p-8 text-center text-sm text-[var(--texto-2)]">
            Carregando a fila…
          </div>
        )}

        {estado === 'erro' && (
          <div className="card animate-fade-in p-8 text-center">
            <p className="text-sm text-[var(--texto-medio)]">Não foi possível carregar a fila.</p>
            <button
              type="button"
              onClick={() => void carregar()}
              className="mt-4 rounded-full bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-transform active:scale-95"
            >
              Tentar de novo
            </button>
          </div>
        )}

        {estado === 'ok' && fila.length === 0 && (
          <div className="card animate-fade-in p-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-green-100 text-2xl">
              <CheckCircle className="inline align-[-0.15em]" /> 
            </div>
            <p className="mt-4 text-sm text-[var(--texto-medio)]">
              Nenhuma nota pendente. Tudo conferido por aqui!
            </p>
          </div>
        )}

        {estado === 'ok' && fila.length > 0 && (
          <div className="space-y-4">
            {fila.map((nota) => (
              <CartaoNota
                key={nota.nota_id}
                nota={nota}
                aprovadores={aprovadores}
                onDecidida={removerDaFila}
                onCodigos={atualizarCodigos}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

// -------------------------------------------------------------------------

function CartaoNota({
  nota,
  aprovadores,
  onDecidida,
  onCodigos,
}: {
  nota: ItemEstoque
  /** Item 7 (28/07): destinos possíveis do "não é minha" */
  aprovadores: { id: string; nome: string }[]
  onDecidida: (notaId: string) => void
  onCodigos: (notaId: string, codigos: ItemEstoque['codigos']) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [modo, setModo] = useState<'ver' | 'autorizar' | 'recusar'>('ver')
  const [observacao, setObservacao] = useState('')
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  // Placas mostradas/editadas localmente (atualiza sem recarregar a fila)
  const [placas, setPlacas] = useState<string[]>(nota.placas)
  // Nota que NÃO pede código: o estoque ainda pode adicionar se quiser (toggle)
  const [codigoAberto, setCodigoAberto] = useState(false)

  // Já tem código conferido? (usado no resumo compacto e para o selo)
  const codigoOk =
    !!nota.codigos &&
    ((nota.codigos.lista?.length ?? 0) > 0 ||
      nota.codigos.geral !== null ||
      !!nota.codigos.itens?.some((x) => x))
  const qtdPecas = nota.itens.length

  // -------- Resumo compacto (fechado) --------
  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="card animate-fade-in flex w-full items-center gap-3 p-3 text-left transition-transform active:scale-[0.99] sm:p-4"
      >
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xl">
          {nota.pede_estoque ? <Package /> : <FileText />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-[var(--texto)]">
            {nota.emitente_nome ?? '(emitente não identificado)'}
          </p>
          <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]">
            {TIPO_LABEL[nota.tipo]}
            {nota.numero ? ` · Nº ${nota.numero}` : ''}
            {qtdPecas > 1 ? ` · ${qtdPecas} peças` : ''}
          </p>
          {nota.pede_estoque && (
            <span
              className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                codigoOk ? 'bg-green-100 text-green-700' : 'bg-purple-100 text-purple-700'
              }`}
            >
              <Package className="inline align-[-0.15em]" /> {codigoOk ? 'código registrado' : 'código pendente'}
            </span>
          )}
        </div>
        <div className="shrink-0 text-right">
          {nota.valor !== null && (
            <p className="text-sm font-semibold text-[var(--texto)]">{dinheiro(nota.valor)}</p>
          )}
          <p className="mt-0.5 text-xs text-blue-600">Abrir ›</p>
        </div>
      </button>
    )
  }

  function verDocumento() {
    const janela = window.open('', '_blank')
    abrirArquivoProtegido(caminhoArquivoEstoque(nota.nota_id), janela).catch(() =>
      toast.error('Não foi possível abrir o documento.'),
    )
  }

  async function confirmarAutorizar() {
    setOcupado(true)
    try {
      await autorizarEstoque(nota.nota_id, observacao.trim() || undefined)
      toast.success('Nota autorizada — segue para o financeiro.')
      onDecidida(nota.nota_id)
    } catch {
      // o toast de erro global já mostra a mensagem
    } finally {
      setOcupado(false)
    }
  }

  async function confirmarRecusar() {
    if (motivo.trim().length < 3) {
      toast.error('Escreva o motivo da recusa.')
      return
    }
    setOcupado(true)
    try {
      await recusarEstoque(nota.nota_id, motivo.trim())
      toast.success('Nota recusada.')
      onDecidida(nota.nota_id)
    } catch {
      // toast global
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="card animate-fade-in overflow-hidden">
      <button
        type="button"
        onClick={() => setAberto(false)}
        className="flex w-full items-center justify-between border-b border-[var(--separador)] px-4 py-2 text-left sm:px-5"
      >
        <span className="truncate text-xs font-medium text-[var(--texto-2)]">
          {nota.emitente_nome ?? 'Nota'}
          {nota.numero ? ` · Nº ${nota.numero}` : ''}
        </span>
        <span className="shrink-0 text-xs text-blue-600">Recolher <CaretUp size={11} className="inline align-[-0.1em]" /></span>
      </button>
      <div className="p-4 sm:p-5">
        {nota.resumo_ia && (
          <div className="mb-3 rounded-2xl bg-blue-50 px-3 py-2 text-sm font-medium text-blue-800">
            {nota.resumo_ia}
          </div>
        )}

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-[var(--texto)]">
              {nota.emitente_nome ?? '(emitente não identificado)'}
            </p>
            <p className="mt-0.5 text-xs text-[var(--texto-2)]">
              {TIPO_LABEL[nota.tipo]}
              {nota.numero ? ` · Nº ${nota.numero}` : ''}
              {nota.serie ? `/${nota.serie}` : ''}
              {nota.uf_emitente ? ` · ${nota.uf_emitente}` : ''}
              {nota.emitente_cnpj ? ` · ${fmtCnpj(nota.emitente_cnpj)}` : ''}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-base font-semibold text-[var(--texto)]">{dinheiro(nota.valor)}</p>
            <p className="mt-0.5 text-xs text-[var(--texto-2)]">Emissão {dataBr(nota.data_emissao)}</p>
          </div>
        </div>

        {nota.natureza_operacao && (
          <p className="mt-2 text-xs text-[var(--texto-2)]">{nota.natureza_operacao}</p>
        )}

        {nota.itens.length > 0 && <ListaItens itens={nota.itens} />}

        <div className="mt-3">
          {nota.tem_pdf ? (
            <button
              type="button"
              onClick={verDocumento}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fundo-sutil-2)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-transform active:scale-95"
            >
              <FileText className="inline align-[-0.15em]" /> Ver documento
            </button>
          ) : (
            <span className="text-xs text-[var(--texto-3)]">Sem documento em PDF para visualizar.</span>
          )}
        </div>

        {/* Placa(s) do veículo — o estoque pode registrar/ajustar (Frente 2) */}
        <SecaoPlaca notaId={nota.nota_id} placas={placas} onPlacas={setPlacas} />

        {/* Código de estoque: se a nota PEDE, aparece direto; senão, um botão
            deixa o estoque adicionar mesmo assim (Frente 2). */}
        {nota.pede_estoque ? (
          <SecaoCodigo nota={nota} onCodigos={onCodigos} />
        ) : codigoAberto ? (
          <SecaoCodigo nota={nota} onCodigos={onCodigos} />
        ) : (
          <button
            type="button"
            onClick={() => setCodigoAberto(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-purple-200 bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-purple-700 transition-transform active:scale-95"
          >
            <Package className="inline align-[-0.15em]" /> Adicionar código de estoque
          </button>
        )}

        {/* Anexar foto/PDF pro admin (Frente 2) */}
        <SecaoAnexo notaId={nota.nota_id} />
      </div>

      {/* Ações — autorizar / recusar */}
      <div className="border-t border-[var(--separador)] bg-[var(--fundo-sutil)] p-4 sm:p-5">
        {modo === 'ver' && (
          <>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setModo('recusar')}
                className="flex-1 rounded-2xl border border-red-200 bg-[var(--fundo-elevado)] py-3 text-sm font-semibold text-red-700 transition-transform active:scale-95"
              >
                Recusar
              </button>
              <button
                type="button"
                onClick={() => setModo('autorizar')}
                className="flex-1 rounded-2xl bg-green-600 py-3 text-sm font-semibold text-white transition-transform active:scale-95"
              >
                Autorizar
              </button>
            </div>
            {/* Item 7 (28/07): a MESMA saída dos aprovadores — nota que caiu
                errada no estoque vai pro aprovador certo (ou pro escritório)
                sem virar recusa de roteamento. */}
            <NaoEMinha
              aprovadores={aprovadores}
              enviando={ocupado}
              onDevolver={async (destino, obs) => {
                setOcupado(true)
                try {
                  const r = await naoEMinhaEstoque(nota.nota_id, destino, obs)
                  toast.success(
                    r.sem_conhecimento
                      ? 'Devolvida pro escritório — obrigado!'
                      : `Encaminhada pro ${r.destino_nome} — obrigado!`,
                  )
                  onDecidida(nota.nota_id)
                } catch {
                  // toast global
                  setOcupado(false)
                }
              }}
            />
          </>
        )}

        {modo === 'autorizar' && (
          <div className="space-y-3">
            <textarea
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              placeholder="Observação (opcional)"
              rows={2}
              maxLength={500}
              className="campo w-full text-sm"
            />
            <div className="flex gap-3">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setModo('ver')}
                className="flex-1 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-elevado)] py-3 text-sm font-semibold text-[var(--texto-medio)] transition-transform active:scale-95 disabled:opacity-50"
              >
                Voltar
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={confirmarAutorizar}
                className="flex-1 rounded-2xl bg-green-600 py-3 text-sm font-semibold text-white transition-transform active:scale-95 disabled:opacity-50"
              >
                {ocupado ? 'Autorizando…' : 'Confirmar autorização'}
              </button>
            </div>
          </div>
        )}

        {modo === 'recusar' && (
          <div className="space-y-3">
            <textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Por que está recusando? (obrigatório)"
              rows={2}
              maxLength={500}
              className="campo w-full text-sm"
            />
            <div className="flex gap-3">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setModo('ver')}
                className="flex-1 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-elevado)] py-3 text-sm font-semibold text-[var(--texto-medio)] transition-transform active:scale-95 disabled:opacity-50"
              >
                Voltar
              </button>
              <button
                type="button"
                disabled={ocupado}
                onClick={confirmarRecusar}
                className="flex-1 rounded-2xl bg-red-600 py-3 text-sm font-semibold text-white transition-transform active:scale-95 disabled:opacity-50"
              >
                {ocupado ? 'Recusando…' : 'Confirmar recusa'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// -------------------------------------------------------------------------

function ListaItens({ itens }: { itens: ItemEstoque['itens'] }) {
  const [expandido, setExpandido] = useState(false)
  const visiveis = expandido ? itens : itens.slice(0, 3)
  const restantes = itens.length - visiveis.length
  return (
    <div className="mt-3 space-y-1 border-t border-[var(--separador)] pt-3">
      {visiveis.map((item) => (
        <div key={item.indice} className="flex justify-between gap-3 text-xs text-[var(--texto-medio)]">
          <span className="min-w-0 truncate">{item.descricao}</span>
          {item.valor !== null && <span className="shrink-0 text-[var(--texto-2)]">{dinheiro(item.valor)}</span>}
        </div>
      ))}
      {restantes > 0 && (
        <button
          type="button"
          onClick={() => setExpandido(true)}
          className="text-xs font-medium text-blue-600"
        >
          Ver mais (+{restantes})
        </button>
      )}
    </div>
  )
}

// -------------------------------------------------------------------------

/** Placa(s) do veículo — o estoque adiciona/remove e salva (Frente 2). */
function SecaoPlaca({
  notaId,
  placas,
  onPlacas,
}: {
  notaId: string
  placas: string[]
  onPlacas: (placas: string[]) => void
}) {
  const [editando, setEditando] = useState(false)
  const [linhas, setLinhas] = useState<string[]>(placas.length > 0 ? placas : [''])
  const [ocupado, setOcupado] = useState(false)

  function alterar(i: number, v: string) {
    setLinhas((atual) => atual.map((p, idx) => (idx === i ? v.toUpperCase() : p)))
  }
  function adicionar() {
    setLinhas((atual) => [...atual, ''])
  }
  function remover(i: number) {
    setLinhas((atual) => (atual.length <= 1 ? [''] : atual.filter((_, idx) => idx !== i)))
  }

  async function salvar() {
    const lista = linhas.map((p) => p.trim()).filter((p) => p !== '')
    setOcupado(true)
    try {
      const salvas = await placaEstoque(notaId, lista)
      onPlacas(salvas)
      setEditando(false)
      toast.success(salvas.length > 0 ? 'Placa(s) salva(s).' : 'Placas limpas.')
    } catch {
      // toast global
    } finally {
      setOcupado(false)
    }
  }

  if (!editando) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-sutil)] p-3">
        <span className="text-xs font-medium text-[var(--texto-medio)]">
            <Truck className="inline align-[-0.15em]" /> Placas:
          </span>
        {placas.length > 0 ? (
          <span className="text-xs text-[var(--texto-medio)]">{placas.join(' · ')}</span>
        ) : (
          <span className="text-xs text-[var(--texto-3)]">nenhuma</span>
        )}
        <button
          type="button"
          onClick={() => {
            setLinhas(placas.length > 0 ? placas : [''])
            setEditando(true)
          }}
          className="ml-auto rounded-full px-3 py-1 text-xs font-medium text-blue-600 transition-transform active:scale-95"
        >
          {placas.length > 0 ? 'Editar' : '+ Adicionar placa'}
        </button>
      </div>
    )
  }

  return (
    <div className="mt-4 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-sutil)] p-3">
      <p className="text-xs font-semibold text-[var(--texto-medio)]">
        <Truck className="inline align-[-0.15em]" /> Placas do veículo
      </p>
      <div className="mt-2 space-y-2">
        {linhas.map((placa, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              value={placa}
              onChange={(e) => alterar(i, e.target.value)}
              placeholder="ABC1D23"
              maxLength={8}
              className="campo min-w-0 flex-1 text-sm uppercase"
            />
            <button
              type="button"
              onClick={() => remover(i)}
              aria-label="Remover placa"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-lg font-semibold text-[var(--texto-2)] transition-transform active:scale-90"
            >
              −
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={adicionar}
        className="mt-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-blue-700"
      >
        + Adicionar placa
      </button>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={ocupado}
          onClick={() => setEditando(false)}
          className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-transform active:scale-95 disabled:opacity-50"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={ocupado}
          onClick={salvar}
          className="rounded-full bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-transform active:scale-95 disabled:opacity-50"
        >
          {ocupado ? 'Salvando…' : 'Salvar placas'}
        </button>
      </div>
    </div>
  )
}

// -------------------------------------------------------------------------

/** Anexar foto(s)/PDF(s) pro admin (Frente 2). Lista simples de confirmação
 *  local. Aceita VÁRIOS arquivos de uma vez. */
function SecaoAnexo({ notaId }: { notaId: string }) {
  const [enviando, setEnviando] = useState(false)
  const [enviados, setEnviados] = useState<string[]>([])

  async function aoEscolher(e: ChangeEvent<HTMLInputElement>) {
    const arquivos = Array.from(e.target.files ?? [])
    e.target.value = '' // permite reenviar os mesmos arquivos
    if (arquivos.length === 0) return
    setEnviando(true)
    try {
      const anexos = await anexarEstoque(notaId, arquivos)
      setEnviados((atual) => [...atual, ...anexos.map((a) => a.nome)])
      toast.success(anexos.length === 1 ? 'Anexo enviado.' : `${anexos.length} anexos enviados.`)
    } catch {
      // toast global
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="mt-4 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-sutil)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-[var(--texto-medio)]">
            <Paperclip className="inline align-[-0.15em]" /> Anexos:
          </span>
        <label
          className={`cursor-pointer rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-transform active:scale-95 ${
            enviando ? 'opacity-50' : ''
          }`}
        >
          {enviando ? 'Enviando…' : '+ Anexar fotos/PDFs'}
          <input
            type="file"
            multiple
            accept="image/*,application/pdf"
            onChange={aoEscolher}
            disabled={enviando}
            className="hidden"
          />
        </label>
      </div>
      {enviados.length > 0 && (
        <ul className="mt-2 space-y-1">
          {enviados.map((nome, i) => (
            <li key={i} className="text-xs text-green-700">
              <CheckCircle className="inline align-[-0.15em]" /> {nome}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// -------------------------------------------------------------------------

/** Conferência do código de estoque — ação SEPARADA da decisão. Lista LIVRE:
 *  o estoque digita quantos códigos quiser, adicionando (+) e removendo (–). */
function SecaoCodigo({
  nota,
  onCodigos,
}: {
  nota: ItemEstoque
  onCodigos: (notaId: string, codigos: ItemEstoque['codigos']) => void
}) {
  // Valores iniciais a partir do que já foi conferido: prefere a lista nova;
  // senão junta o que veio nos formatos antigos (itens preenchidos + geral).
  const [codigos, setCodigos] = useState<string[]>(() => {
    const c = nota.codigos
    if (c?.lista && c.lista.length > 0) return [...c.lista]
    const antigos = [
      ...(c?.itens?.filter((x): x is string => !!x) ?? []),
      ...(c?.geral ? [c.geral] : []),
    ]
    return antigos.length > 0 ? antigos : ['']
  })
  const [ocupado, setOcupado] = useState(false)

  const jaConferido = useMemo(
    () =>
      !!nota.codigos &&
      ((nota.codigos.lista?.length ?? 0) > 0 ||
        nota.codigos.geral !== null ||
        !!nota.codigos.itens?.some((x) => x)),
    [nota.codigos],
  )

  function alterar(i: number, valor: string) {
    setCodigos((atual) => atual.map((c, idx) => (idx === i ? valor : c)))
  }
  function adicionar() {
    setCodigos((atual) => [...atual, ''])
  }
  function remover(i: number) {
    setCodigos((atual) => (atual.length <= 1 ? [''] : atual.filter((_, idx) => idx !== i)))
  }

  async function salvar() {
    const lista = codigos.map((c) => c.trim()).filter((c) => c !== '')
    if (lista.length === 0) {
      toast.error('Preencha ao menos um código.')
      return
    }
    setOcupado(true)
    try {
      const salvos = await codigoEstoque(nota.nota_id, { lista })
      toast.success(lista.length === 1 ? 'Código registrado.' : `${lista.length} códigos registrados.`)
      onCodigos(nota.nota_id, salvos)
    } catch {
      // toast global
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="mt-4 rounded-2xl border border-purple-100 bg-purple-50/60 p-3">
      <p className="text-xs font-semibold text-purple-800">
        <Package className="inline align-[-0.15em]" /> Códigos de estoque{' '}
        {jaConferido && <span className="font-normal text-purple-600">· já registrado</span>}
      </p>

      <div className="mt-2 space-y-2">
        {codigos.map((codigo, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-5 shrink-0 text-right text-xs text-[var(--texto-3)]">{i + 1}.</span>
            <input
              value={codigo}
              onChange={(e) => alterar(i, e.target.value)}
              placeholder="código"
              maxLength={40}
              className="campo min-w-0 flex-1 text-sm"
            />
            <button
              type="button"
              onClick={() => remover(i)}
              aria-label="Remover código"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-purple-200 bg-[var(--fundo-elevado)] text-lg font-semibold text-purple-600 transition-transform active:scale-90"
            >
              −
            </button>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={adicionar}
        className="mt-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-purple-700"
      >
        + Adicionar código
      </button>

      <div className="mt-2">
        <button
          type="button"
          disabled={ocupado}
          onClick={salvar}
          className="rounded-full bg-purple-600 px-4 py-2 text-sm font-medium text-white transition-transform active:scale-95 disabled:opacity-50"
        >
          {ocupado ? 'Salvando…' : jaConferido ? 'Atualizar códigos' : 'Salvar códigos'}
        </button>
      </div>
    </div>
  )
}
