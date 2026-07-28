// MODO TRIAGEM (item 8 do plano de automação) — UMA nota por tela, teclado, e
// avanço automático.
//
// Por que existe (não é estética): num estudo com médicos, a chance de
// prescrever antibiótico DESNECESSÁRIO subiu ~26% do começo ao fim do turno. A
// nota nº 90 de uma rajada de 111 é decidida com um cérebro pior que a nº 5 —
// e a tabela longa favorece o clique no automático. Você já resolveu isso PRO
// GESTOR (uma nota por tela, botão grande, avanço automático); quem ficou no
// balde de lista longa foi você, justamente onde a rajada cobra mais caro.
//
// Regras da tela:
//  - decide UMA coisa por vez, com o contexto que importa junto (valor, itens,
//    resumo, aprovador sugerido com o selo do 9.3 e os avisos);
//  - atalhos: A = autorizar direto · E = mandar pro aprovador · T = trocar
//    aprovador · → / espaço = pular · ← = voltar;
//  - avança sozinho depois de agir, sem recarregar a lista;
//  - SUGERE PAUSA a cada 60 decisões na sessão (é o ponto do estudo).
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  Circle,
  Coffee,
  Package,
  PaperPlaneTilt,
  SealCheck,
  Warning,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ApiError, type NotaResumo } from '../lib/api'
import {
  useAutorizarAdmin,
  useEditarNota,
  useEnviarWhatsApp,
  useGestores,
  useNotas,
} from '../hooks/queries'
import { dinheiro, dataBr, TIPO_LABEL } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import { seloDaNota, DESTINO_ESTOQUE } from '../components/CelulaAprovador'
import SelectBonito from '../components/SelectBonito'

/** A cada quantas decisões o sistema sugere uma pausa (o achado do estudo). */
const DECISOES_ATE_PAUSA = 60

export default function Triagem() {
  useTitulo('Triagem')
  const navigate = useNavigate()
  const { data, isLoading } = useNotas({ status: 'recebida', pagina: 1, por_pagina: 100 })
  const { data: gestores = [] } = useGestores()
  const autorizarMut = useAutorizarAdmin()
  const enviarMut = useEnviarWhatsApp()
  const editarMut = useEditarNota()

  const [indice, setIndice] = useState(0)
  const [feitas, setFeitas] = useState<string[]>([])
  const [decisoes, setDecisoes] = useState(0)
  const [trocando, setTrocando] = useState(false)
  const [pausaSugerida, setPausaSugerida] = useState(false)

  // A fila é a lista carregada MENOS o que já foi resolvido nesta sessão — sem
  // refetch a cada ação (o índice não pula debaixo do dedo).
  const fila = useMemo(
    () => (data?.notas ?? []).filter((n) => !feitas.includes(n.id)),
    [data, feitas],
  )
  const nota: NotaResumo | undefined = fila[indice]
  const ocupado = autorizarMut.isPending || enviarMut.isPending || editarMut.isPending

  const registrarFeita = useCallback((id: string) => {
    setFeitas((f) => [...f, id])
    setDecisoes((d) => {
      const nova = d + 1
      if (nova > 0 && nova % DECISOES_ATE_PAUSA === 0) setPausaSugerida(true)
      return nova
    })
    setIndice((i) => Math.max(0, Math.min(i, 9999)))
  }, [])

  const autorizar = useCallback(() => {
    if (!nota || ocupado) return
    autorizarMut.mutate(
      { id: nota.id },
      {
        onSuccess: () => {
          toast.success(`Autorizada: ${nota.emitente_nome ?? 'nota'} — no seu nome.`)
          registrarFeita(nota.id)
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Não consegui autorizar.'),
      },
    )
  }, [nota, ocupado, autorizarMut, registrarFeita])

  // "E" = manda pro aprovador de verdade: gera o link e marca a nota como
  // enviada. Usa o MESMO envio da tela de detalhe (serve gestor de manutenção
  // E aprovador avulso — a página fixa `/p/` não aceita manutenção). O
  // WhatsApp NÃO abre sozinho: viria uma aba na cara e o fluxo de teclado
  // morreria; o toast oferece o botão pra quem quiser avisar agora.
  const mandarProAprovador = useCallback(() => {
    if (!nota || ocupado) return
    if (!nota.gestor_id) {
      toast.error('Esta nota está sem aprovador — use T pra escolher antes de mandar.')
      return
    }
    enviarMut.mutate(nota.id, {
      onSuccess: (r) => {
        toast.success(`${nota.emitente_nome ?? 'Nota'} enviada pro aprovador.`, {
          description: 'Link gerado — ela já aparece na fila dele.',
          action: {
            label: 'Abrir WhatsApp',
            onClick: () => window.open(r.wa_url, '_blank', 'noopener'),
          },
        })
        registrarFeita(nota.id)
      },
      onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Não consegui enviar.'),
    })
  }, [nota, ocupado, enviarMut, registrarFeita])

  const pular = useCallback(() => setIndice((i) => Math.min(i + 1, Math.max(0, fila.length - 1))), [fila.length])
  const voltar = useCallback(() => setIndice((i) => Math.max(0, i - 1)), [])

  // Teclado: o coração do modo (a mão não sai do teclado entre notas).
  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      const alvo = e.target as HTMLElement | null
      if (alvo && /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName)) return
      const k = e.key.toLowerCase()
      if (k === 'a') { e.preventDefault(); autorizar() }
      else if (k === 'e') { e.preventDefault(); mandarProAprovador() }
      else if (k === 't') { e.preventDefault(); setTrocando(true) }
      else if (k === 'arrowright' || k === ' ') { e.preventDefault(); pular() }
      else if (k === 'arrowleft') { e.preventDefault(); voltar() }
      else if (k === 'escape') setTrocando(false)
    }
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [autorizar, mandarProAprovador, pular, voltar])

  if (isLoading) {
    return <div className="card animate-fade-in p-10 text-center text-sm text-[var(--texto-2)]">Carregando a fila…</div>
  }

  if (pausaSugerida) {
    return (
      <div className="card animate-fade-in p-10 text-center">
        <Coffee size={40} className="mx-auto text-[var(--texto-2)]" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold text-[var(--texto)]">
          {decisoes} decisões seguidas. Que tal uma pausa?
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-[var(--texto-2)]">
          Decisão em rajada erra mais no fim do que no começo — a nota nº 90 costuma ser julgada
          com menos atenção que a nº 5. A fila espera.
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <button type="button" onClick={() => setPausaSugerida(false)} className="btn-primary px-6">
            Continuar mesmo assim
          </button>
          <Link
            to="/"
            className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-6 py-2 text-sm font-medium text-[var(--texto-medio)]"
          >
            Voltar pra Mesa
          </Link>
        </div>
      </div>
    )
  }

  if (!nota) {
    return (
      <div className="card animate-fade-in p-10 text-center">
        <CheckCircle size={40} weight="light" className="mx-auto text-green-600" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold text-[var(--texto)]">Fila de triagem vazia.</h2>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          {decisoes > 0 ? `${decisoes} nota(s) resolvidas agora.` : 'Nada esperando você.'}
        </p>
        <Link to="/" className="btn-primary mt-5 inline-block px-6">
          Voltar pra Mesa
        </Link>
      </div>
    )
  }

  const selo = seloDaNota(nota)
  const destinoAtual = nota.rota_estoque ? DESTINO_ESTOQUE : (nota.gestor_id ?? '')

  return (
    <div className="animate-fade-in space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Triagem</h1>
        <p className="text-sm text-[var(--texto-2)]">
          Nota <strong className="text-[var(--texto-medio)]">{indice + 1}</strong> de {fila.length}
          {decisoes > 0 && ` · ${decisoes} resolvida${decisoes > 1 ? 's' : ''} agora`}
        </p>
      </div>

      {/* O card — uma nota, o contexto que importa, nada mais */}
      <div className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-1 text-xs font-medium text-[var(--texto-medio)]">
                {TIPO_LABEL[nota.tipo]}
              </span>
              {nota.placa && (
                <span className="mono rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-1 text-xs font-medium text-[var(--texto-medio)]">
                  {nota.placa}
                </span>
              )}
              {nota.placa_ausente && (
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800">
                  <Warning size={12} weight="fill" className="inline align-[-0.15em]" /> sem placa
                </span>
              )}
              {nota.estoque && (
                <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
                  <Package size={12} className="inline align-[-0.15em]" /> pede códigos
                </span>
              )}
            </div>
            <h2 className="mt-3 text-xl font-semibold tracking-tight text-[var(--texto)]">
              {nota.emitente_nome ?? '(sem emitente)'}
            </h2>
            <p className="mt-1 text-sm text-[var(--texto-2)]">
              NF {nota.numero ?? 's/nº'}
              {nota.data_emissao ? ` · emitida ${dataBr(nota.data_emissao)}` : ''}
              {nota.uf_emitente ? ` · ${nota.uf_emitente}` : ''}
            </p>
            {nota.porque_este_aprovador && (
              <p className="mt-2 text-sm text-[var(--texto-2)]">
                <ArrowRight size={13} className="inline align-[-0.15em]" /> vai pro <strong className="text-[var(--texto-medio)]">{nota.gestor_nome}</strong>{' '}
                porque {nota.porque_este_aprovador}
              </p>
            )}
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Valor</p>
            <p className="text-3xl font-semibold tracking-tight text-[var(--texto)]">
              {dinheiro(nota.valor)}
            </p>
          </div>
        </div>

        {/* Aprovador de destino, com o selo de confiança do 9.3 */}
        <div className="mt-5 rounded-2xl bg-[var(--fundo-sutil)] p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Vai pra</p>
          {trocando ? (
            <div className="mt-2">
              <SelectBonito
                rotulo="Escolher aprovador desta nota"
                valor={destinoAtual}
                opcoes={[
                  { valor: '', label: '— sem aprovador —' },
                  ...gestores.filter((g) => g.ativo).map((g) => ({ valor: g.id, label: g.nome })),
                  { valor: DESTINO_ESTOQUE, label: 'Estoque (fila compartilhada)' },
                ]}
                aoMudar={(v) => {
                  if (v === '' || v === destinoAtual) { setTrocando(false); return }
                  editarMut.mutate(
                    {
                      id: nota.id,
                      campos: v === DESTINO_ESTOQUE ? { rota_estoque: true } : { gestor_id: v },
                    },
                    {
                      onSuccess: () => {
                        toast.success('Aprovador desta nota atualizado.')
                        setTrocando(false)
                      },
                      onError: (e) =>
                        toast.error(e instanceof ApiError ? e.message : 'Não consegui trocar.'),
                    },
                  )
                }}
              />
            </div>
          ) : (
            <p className="mt-1 flex items-center gap-2 text-base font-semibold text-[var(--texto)]">
              {nota.gestor_nome ??
                (nota.rota_estoque || nota.fornecedor_rota_estoque ? 'Estoque' : '— sem aprovador —')}
              {selo?.tipo === 'formal' && (
                <span title={selo.texto} className="inline-flex">
                  <SealCheck size={16} weight="fill" className="text-green-600" />
                </span>
              )}
              {selo?.tipo === 'observado' && (
                <span title={selo.texto} className="inline-flex">
                  <Circle size={10} weight="fill" className="text-blue-500" />
                </span>
              )}
              <button
                type="button"
                onClick={() => setTrocando(true)}
                className="ml-1 text-xs font-medium text-blue-600 hover:underline"
              >
                trocar (T)
              </button>
            </p>
          )}
        </div>

        {/* Ações — grandes, com a tecla escrita no botão */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={mandarProAprovador}
            disabled={ocupado}
            className="btn-primary min-h-14 disabled:opacity-50"
          >
            <PaperPlaneTilt size={16} className="mr-1.5 inline align-[-0.15em]" /> Mandar pro
            aprovador <span className="ml-1 opacity-70">(E)</span>
          </button>
          <button
            type="button"
            onClick={autorizar}
            disabled={ocupado}
            className="min-h-14 rounded-full border border-green-200 bg-[var(--fundo-elevado)] text-sm font-semibold text-green-700 transition-colors hover:bg-green-50 disabled:opacity-50"
          >
            <CheckCircle size={16} weight="fill" className="mr-1.5 inline align-[-0.15em]" />
            Autorizar direto <span className="opacity-70">(A)</span>
          </button>
          <button
            type="button"
            onClick={pular}
            disabled={ocupado}
            className="min-h-14 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-sm font-semibold text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)] disabled:opacity-50"
          >
            Pular <ArrowRight size={13} className="ml-1 inline align-[-0.15em] opacity-70" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--texto-3)]">
          <span>
            Atalhos: <strong>A</strong> autorizar · <strong>E</strong> mandar · <strong>T</strong>{' '}
            trocar aprovador ·{' '}
            <ArrowRight size={12} className="inline align-[-0.15em]" /> pular ·{' '}
            <ArrowLeft size={12} className="inline align-[-0.15em]" /> voltar
          </span>
          <button
            type="button"
            onClick={() => navigate(`/notas/${nota.id}`)}
            className="font-medium text-blue-600 hover:underline"
          >
            Abrir a nota inteira ›
          </button>
        </div>
      </div>
    </div>
  )
}
