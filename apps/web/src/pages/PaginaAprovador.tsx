// Página PERMANENTE do aprovador (/p/:token) — a "aba dele". O link é fixo
// por aprovador (derivado no servidor, sem cadastro); quem tem o link valida
// o token, digita o PIN (quando o aprovador tem) e vê TODAS as notas
// pendentes no nome dele — estilo da área do estoque: fila enxuta de cards
// compactos que expandem pra autorizar/recusar. Página pública, mobile-first,
// FORA do Layout admin.
import {
  CaretUp,
  CheckCircle,
  FileText,
  Key,
  Lock,
  Package,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  anexarAprovador,
  ApiError,
  filaAprovador,
  naoEMinha,
  responderAprovador,
  statusAprovador,
  urlArquivoAprovador,
  type ItemAprovador,
} from '../lib/api'
import { cnpj as fmtCnpj, dataBr, dinheiro, TIPO_LABEL } from '../lib/formato'
import SecaoAnexoPublico from '../components/SecaoAnexoPublico'
import NaoEMinha from '../components/NaoEMinha'

type Fase =
  | 'carregando' // validando o link
  | 'invalido' // token não existe
  | 'erro' // rede/5xx — tentar de novo
  | 'pin' // aguardando o PIN
  | 'abrindo' // PIN enviado, fila carregando
  | 'fila' // dentro da fila

export default function PaginaAprovador() {
  const { token = '' } = useParams()

  const [fase, setFase] = useState<Fase>('carregando')
  const [gestorNome, setGestorNome] = useState<string | null>(null)
  const [precisaPin, setPrecisaPin] = useState(false)
  const [pin, setPin] = useState('')
  const [erroPin, setErroPin] = useState<string | null>(null)

  const [fila, setFila] = useState<ItemAprovador[]>([])
  const [acesso, setAcesso] = useState<string | null>(null)
  // Item 5: aprovadores que ele pode indicar no "não é minha"
  const [aprovadores, setAprovadores] = useState<{ id: string; nome: string }[]>([])
  const [atualizando, setAtualizando] = useState(false)

  // Passo 1 — valida o link
  const validarLink = useCallback(async () => {
    setFase('carregando')
    try {
      const s = await statusAprovador(token)
      setGestorNome(s.gestor_nome)
      setPrecisaPin(s.precisa_pin)
      if (s.precisa_pin) {
        setFase('pin')
      } else {
        // sem PIN: entra direto na fila
        setFase('abrindo')
        try {
          const r = await filaAprovador(token)
          setFila(r.pendentes)
          setAcesso(r.acesso_arquivos)
      setAprovadores(r.aprovadores ?? [])
          if (r.gestor_nome) setGestorNome(r.gestor_nome)
          setFase('fila')
        } catch {
          setFase('erro')
        }
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setFase('invalido')
      else setFase('erro')
    }
  }, [token])

  useEffect(() => {
    void validarLink()
  }, [validarLink])

  // Passo 2 — PIN → fila
  async function entrarComPin() {
    if (precisaPin && !/^\d{4,6}$/.test(pin)) {
      setErroPin('Digite o PIN de 4 a 6 números.')
      return
    }
    setErroPin(null)
    setFase('abrindo')
    try {
      const r = await filaAprovador(token, pin || undefined)
      setFila(r.pendentes)
      setAcesso(r.acesso_arquivos)
      setAprovadores(r.aprovadores ?? [])
      if (r.gestor_nome) setGestorNome(r.gestor_nome)
      setFase('fila')
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setPin('')
        setErroPin('PIN incorreto.')
        setFase('pin')
      } else if (e instanceof ApiError && e.status === 429) {
        setErroPin(e.message)
        setFase('pin')
      } else {
        setFase('erro')
      }
    }
  }

  // Atualizar a fila (com o PIN guardado)
  const recarregarFila = useCallback(async () => {
    setAtualizando(true)
    try {
      const r = await filaAprovador(token, pin || undefined)
      setFila(r.pendentes)
      setAcesso(r.acesso_arquivos)
      setAprovadores(r.aprovadores ?? [])
    } catch {
      toast.error('Não foi possível atualizar a fila.')
    } finally {
      setAtualizando(false)
    }
  }, [token, pin])

  const removerDaFila = useCallback((notaId: string) => {
    setFila((atual) => atual.filter((n) => n.nota_id !== notaId))
  }, [])

  return (
    <div className="flex min-h-screen flex-col bg-[var(--fundo-sutil-2)] font-sans antialiased">
      <header className="border-b border-[var(--separador)] bg-[var(--fundo-elevado)]">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <img src="/blue-logo.png" alt="Blue" className="h-7 w-auto object-contain" />
            <span className="text-sm font-semibold tracking-tight text-[var(--texto)]">
              Aprovação · AutorizaNF
            </span>
          </div>
          {gestorNome && (
            <span className="hidden text-xs text-[var(--texto-2)] sm:inline">{gestorNome}</span>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">
        {fase === 'carregando' && (
          <div className="card animate-fade-in p-8 text-center text-sm text-[var(--texto-2)]">
            Validando o link…
          </div>
        )}

        {fase === 'abrindo' && (
          <div className="card animate-fade-in p-8 text-center text-sm text-[var(--texto-2)]">
            Carregando suas notas…
          </div>
        )}

        {fase === 'invalido' && (
          <div className="card animate-fade-in p-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100 text-2xl">
              <Lock className="inline align-[-0.15em]" /> 
            </div>
            <p className="mt-4 text-sm font-medium text-[var(--texto)]">Este link não é válido.</p>
            <p className="mt-1 text-sm text-[var(--texto-2)]">
              Confira se o endereço foi copiado por inteiro ou peça um link novo.
            </p>
          </div>
        )}

        {fase === 'erro' && (
          <div className="card animate-fade-in p-8 text-center">
            <p className="text-sm text-[var(--texto-medio)]">
              Não foi possível falar com o servidor. Verifique sua conexão.
            </p>
            <button
              type="button"
              onClick={() => void validarLink()}
              className="mt-4 rounded-full bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-transform active:scale-95"
            >
              Tentar de novo
            </button>
          </div>
        )}

        {fase === 'pin' && (
          <div className="card animate-fade-in p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-2xl">
              <Key className="inline align-[-0.15em]" /> 
            </div>
            <p className="mt-4 text-center text-sm font-medium text-[var(--texto)]">
              {gestorNome ? `Olá, ${gestorNome}!` : 'Olá!'} Digite seu PIN pra ver suas notas.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void entrarComPin()
              }}
              className="mx-auto mt-5 max-w-xs"
            >
              <input
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                placeholder="••••"
                aria-label="PIN"
                className="campo w-full text-center text-2xl tracking-[0.5em]"
              />
              {erroPin && <p className="mt-2 text-center text-sm text-red-600">{erroPin}</p>}
              <button
                type="submit"
                className="mt-4 w-full rounded-2xl bg-blue-600 py-3.5 text-sm font-semibold text-white transition-transform active:scale-95"
              >
                Entrar
              </button>
            </form>
          </div>
        )}

        {fase === 'fila' && (
          <>
            <div className="mb-4 flex items-center justify-between">
              <h1 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
                Notas aguardando você
              </h1>
              <button
                type="button"
                onClick={() => void recarregarFila()}
                disabled={atualizando}
                className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
              >
                {atualizando ? 'Atualizando…' : 'Atualizar'}
              </button>
            </div>

            {fila.length === 0 ? (
              <div className="card animate-fade-in p-8 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-green-100 text-2xl">
                  <CheckCircle className="inline align-[-0.15em]" /> 
                </div>
                <p className="mt-4 text-sm text-[var(--texto-medio)]">
                  Nenhuma nota pendente. Tudo em dia por aqui!
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {fila.map((nota) => (
                  <CartaoNota
                    key={nota.nota_id}
                    nota={nota}
                    token={token}
                    pin={pin}
                    acesso={acesso}
                    onDecidida={removerDaFila}
                    aprovadores={aprovadores}
                    onNovoAcesso={setAcesso}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}

// -------------------------------------------------------------------------

function CartaoNota({
  nota,
  token,
  pin,
  acesso,
  aprovadores,
  onDecidida,
  onNovoAcesso,
}: {
  nota: ItemAprovador
  token: string
  pin: string
  acesso: string | null
  /** Item 5: pra quem ele pode redirecionar ("não é minha") */
  aprovadores: { id: string; nome: string }[]
  onDecidida: (notaId: string) => void
  /** D3: o responder devolve um passe de arquivos RENOVADO */
  onNovoAcesso: (acesso: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [modo, setModo] = useState<'ver' | 'autorizar' | 'recusar'>('ver')
  const [observacao, setObservacao] = useState('')
  const [motivo, setMotivo] = useState('')
  const [codigos, setCodigos] = useState<string[]>([''])
  const [ocupado, setOcupado] = useState(false)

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
    window.open(urlArquivoAprovador(token, nota.nota_id, acesso), '_blank', 'noopener')
  }

  async function responder(decisao: 'autorizar' | 'recusar') {
    if (decisao === 'recusar' && motivo.trim().length < 10) {
      toast.error('Explique o motivo da recusa (pelo menos 10 caracteres).')
      return
    }
    setOcupado(true)
    try {
      const listaCodigos = codigos.map((c) => c.trim()).filter((c) => c !== '')
      const respostaDecisao = await responderAprovador(token, {
        nota_id: nota.nota_id,
        decisao,
        ...(pin ? { pin } : {}),
        ...(decisao === 'recusar' ? { motivo: motivo.trim() } : {}),
        ...(decisao === 'autorizar' && observacao.trim() !== ''
          ? { ressalva: observacao.trim() }
          : {}),
        ...(decisao === 'autorizar' && nota.pede_estoque && listaCodigos.length > 0
          ? { codigos_lista: listaCodigos }
          : {}),
      })
      if (respostaDecisao.acesso_arquivos) onNovoAcesso(respostaDecisao.acesso_arquivos)
      toast.success(decisao === 'autorizar' ? 'Nota autorizada.' : 'Nota recusada.')
      onDecidida(nota.nota_id)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        toast.info('Esta nota já foi respondida.')
        onDecidida(nota.nota_id)
      }
      // outros erros: o toast global / mensagem da ApiError já cobre
      else if (e instanceof ApiError) toast.error(e.message)
    } finally {
      setOcupado(false)
    }
  }

  function alterarCodigo(i: number, valor: string) {
    setCodigos((atual) => atual.map((c, idx) => (idx === i ? valor : c)))
  }
  function adicionarCodigo() {
    setCodigos((atual) => [...atual, ''])
  }
  function removerCodigo(i: number) {
    setCodigos((atual) => (atual.length <= 1 ? [''] : atual.filter((_, idx) => idx !== i)))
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
        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-blue-600">
            Recolher <CaretUp size={11} />
          </span>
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

        {nota.placas.length > 0 && (
          <p className="mt-2 text-xs text-[var(--texto-medio)]">
            <span className="font-medium">Placas:</span> {nota.placas.join(' · ')}
          </p>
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

        <SecaoAnexoPublico
          enviar={(arquivos) =>
            anexarAprovador(token, { nota_id: nota.nota_id, arquivos, pin: pin || undefined })
          }
        />
      </div>

      {/* Ações — autorizar / recusar */}
      <div className="border-t border-[var(--separador)] bg-[var(--fundo-sutil)] p-4 sm:p-5">
        {modo === 'ver' && (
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
        )}

        {/* Item 5 — devolver a nota mal roteada sem recusar por engano */}
        {modo === 'ver' && (
          <NaoEMinha
            aprovadores={aprovadores}
            enviando={ocupado}
            onDevolver={async (destino, obs) => {
              setOcupado(true)
              try {
                const r = await naoEMinha('aprovador', token, {
                  nota_id: nota.nota_id,
                  destino,
                  observacao: obs || undefined,
                  pin: pin || undefined,
                })
                toast.success(
                  r.sem_conhecimento
                    ? 'Devolvida pro escritório — obrigado!'
                    : `Encaminhada pro ${r.destino_nome} — obrigado!`,
                )
                onDecidida(nota.nota_id)
              } catch (e) {
                toast.error(e instanceof ApiError ? e.message : 'Não consegui devolver a nota.')
                setOcupado(false)
              }
            }}
          />
        )}

        {modo === 'autorizar' && (
          <div className="space-y-3">
            {nota.pede_estoque && (
              <div className="rounded-2xl border border-purple-100 bg-purple-50/60 p-3">
                <p className="text-xs font-semibold text-purple-800">
                  <Package className="inline align-[-0.15em]" /> Códigos de estoque (opcional)
                </p>
                <div className="mt-2 space-y-2">
                  {codigos.map((codigo, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-5 shrink-0 text-right text-xs text-[var(--texto-3)]">
                        {i + 1}.
                      </span>
                      <input
                        value={codigo}
                        onChange={(e) => alterarCodigo(i, e.target.value)}
                        placeholder="código"
                        maxLength={40}
                        className="campo min-w-0 flex-1 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => removerCodigo(i)}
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
                  onClick={adicionarCodigo}
                  className="mt-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-purple-700"
                >
                  + Adicionar código
                </button>
              </div>
            )}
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
                onClick={() => void responder('autorizar')}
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
                onClick={() => void responder('recusar')}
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

function ListaItens({ itens }: { itens: ItemAprovador['itens'] }) {
  const [expandido, setExpandido] = useState(false)
  const visiveis = useMemo(() => (expandido ? itens : itens.slice(0, 3)), [expandido, itens])
  const restantes = itens.length - visiveis.length
  return (
    <div className="mt-3 space-y-1 border-t border-[var(--separador)] pt-3">
      {visiveis.map((item) => (
        <div key={item.indice} className="flex justify-between gap-3 text-xs text-[var(--texto-medio)]">
          <span className="min-w-0 truncate">{item.descricao}</span>
          {item.valor !== null && (
            <span className="shrink-0 text-[var(--texto-2)]">{dinheiro(item.valor)}</span>
          )}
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
