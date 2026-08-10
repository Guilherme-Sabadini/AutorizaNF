// Área BOLETOS (29/07/2026, pedido do Guilherme): a vitrine do que chegou em
// boletos@boletosbluetransportes.com — casados (certeza), precisam de
// avaliação, e descartados. Ações (0070): VER o arquivo, EXCLUIR inútil,
// REPROCESSAR ("puxar de volta" — ex.: a nota chegou depois do boleto) e
// DESCARTAR com opção de BLOQUEAR o fornecedor (CNPJ do beneficiário nunca
// mais gera pendência). Email continua nunca decidindo nada.
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle, EnvelopeSimple, Eye, FileText, FileX, Handshake, LinkSimple, MagnifyingGlass, Prohibit, Question, Sparkle, Trash, X } from '@phosphor-icons/react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAreaBoletos, useBloqueiosBoleto, useSecaoBoletos } from '../hooks/queries'
import Paginador from '../components/Paginador'
import { casarAnexoEmail, listarNotas, type SecaoBoletos } from '../lib/api'
import { STATUS_LABEL } from '../lib/formato'

/** Espelho de VALOR_MAXIMO_PLAUSIVEL (lib/boleto.ts): R$ 1.000.000,00.
 *  Acima disso a leitura é falsa — boleto que casou com nota vai até R$ 4.981. */
const VALOR_ILEGIVEL = 100_000_000
import { dataBr, dataHoraBr, dinheiro, cnpj as fmtCnpj } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import {
  abrirArquivoProtegido,
  caminhoAnexoEmail,
  caminhoArquivoNota,
  caminhoDanfe,
  descartarAnexoEmail,
  lerAnexoComIa,
  desbloquearBoleto,
  excluirAnexoEmail,
  reprocessarAnexoEmail,
  type AnexoEmail,
} from '../lib/api'
import Colapsavel from '../components/Colapsavel'

const ROTULO_RESULTADO: Record<string, string> = {
  casado: 'casado com a nota',
  'casado:parcela': 'casado (boleto parcelado)',
  'casado:soma': 'casado (soma de várias notas)',
  'casado:manual': 'casado por você',
  'pendente:sem_nota': 'sem nota correspondente',
  'pendente:ambiguo': 'pode ser de mais de uma nota',
  'pendente:ilegivel': 'PDF ilegível',
  pdf_sem_linha_digitavel: 'PDF sem linha digitável (não é boleto)',
  ignorado: 'imagem/arquivo ignorado',
  bloqueado: 'fornecedor bloqueado por você',
  descartado_manual: 'descartado por você',
  'descartado_auto:acerto': 'acerto/reembolso de motorista (não é boleto)',
  'descartado_auto:assunto': 'assunto na lista de descarte (Configurações)',
  'descartado_auto:nao_barbieri': 'pagador não é Barbieri/Blue',
  'descartado_auto:ilegivel': 'scan/foto sem texto (comprovante, não boleto)',
}

function rotulo(r: string | null): string {
  if (!r) return '—'
  if (r.startsWith('xml')) return 'XML — virou nota no sistema'
  return ROTULO_RESULTADO[r] ?? r
}

/** Chip de urgência do vencimento — o dado nº 1 pra decidir a fila. Régua do
 *  semáforo da casa: vencido/hoje = vermelho, ≤3 dias vermelho claro, ≤7 âmbar. */
function ChipVencimento({ venc }: { venc: string | null }) {
  if (!venc) return null
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  const dias = Math.round((new Date(`${venc}T00:00:00`).getTime() - hoje.getTime()) / 86_400_000)
  const cor =
    dias < 0
      ? 'bg-red-100 text-red-800'
      : dias <= 3
        ? 'bg-red-50 text-red-700'
        : dias <= 7
          ? 'bg-amber-100 text-amber-800'
          : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
  const texto = dias < 0 ? `venceu ${dataBr(venc)}` : dias === 0 ? 'vence HOJE' : `vence ${dataBr(venc)}`
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cor}`}>{texto}</span>
  )
}

function BotaoMini({
  onClick,
  children,
  tom = 'neutro',
  disabled,
  title,
}: {
  onClick: () => void
  children: React.ReactNode
  tom?: 'neutro' | 'perigo' | 'acao'
  disabled?: boolean
  title?: string
}) {
  const cores =
    tom === 'perigo'
      ? 'text-red-700 hover:bg-red-50'
      : tom === 'acao'
        ? 'text-blue-700 hover:bg-blue-50'
        : 'text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${cores}`}
    >
      {children}
    </button>
  )
}

/** CASAMENTO MANUAL (30/07): você aponta a(s) nota(s) do boleto na mão —
 *  absoluto (vale mesmo com valor diferente: juros, desconto, parcela).
 *  Multi-seleção cobre o caso "um boleto pra NFE + NFS-e do fornecedor". */
function ModalCasarBoleto({ a, onFechar }: { a: AnexoEmail; onFechar: () => void }) {
  const qc = useQueryClient()
  const [busca, setBusca] = useState('')
  const [buscaDeb, setBuscaDeb] = useState('')
  const [escolhidas, setEscolhidas] = useState<Map<string, { numero: string | null; valor: number | null; emitente: string | null }>>(new Map())

  useEffect(() => {
    const t = setTimeout(() => setBuscaDeb(busca.trim()), 300)
    return () => clearTimeout(t)
  }, [busca])

  // Sem busca digitada: sugere as notas do CNPJ do beneficiário (quando lido).
  const { data, isPending } = useQuery({
    queryKey: ['emails', 'casar-busca', a.hash, buscaDeb] as const,
    queryFn: () =>
      listarNotas(
        buscaDeb
          ? { busca: buscaDeb, pagina: 1, por_pagina: 10 }
          : { fornecedor: a.cnpj_beneficiario ?? undefined, pagina: 1, por_pagina: 10 },
      ),
    enabled: buscaDeb.length > 0 || !!a.cnpj_beneficiario,
    staleTime: 30_000,
  })
  const notas = data?.notas ?? []

  const casar = useMutation({
    mutationFn: () => casarAnexoEmail(a.hash, [...escolhidas.keys()]),
    onSuccess: () => {
      toast.success(
        escolhidas.size === 1
          ? 'Boleto casado com a nota.'
          : `Boleto casado com ${escolhidas.size} notas.`,
      )
      void qc.invalidateQueries({ queryKey: ['emails'] })
      void qc.invalidateQueries({ queryKey: ['notas'] })
      void qc.invalidateQueries({ queryKey: ['mesa'] })
      // o DETALHE de cada nota casada ganhou vencimento/PDF — sem isto, abrir
      // a nota pelo chip que acabou de aparecer mostrava o cache VELHO (sem o
      // boleto) e parecia que o casamento não funcionou
      for (const id of escolhidas.keys()) {
        void qc.invalidateQueries({ queryKey: ['nota', id] })
      }
      onFechar()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Não foi possível casar.'),
  })

  const soma = useMemo(
    () => [...escolhidas.values()].reduce((s, n) => s + (n.valor ?? 0), 0),
    [escolhidas],
  )
  const valorBate = a.valor_centavos !== null && soma === a.valor_centavos

  function alternar(id: string, info: { numero: string | null; valor: number | null; emitente: string | null }) {
    setEscolhidas((atual) => {
      const novo = new Map(atual)
      if (novo.has(id)) novo.delete(id)
      else if (novo.size < 6) novo.set(id, info)
      return novo
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onFechar}
    >
      <div
        className="card max-h-[85vh] w-full max-w-lg overflow-y-auto p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[var(--texto)]">Casar boleto com nota(s)</h3>
            <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]" title={a.nome ?? ''}>
              {a.nome ?? 'boleto'}
              {a.valor_centavos !== null && <> · <span className="font-medium">{dinheiro(a.valor_centavos)}</span></>}
              {a.vencimento && <> · vence {dataBr(a.vencimento)}</>}
            </p>
          </div>
          <button
            type="button"
            onClick={onFechar}
            className="rounded-full p-2 text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
            aria-label="Fechar"
          >
            <X size={16} />
          </button>
        </div>

        <label className="mt-4 flex items-center gap-2 rounded-2xl border border-[var(--separador-forte)] bg-[var(--fundo-elevado)] px-3 py-2">
          <MagnifyingGlass size={15} className="shrink-0 text-[var(--texto-2)]" aria-hidden />
          <input
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por emitente, número ou chave…"
            className="w-full bg-transparent text-sm text-[var(--texto)] outline-none"
            autoFocus
          />
        </label>
        {!buscaDeb && a.cnpj_beneficiario && (
          <p className="mt-1.5 text-[11px] text-[var(--texto-2)]">
            Mostrando as notas do CNPJ do beneficiário ({fmtCnpj(a.cnpj_beneficiario)}) — busque acima pra achar outras.
          </p>
        )}

        <div className="mt-3 max-h-64 divide-y divide-[var(--separador)] overflow-y-auto rounded-2xl border border-[var(--separador)]">
          {isPending && (buscaDeb || a.cnpj_beneficiario) ? (
            <div className="skeleton m-3 h-8" />
          ) : notas.length === 0 ? (
            <p className="p-4 text-sm text-[var(--texto-2)]">
              {buscaDeb || a.cnpj_beneficiario
                ? 'Nenhuma nota encontrada — tente buscar pelo número ou pelo nome do fornecedor.'
                : 'Digite acima pra buscar a nota.'}
            </p>
          ) : (
            notas.map((n) => (
              <label
                key={n.id}
                className="flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <input
                  type="checkbox"
                  checked={escolhidas.has(n.id)}
                  onChange={() =>
                    alternar(n.id, { numero: n.numero, valor: n.valor, emitente: n.emitente_nome })
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[var(--texto)]">
                    NF {n.numero ?? 's/nº'} · {n.emitente_nome ?? '(sem emitente)'}
                  </span>
                  <span className="block text-xs text-[var(--texto-2)]">
                    {n.valor !== null ? dinheiro(n.valor) : 'sem valor'} · {STATUS_LABEL[n.status] ?? n.status}
                  </span>
                </span>
              </label>
            ))
          )}
        </div>

        {escolhidas.size > 0 && (
          <div
            className={`mt-3 rounded-2xl px-3 py-2 text-xs ${
              valorBate ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'
            }`}
          >
            {escolhidas.size} nota(s) · soma {dinheiro(soma)}
            {a.valor_centavos !== null &&
              (valorBate
                ? ' — bate exatamente com o boleto.'
                : ` — o boleto é ${dinheiro(a.valor_centavos)} (diferente; pode ser parcela/juros — você decide).`)}
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onFechar}
            className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => casar.mutate()}
            disabled={escolhidas.size === 0 || casar.isPending}
            className="rounded-full bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {casar.isPending
              ? 'Casando…'
              : `Casar com ${escolhidas.size || '…'} nota(s)`}
          </button>
        </div>
      </div>
    </div>
  )
}

function Linha({
  a,
  corChip,
  comAcoes,
}: {
  a: AnexoEmail
  corChip: string
  /** quais ações mostrar nesta seção */
  comAcoes?: { excluir?: boolean; reprocessar?: boolean; descartar?: boolean; casar?: boolean }
}) {
  const qc = useQueryClient()
  const [confirmando, setConfirmando] = useState<'excluir' | 'descartar' | null>(null)
  const [bloquear, setBloquear] = useState(false)
  const [casando, setCasando] = useState(false)

  // Boleto que casou com VÁRIAS notas: a lista completa vem em notas_json.
  const notasCasadas = useMemo(() => {
    if (!a.notas_json) return null
    try {
      const lista = JSON.parse(a.notas_json) as { id: string; numero: string | null }[]
      return Array.isArray(lista) && lista.length > 1 ? lista : null
    } catch {
      return null
    }
  }, [a.notas_json])

  // As ações daqui ESCREVEM em notas (casar/reprocessar/ler-ia gravam
  // vencimento e PDF, e até CRIAM nota) — sem invalidar ['notas']/['mesa'],
  // a lista de Notas e a Mesa ficavam mentindo até um F5.
  const invalidar = (notaId?: string | null) => {
    void qc.invalidateQueries({ queryKey: ['emails'] })
    void qc.invalidateQueries({ queryKey: ['notas'] })
    void qc.invalidateQueries({ queryKey: ['mesa'] })
    if (notaId) void qc.invalidateQueries({ queryKey: ['nota', notaId] })
  }
  // ⚠️ TODA mutation com onError: falha silenciosa (o backend devolve 400 com
  // mensagens úteis) fazia o usuário clicar de novo achando que não pegou.
  const erroToast = (e: unknown) =>
    toast.error(e instanceof Error ? e.message : 'Não foi possível concluir a ação.')
  const excluir = useMutation({
    mutationFn: () => excluirAnexoEmail(a.hash),
    onSuccess: () => {
      toast.success('Excluído.')
      invalidar()
    },
    onError: erroToast,
  })
  const reprocessar = useMutation({
    mutationFn: () => reprocessarAnexoEmail(a.hash),
    onSuccess: (r) => {
      toast.success(
        r.resultado.startsWith('casado')
          ? 'Casou com uma nota!'
          : `Reprocessado — resultado: ${rotulo(r.resultado)}.`,
      )
      invalidar(r.nota_id)
    },
    onError: erroToast,
  })
  // Freio de custo (10/08): com o fim da leitura automática de todo anexo,
  // este botão é o gasto SOB DEMANDA — a IA olha ESTE documento agora.
  const lerIa = useMutation({
    mutationFn: () => lerAnexoComIa(a.hash),
    onSuccess: (r) => {
      if (r.nota_id) toast.success('A IA leu e a nota foi cadastrada!')
      else if (r.descartado) toast.success('A IA reconheceu um comprovante — foi pros descartados.')
      else if (r.classe) toast.success(`A IA classificou como "${r.classe}" (${r.confianca ?? '?'}%).`)
      else toast.info(r.detalhe ?? 'A IA olhou, mas não mudou nada.')
      invalidar(r.nota_id)
    },
    onError: erroToast,
  })
  const descartar = useMutation({
    mutationFn: () => descartarAnexoEmail(a.hash, bloquear),
    onSuccess: (r) => {
      toast.success(
        r.bloqueado
          ? `Descartado — o CNPJ ${fmtCnpj(r.bloqueado)} não gera mais pendência.`
          : 'Descartado.',
      )
      setConfirmando(null)
      setBloquear(false)
      invalidar()
    },
    onError: erroToast,
  })

  const ehXmlRow = a.resultado?.startsWith('xml') ?? false
  const notaEhPdf = a.nota_arquivo_r2_key?.toLowerCase().endsWith('.pdf') ?? false
  const podeVerNf = !!a.nota_id && (a.nota_tem_danfe === 1 || notaEhPdf)

  function ver() {
    const janela = window.open('', '_blank')
    abrirArquivoProtegido(caminhoAnexoEmail(a.hash), janela).catch(() =>
      toast.error('Não foi possível abrir o arquivo.'),
    )
  }

  function verNf() {
    if (!a.nota_id) return
    // DANFE quando existe (NF-e XML); senão o documento original (nota em PDF).
    const caminho = a.nota_tem_danfe === 1 ? caminhoDanfe(a.nota_id) : caminhoArquivoNota(a.nota_id)
    const janela = window.open('', '_blank')
    abrirArquivoProtegido(caminho, janela).catch(() =>
      toast.error('Não foi possível abrir a nota fiscal.'),
    )
  }

  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-[var(--texto)]" title={a.nome ?? ''}>
            {a.nome ?? '(sem nome)'}
            {a.valor_centavos !== null &&
              (a.valor_centavos > VALOR_ILEGIVEL ? (
                // Valor impossível pra um boleto único = a leitura pegou
                // números soltos. Melhor dizer que não deu do que informar
                // R$ 12 milhões com cara de fato.
                <span
                  className="ml-2 font-normal text-[var(--texto-3)]"
                  title={`A leitura devolveu ${dinheiro(a.valor_centavos)} — valor impossível pra um boleto. Abra o arquivo pra conferir.`}
                >
                  valor ilegível
                </span>
              ) : (
                <span className="ml-2 font-normal text-[var(--texto-2)]">{dinheiro(a.valor_centavos)}</span>
              ))}
          </p>
          <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]" title={a.assunto ?? ''}>
            {a.assunto ?? '(sem assunto)'} · {a.remetente ?? ''} · {dataHoraBr(a.criado_em)}
            {a.cnpj_beneficiario
              ? ` · ${a.beneficiario_nome ? `${a.beneficiario_nome} · ` : ''}${fmtCnpj(a.cnpj_beneficiario)}`
              : ''}
          </p>
        </div>
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          {/* Vencimento na FILA (não só depois de casado): é o dado que decide
              a urgência — sem ele, boleto vencendo amanhã parecia igual aos
              outros. Casado já mostra a data no chip azul da NF. */}
          {!a.resultado?.startsWith('casado') && <ChipVencimento venc={a.vencimento} />}
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${corChip}`}>
            {rotulo(a.resultado)}
          </span>
          {notasCasadas ? (
            // um boleto pra VÁRIAS notas — um chip por nota
            notasCasadas.map((n) => (
              <Link
                key={n.id}
                to={`/notas/${n.id}`}
                className="rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
              >
                NF {n.numero ?? 's/nº'}
              </Link>
            ))
          ) : a.nota_id ? (
            <Link
              to={`/notas/${a.nota_id}`}
              className="rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
            >
              {a.nota_numero ? `NF ${a.nota_numero}` : 'Abrir nota'}
              {a.boleto_vencimento ? ` · vence ${dataBr(a.boleto_vencimento)}` : ''}
            </Link>
          ) : null}
          {a.r2_key && !ehXmlRow && (
            <BotaoMini onClick={ver} tom="acao" title="Ver o arquivo que chegou no email">
              <Eye size={13} /> {a.resultado?.startsWith('casado') ? 'Ver boleto' : 'Ver'}
            </BotaoMini>
          )}
          {podeVerNf && (
            <BotaoMini onClick={verNf} tom="acao" title="Ver a nota fiscal (DANFE)">
              <FileText size={13} /> Ver NF
            </BotaoMini>
          )}
          {comAcoes?.casar &&
            !a.resultado?.startsWith('casado') &&
            (a.nome?.toLowerCase().endsWith('.pdf') ?? false) && (
            <BotaoMini
              onClick={() => setCasando(true)}
              tom="acao"
              title="Escolher na mão qual(is) nota(s) este boleto paga"
            >
              <Handshake size={13} /> Casar com nota…
            </BotaoMini>
          )}
          {comAcoes?.reprocessar && a.r2_key && (
            <BotaoMini
              onClick={() => reprocessar.mutate()}
              disabled={reprocessar.isPending}
              title="Ler de novo e tentar casar com uma nota (útil quando a nota chegou depois)"
            >
              {reprocessar.isPending ? 'Lendo…' : 'Reprocessar'}
            </BotaoMini>
          )}
          {comAcoes?.reprocessar &&
            a.r2_key &&
            !ehXmlRow &&
            !a.nota_id &&
            !a.resultado?.startsWith('casado') && (
            <BotaoMini
              onClick={() => lerIa.mutate()}
              disabled={lerIa.isPending}
              tom="acao"
              title="Mandar a IA ler ESTE documento agora (gasta 1 leitura do teto diário)"
            >
              <Sparkle size={13} /> {lerIa.isPending ? 'Lendo…' : 'Ler com IA'}
            </BotaoMini>
          )}
          {comAcoes?.descartar && (
            <BotaoMini onClick={() => setConfirmando('descartar')} tom="perigo">
              <Prohibit size={13} /> Descartar
            </BotaoMini>
          )}
          {comAcoes?.excluir && (
            <BotaoMini onClick={() => setConfirmando('excluir')} tom="perigo">
              <Trash size={13} /> Excluir
            </BotaoMini>
          )}
        </span>
      </div>

      {confirmando === 'excluir' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-red-50 px-3 py-2">
          <span className="text-xs text-red-800">Excluir este registro e o arquivo guardado?</span>
          <BotaoMini onClick={() => excluir.mutate()} tom="perigo" disabled={excluir.isPending}>
            {excluir.isPending ? 'Excluindo…' : 'Sim, excluir'}
          </BotaoMini>
          <BotaoMini onClick={() => setConfirmando(null)}>Cancelar</BotaoMini>
        </div>
      )}

      {confirmando === 'descartar' && (
        <div className="mt-2 flex flex-wrap items-center gap-3 rounded-xl bg-red-50 px-3 py-2">
          <label className="flex items-center gap-1.5 text-xs text-red-800">
            <input
              type="checkbox"
              checked={bloquear}
              onChange={(e) => setBloquear(e.target.checked)}
              disabled={!a.cnpj_beneficiario}
            />
            {a.cnpj_beneficiario
              ? `Bloquear o fornecedor ${fmtCnpj(a.cnpj_beneficiario)} (boleto dele não incomoda mais)`
              : 'Sem CNPJ legível — só descartar'}
          </label>
          <BotaoMini onClick={() => descartar.mutate()} tom="perigo" disabled={descartar.isPending}>
            {descartar.isPending ? 'Descartando…' : 'Confirmar'}
          </BotaoMini>
          <BotaoMini
            onClick={() => {
              setConfirmando(null)
              // cancelar TEM que desmarcar o bloqueio — senão o próximo
              // "Confirmar" bloqueava o fornecedor sem intenção
              setBloquear(false)
            }}
          >
            Cancelar
          </BotaoMini>
        </div>
      )}

      {casando && <ModalCasarBoleto a={a} onFechar={() => setCasando(false)} />}
    </div>
  )
}

/** Uma seção da área, paginada no servidor (25 por página) — cada uma tem a
 *  própria página e o próprio Paginador, pra tela nunca baixar tudo de uma vez. */
function ListaSecao({
  secao,
  corChip,
  comAcoes,
  vazio,
}: {
  secao: SecaoBoletos
  corChip: string
  comAcoes?: { excluir?: boolean; reprocessar?: boolean; descartar?: boolean; casar?: boolean }
  vazio: string
}) {
  const [pagina, setPagina] = useState(1)
  const { data, isPending, isError, refetch } = useSecaoBoletos(secao, pagina)

  // Página presa no vazio: excluir/reprocessar os últimos itens da página 3
  // deixava "nada aqui" SEM paginador (early-return abaixo) e sem volta a não
  // ser F5. O clamp traz de volta pra última página que existe.
  useEffect(() => {
    const totalPaginas = Math.max(1, data?.paginacao?.total_paginas ?? 1)
    if (data && pagina > totalPaginas) setPagina(totalPaginas)
  }, [data, pagina])

  if (isPending) {
    return <div className="skeleton my-3 h-10 w-full" />
  }
  // Falha de rede NÃO pode virar "está tudo em dia" — numa tela cuja função é
  // mostrar pendência, "falhei" e "não há nada" são coisas opostas.
  if (isError) {
    return (
      <p className="py-4 text-sm text-red-700">
        Não consegui carregar esta lista (pode ser a conexão).{' '}
        <button type="button" onClick={() => void refetch()} className="font-semibold underline">
          Tentar de novo
        </button>
      </p>
    )
  }
  const itens = data?.itens ?? []
  if (itens.length === 0) {
    return <p className="py-4 text-sm text-[var(--texto-2)]">{vazio}</p>
  }
  return (
    <>
      {itens.map((a) => (
        <Linha key={a.hash} a={a} corChip={corChip} comAcoes={comAcoes} />
      ))}
      {data?.paginacao && data.paginacao.total_paginas > 1 && (
        <Paginador
          pagina={data.paginacao.pagina}
          totalPaginas={data.paginacao.total_paginas}
          total={data.paginacao.total}
          onMudar={setPagina}
          rotulo={{ singular: 'arquivo', plural: 'arquivos' }}
          className="py-3"
        />
      )}
    </>
  )
}

export default function Boletos() {
  useTitulo('Boletos · AutorizaNF')
  const qc = useQueryClient()
  const { data, isPending, isError } = useAreaBoletos()
  const { data: bloqueios = [] } = useBloqueiosBoleto()
  const desbloquear = useMutation({
    mutationFn: (cnpj: string) => desbloquearBoleto(cnpj),
    onSuccess: () => {
      toast.success('Fornecedor desbloqueado — boletos dele voltam a ser avaliados.')
      void qc.invalidateQueries({ queryKey: ['emails'] })
    },
    onError: (e) =>
      toast.error(e instanceof Error ? e.message : 'Não foi possível desbloquear.'),
  })

  if (isPending) {
    return (
      <div className="animate-fade-in space-y-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="card p-6">
            <div className="skeleton h-5 w-56" />
            <div className="skeleton mt-3 h-4 w-full" />
          </div>
        ))}
      </div>
    )
  }
  if (isError || !data) {
    return <div className="card p-8 text-center text-sm text-[var(--texto-2)]">Não consegui carregar a área de boletos.</div>
  }

  const { contagens, resumo, placar } = data

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Boletos</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Tudo que chegou em <span className="font-medium">boletos@boletosbluetransportes.com</span>.
          O sistema lê a linha digitável e casa com a nota sozinho — email nunca aprova nem paga nada.
          {resumo && resumo.emails_ignorados > 0 && (
            // honesto: com o funil aberto (06/08) ninguém é barrado por
            // remetente — 'ignorado' hoje é email sem anexo/link aproveitável
            <> {resumo.emails_ignorados} email(s) sem anexo aproveitável foram só registrados.</>
          )}
        </p>
      </div>

      {/* PLACAR — o servidor sempre mandou estes números e a tela jogava
          fora. "Tem R$ X parado esperando você" é o que ordena a atenção. */}
      {placar && placar.boletos_lidos > 0 && (
        <div className="card flex flex-wrap items-center gap-x-8 gap-y-3 p-4">
          <div>
            <p className="text-xs text-[var(--texto-2)]">Parado esperando decisão</p>
            <p
              className={`text-xl font-semibold ${
                placar.parado_centavos > 0 ? 'text-amber-700' : 'text-[var(--texto)]'
              }`}
            >
              {dinheiro(placar.parado_centavos)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[var(--texto-2)]">Boletos lidos</p>
            <p className="text-xl font-semibold text-[var(--texto)]">{placar.boletos_lidos}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--texto-2)]">Casaram sozinhos</p>
            <p className="text-xl font-semibold text-green-700">{placar.casados}</p>
          </div>
          <div>
            <p className="text-xs text-[var(--texto-2)]">Esperando você</p>
            <p className="text-xl font-semibold text-amber-700">{placar.pendentes}</p>
          </div>
          {placar.valores_ilegiveis > 0 && (
            <p className="text-xs text-[var(--texto-2)]">
              {placar.valores_ilegiveis} item(ns) com valor ilegível não entram na soma — abra o
              arquivo pra conferir.
            </p>
          )}
        </div>
      )}

      {/* 1 — A FILA DE TRABALHO. Vem PRIMEIRO de propósito: é a única seção
             que espera decisão sua. Ordenada por DINHEIRO no servidor, e o que
             a IA já reconheceu como não-boleto (comprovante, OS, lixo) nem
             aparece aqui — foi isso que derrubou a fila de 155 pra 15 itens. */}
      <div className="card overflow-hidden border-l-4 border-l-amber-500 p-0">
        <div className="p-5 pb-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-amber-700">
            <Question size={20} weight="fill" aria-hidden />
            Precisa de você — {contagens?.precisa ?? 0}
          </h2>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Boleto lido sem nota que case, e guias de tributo. Veja o arquivo, aponte a
            nota certa, reprocesse quando ela chegar, ou descarte — com a opção de
            bloquear o fornecedor. Quem vence primeiro aparece no topo.
          </p>
        </div>
        <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
          <ListaSecao
            secao="precisa"
            corChip="bg-amber-100 text-amber-800"
            comAcoes={{ reprocessar: true, descartar: true, casar: true }}
            vazio="Nada esperando por você."
          />
        </div>
      </div>

      {/* 2 — CASADOS (certeza) */}
      <div className="card overflow-hidden border-l-4 border-l-green-500 p-0">
        <div className="p-5 pb-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-green-700">
            <CheckCircle size={20} weight="fill" aria-hidden />
            Casados com a nota — {contagens?.casados ?? 0}
          </h2>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Boleto lido, nota encontrada, vencimento preenchido e PDF anexado. Nada a fazer.
          </p>
        </div>
        <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
          <ListaSecao secao="casados" corChip="bg-green-100 text-green-800" vazio="Nenhum ainda." />
        </div>
      </div>

      {/* Documento que chegou só como LINK (fatura de concessionária, etc.) */}
      {(contagens?.links ?? 0) > 0 && (
        <div className="card p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--texto)]">
            <LinkSimple size={20} aria-hidden />
            Documento atrás de link — {contagens?.links ?? 0}
          </h2>
          <div className="mt-2 divide-y divide-[var(--separador)]">
            <ListaSecao
              secao="links"
              corChip="bg-sky-100 text-sky-700"
              comAcoes={{ reprocessar: true, descartar: true }}
              vazio="Nenhum."
            />
          </div>
        </div>
      )}

      {/* Notas fiscais que entraram por este canal (XML ou PDF) */}
      {(contagens?.notas ?? 0) > 0 && (
        <div className="card p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--texto)]">
            <EnvelopeSimple size={20} aria-hidden />
            Viraram nota no sistema — {contagens?.notas ?? 0}
          </h2>
          <div className="mt-2 divide-y divide-[var(--separador)]">
            <ListaSecao
              secao="notas"
              corChip="bg-blue-100 text-blue-700"
              comAcoes={{ reprocessar: true }}
              vazio="Nenhum ainda."
            />
          </div>
        </div>
      )}

      {/* Fornecedores bloqueados */}
      {bloqueios.length > 0 && (
        <div className="card p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--texto)]">
            <Prohibit size={20} aria-hidden />
            Fornecedores bloqueados — {bloqueios.length}
          </h2>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Boleto destes CNPJs vai direto pros descartados, sem aviso. Desbloquear volta ao normal.
          </p>
          <div className="mt-2 divide-y divide-[var(--separador)]">
            {bloqueios.map((b) => (
              <div key={b.cnpj} className="flex items-center justify-between gap-3 py-2">
                <p className="min-w-0 truncate text-sm text-[var(--texto)]">
                  {fmtCnpj(b.cnpj)}
                  {b.nome && <span className="ml-2 text-xs text-[var(--texto-2)]">{b.nome}</span>}
                </p>
                <BotaoMini onClick={() => desbloquear.mutate(b.cnpj)} disabled={desbloquear.isPending}>
                  Desbloquear
                </BotaoMini>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3 — DESCARTADOS (recolhido) */}
      <Colapsavel
        titulo={`Descartados — ${contagens?.descartados ?? 0} (imagens, comprovantes, PDFs que não são boleto, bloqueados)`}
        id="boletos-descartados"
      >
        <div className="divide-y divide-[var(--separador)]">
          <ListaSecao
            secao="descartados"
            corChip="bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]"
            comAcoes={{ excluir: true, reprocessar: true, casar: true }}
            vazio="Nada descartado."
          />
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-[var(--texto-2)]">
          <Trash size={13} aria-hidden />
          Excluir aqui remove só o registro e o arquivo guardado — o email original permanece na
          caixa de quem mandou.
        </p>
      </Colapsavel>
      <p className="flex items-center gap-1.5 text-xs text-[var(--texto-2)]">
        <FileX size={13} aria-hidden />
        Boleto duplicado (mesmo arquivo mandado 2x) é reconhecido e não aparece de novo.
      </p>
    </div>
  )
}
