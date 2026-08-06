// Área BOLETOS (29/07/2026, pedido do Guilherme): a vitrine do que chegou em
// boletos@boletosbluetransportes.com — casados (certeza), precisam de
// avaliação, e descartados. Ações (0070): VER o arquivo, EXCLUIR inútil,
// REPROCESSAR ("puxar de volta" — ex.: a nota chegou depois do boleto) e
// DESCARTAR com opção de BLOQUEAR o fornecedor (CNPJ do beneficiário nunca
// mais gera pendência). Email continua nunca decidindo nada.
import { useState } from 'react'
import { Bank, CheckCircle, EnvelopeSimple, Eye, FileText, FileX, LinkSimple, MagnifyingGlass, Prohibit, Question, Sparkle, Trash } from '@phosphor-icons/react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAreaBoletos, useBloqueiosBoleto } from '../hooks/queries'
import { dataBr, dataHoraBr, dinheiro, cnpj as fmtCnpj } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import {
  abrirArquivoProtegido,
  caminhoAnexoEmail,
  caminhoArquivoNota,
  caminhoDanfe,
  confirmarClasseAnexo,
  descartarAnexoEmail,
  desbloquearBoleto,
  excluirAnexoEmail,
  obterTriagemIa,
  reprocessarAnexoEmail,
  sugerirNotasParaAnexo,
  vincularAnexoANota,
  type AnexoEmail,
  type AnexoTriagem,
} from '../lib/api'
import Colapsavel from '../components/Colapsavel'

const ROTULO_XML: Record<string, string> = {
  'xml:criada': 'XML virou nota no sistema',
  'xml:duplicada': 'XML — a nota já estava no sistema',
  'xml:ignorada': 'XML ignorado (não é nota a pagar)',
  'xml:guardado_lixeira': 'XML na lixeira da importação (revisar)',
  'xml:erro': 'XML com erro de leitura',
}

const ROTULO_RESULTADO: Record<string, string> = {
  casado: 'casado com a nota',
  'casado:parcela': 'casado (boleto parcelado)',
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
  'descartado_auto:comprovante': 'comprovante de descarga/chapa (descartado pela IA)',
  'nota:criada': 'virou NOTA no sistema (com o PDF)',
  'nota:duplicada': 'a nota já estava no sistema',
  pdf_nao_e_nota: 'PDF que não é nota nem boleto',
  'link:pendente': 'documento está atrás de link',
  'link:nao_e_pdf': 'link não entrega o PDF direto (portal com login/JS)',
  'link:nao_respondeu': 'o site do fornecedor não respondeu',
  'link:http_erro': 'o site recusou o acesso',
  'link:grande_demais': 'arquivo grande demais',
  'link:url_insegura': 'link fora do padrão seguro',
  'guia:gnre': 'GNRE — tributo estadual',
  'guia:darf': 'DARF — tributo federal',
  'guia:das': 'DAS — Simples Nacional',
  'guia:gps': 'GPS — Previdência',
  'guia:fgts': 'FGTS (GRF)',
  'guia:dae': 'DAE — tributo estadual',
  'guia:gare': 'GARE — tributo de SP',
}

function rotulo(r: string | null): string {
  if (!r) return '—'
  if (ROTULO_RESULTADO[r]) return ROTULO_RESULTADO[r]
  if (ROTULO_XML[r]) return ROTULO_XML[r]
  // Subtipo de XML novo/desconhecido: honesto, não afirma que virou nota.
  if (r.startsWith('xml')) return 'XML recebido'
  if (r.startsWith('guia')) return 'guia de tributo'
  return r
}

const ROTULO_CLASSE: Record<string, string> = {
  boleto: 'boleto',
  fatura: 'fatura',
  guia: 'guia de tributo',
  danfe: 'nota fiscal (DANFE)',
  os: 'ordem de serviço',
  comprovante: 'comprovante/recibo',
  outro: 'não identificado',
}

/** Chip do MODO SOMBRA (Fase 2): o que a IA acha que o documento é. Ela ainda
 *  não age — o chip existe justamente pra medirmos a taxa de acerto. */
function ChipSombra({ a }: { a: Pick<AnexoEmail, 'classe_sugerida' | 'confianca' | 'campos_ia'> }) {
  if (!a.classe_sugerida || a.classe_sugerida === 'outro') return null
  let detalhe = ''
  try {
    const campos = a.campos_ia ? (JSON.parse(a.campos_ia) as { descricao?: string | null; valor_centavos?: number | null; vencimento?: string | null }) : null
    if (campos?.descricao) detalhe = campos.descricao
    if (campos?.valor_centavos) detalhe += `${detalhe ? ' · ' : ''}${dinheiro(campos.valor_centavos)}`
    if (campos?.vencimento) detalhe += `${detalhe ? ' · vence ' : 'vence '}${dataBr(campos.vencimento)}`
  } catch {
    // campos_ia malformado: só o chip básico
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800"
      title={`Sugestão da IA em modo sombra (ela ainda não age — estamos medindo o acerto).${detalhe ? ` ${detalhe}` : ''}`}
    >
      <Sparkle size={11} weight="fill" aria-hidden />
      IA: {ROTULO_CLASSE[a.classe_sugerida] ?? a.classe_sugerida} · {a.confianca ?? 0}%
    </span>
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

function Linha({
  a,
  corChip,
  comAcoes,
}: {
  a: AnexoEmail
  corChip: string
  /** quais ações mostrar nesta seção */
  comAcoes?: { excluir?: boolean; reprocessar?: boolean; descartar?: boolean; vincular?: boolean }
}) {
  const qc = useQueryClient()
  const [confirmando, setConfirmando] = useState<'excluir' | 'descartar' | null>(null)
  const [bloquear, setBloquear] = useState(false)
  const [vinculando, setVinculando] = useState(false)

  const invalidar = () => void qc.invalidateQueries({ queryKey: ['emails'] })
  const excluir = useMutation({
    mutationFn: () => excluirAnexoEmail(a.hash),
    onSuccess: () => {
      toast.success('Excluído.')
      invalidar()
    },
  })
  const reprocessar = useMutation({
    mutationFn: () => reprocessarAnexoEmail(a.hash),
    onSuccess: (r) => {
      toast.success(
        r.resultado.startsWith('casado')
          ? 'Casou com uma nota!'
          : `Reprocessado — resultado: ${rotulo(r.resultado)}.`,
      )
      invalidar()
    },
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
      invalidar()
    },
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
            {a.valor_centavos !== null && (
              <span className="ml-2 font-normal text-[var(--texto-2)]">{dinheiro(a.valor_centavos)}</span>
            )}
          </p>
          <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]" title={a.assunto ?? ''}>
            {a.assunto ?? '(sem assunto)'} · {a.remetente ?? ''} · {dataHoraBr(a.criado_em)}
            {a.cnpj_beneficiario ? ` · beneficiário ${fmtCnpj(a.cnpj_beneficiario)}` : ''}
          </p>
        </div>
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${corChip}`}>
            {rotulo(a.resultado)}
          </span>
          <ChipSombra a={a} />
          {a.nota_id && (
            <Link
              to={`/notas/${a.nota_id}`}
              className="rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
            >
              {a.nota_numero ? `NF ${a.nota_numero}` : 'Abrir nota'}
              {a.boleto_vencimento ? ` · vence ${dataBr(a.boleto_vencimento)}` : ''}
            </Link>
          )}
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
          {comAcoes?.vincular && (
            <BotaoMini
              onClick={() => setVinculando((v) => !v)}
              tom="acao"
              title="Ligar este boleto a uma nota já no sistema (o vencimento entra sozinho)"
            >
              <LinkSimple size={13} /> {vinculando ? 'Fechar' : 'Vincular a uma nota'}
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
          <BotaoMini onClick={() => setConfirmando(null)}>Cancelar</BotaoMini>
        </div>
      )}

      {vinculando && (
        <PickerVincular
          hash={a.hash}
          onDone={() => {
            setVinculando(false)
            invalidar()
          }}
        />
      )}
    </div>
  )
}

// Item B — picker de "vincular a uma nota": busca + lista de candidatas, cada
// uma com um botão que liga o boleto e preenche o vencimento (o humano decide).
function PickerVincular({ hash, onDone }: { hash: string; onDone: () => void }) {
  const [q, setQ] = useState('')
  const candidatas = useQuery({
    queryKey: ['emails', 'candidatas', hash, q] as const,
    queryFn: () => sugerirNotasParaAnexo(hash, q),
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  })
  const vincular = useMutation({
    mutationFn: (notaId: string) => vincularAnexoANota(hash, notaId),
    onSuccess: (r) => {
      toast.success(`Vinculado à NF ${r.numero ?? r.nota_id} — vencimento e arquivo preenchidos.`)
      onDone()
    },
    onError: () => toast.error('Não foi possível vincular. A nota ainda está a pagar?'),
  })

  const lista = candidatas.data?.candidatas ?? []
  return (
    <div className="mt-2 rounded-xl bg-blue-50/70 p-3">
      <div className="flex items-center gap-2">
        <MagnifyingGlass size={14} className="text-blue-700" aria-hidden />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por nº da nota, fornecedor ou CNPJ…"
          className="w-full rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-blue-400"
        />
      </div>
      {!q && (
        <p className="mt-1.5 text-[11px] text-[var(--texto-2)]">
          Sugeridas por CNPJ do beneficiário e valor do boleto. Digite pra buscar outra.
        </p>
      )}
      <div className="mt-2 max-h-72 divide-y divide-blue-100 overflow-y-auto">
        {candidatas.isPending ? (
          <p className="py-3 text-xs text-[var(--texto-2)]">Buscando…</p>
        ) : lista.length === 0 ? (
          <p className="py-3 text-xs text-[var(--texto-2)]">Nenhuma nota a pagar encontrada.</p>
        ) : (
          lista.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-[var(--texto)]">
                  NF {n.numero ?? 's/nº'} · {n.emitente_nome ?? 'sem nome'}
                </p>
                <p className="truncate text-[11px] text-[var(--texto-2)]">
                  {n.valor !== null ? dinheiro(n.valor) : 'sem valor'}
                  {n.emitente_cnpj ? ` · ${fmtCnpj(n.emitente_cnpj)}` : ''}
                  {n.boleto_vencimento ? ` · já vence ${dataBr(n.boleto_vencimento)}` : ' · sem vencimento'}
                </p>
              </div>
              <BotaoMini
                onClick={() => vincular.mutate(n.id)}
                tom="acao"
                disabled={vincular.isPending}
                title="Ligar este boleto a esta nota"
              >
                <LinkSimple size={13} /> Vincular
              </BotaoMini>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

// Fase 2, fatia 2 — TRIAGEM: cada sugestão da IA vira uma pergunta de 1 clique.
// Confirmar mede a acurácia (o número que decide quando ligar ações) e, com o
// "ensinar" marcado, grava a regra por CNPJ (o próximo documento daquele CNPJ
// já entra classificado com 100%).
function LinhaTriagem({
  a,
  onConfirmar,
  confirmando,
}: {
  a: AnexoTriagem
  onConfirmar: (classe: string, aprender: boolean) => void
  confirmando: boolean
}) {
  const [aprender, setAprender] = useState(false)
  const temCnpj = !!a.cnpj_beneficiario || !!(a.campos_ia && a.campos_ia.includes('"cnpj":"'))

  function ver() {
    const janela = window.open('', '_blank')
    abrirArquivoProtegido(caminhoAnexoEmail(a.hash), janela).catch(() =>
      toast.error('Não foi possível abrir o arquivo.'),
    )
  }

  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-[var(--texto)]" title={a.nome ?? ''}>
            {a.nome ?? '(sem nome)'}
            {a.valor_centavos !== null && (
              <span className="ml-2 font-normal text-[var(--texto-2)]">{dinheiro(a.valor_centavos)}</span>
            )}
          </p>
          <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]" title={a.assunto ?? ''}>
            {a.assunto ?? '(sem assunto)'} · {dataHoraBr(a.criado_em)}
          </p>
        </div>
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          <ChipSombra a={a} />
          {a.r2_key && (
            <BotaoMini onClick={ver} tom="acao" title="Ver o arquivo">
              <Eye size={13} /> Ver
            </BotaoMini>
          )}
          <BotaoMini
            onClick={() => onConfirmar(a.classe_sugerida ?? 'outro', aprender)}
            tom="acao"
            disabled={confirmando}
            title="A IA acertou — confirma a classe sugerida"
          >
            <CheckCircle size={13} /> É isso
          </BotaoMini>
          <select
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) onConfirmar(e.target.value, aprender)
            }}
            disabled={confirmando}
            className="rounded-full border border-[var(--separador-forte)] bg-[var(--fundo-elevado)] px-2 py-1 text-xs text-[var(--texto-medio)]"
            title="A IA errou — diga o que o documento é de verdade"
          >
            <option value="" disabled>
              é outra coisa…
            </option>
            {Object.entries(ROTULO_CLASSE).map(([v, r]) => (
              <option key={v} value={v}>
                {r}
              </option>
            ))}
          </select>
        </span>
      </div>
      {temCnpj && (
        <label className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--texto-2)]">
          <input type="checkbox" checked={aprender} onChange={(e) => setAprender(e.target.checked)} />
          Ensinar: todo documento deste CNPJ é dessa classe (vale pros próximos)
        </label>
      )}
    </div>
  )
}

function SecaoTriagem() {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['emails', 'triagem'] as const,
    queryFn: obterTriagemIa,
    staleTime: 30_000,
  })
  const confirmar = useMutation({
    mutationFn: (p: { hash: string; classe: string; aprender: boolean }) =>
      confirmarClasseAnexo(p.hash, p.classe, p.aprender),
    onSuccess: (r) => {
      toast.success(
        r.aprendeu_cnpj
          ? `Confirmado — e aprendido: documento do CNPJ ${fmtCnpj(r.aprendeu_cnpj)} é "${ROTULO_CLASSE[r.classe] ?? r.classe}".`
          : 'Confirmado — cada conferência mede o acerto da IA.',
      )
      void qc.invalidateQueries({ queryKey: ['emails'] })
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Não consegui confirmar.'),
  })

  if (!data || (data.pendentes.length === 0 && data.acuracia.conferidos === 0)) return null
  const { pendentes, acuracia } = data
  const pct = acuracia.conferidos > 0 ? Math.round((acuracia.acertos / acuracia.conferidos) * 100) : null

  return (
    <div className="card overflow-hidden border-l-4 border-l-violet-500 p-0">
      <div className="p-5 pb-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-violet-700">
          <Sparkle size={20} weight="fill" aria-hidden />
          Triagem da IA (modo sombra) — {pendentes.length} pra conferir
        </h2>
        <p className="mt-1 text-xs text-[var(--texto-2)]">
          A IA classificou estes documentos mas AINDA NÃO AGE — cada confirmação sua mede o
          acerto dela e pode ensinar o sistema por CNPJ. Quando a taxa estiver alta, ligamos as
          ações automáticas (sempre com as travas do plano).
          {pct !== null && (
            <span className="ml-1 font-semibold text-violet-700">
              Até agora: {acuracia.acertos} de {acuracia.conferidos} conferidos certos ({pct}%).
            </span>
          )}
        </p>
      </div>
      <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
        {pendentes.length === 0 ? (
          <p className="py-4 text-sm text-[var(--texto-2)]">Nada pendente — tudo conferido.</p>
        ) : (
          pendentes.map((a) => (
            <LinhaTriagem
              key={a.hash}
              a={a}
              confirmando={confirmar.isPending}
              onConfirmar={(classe, aprender) => confirmar.mutate({ hash: a.hash, classe, aprender })}
            />
          ))
        )}
      </div>
    </div>
  )
}

/** Fase 6: linha de email que veio SÓ com link — mostra os links pra abrir. */
function LinhaComLinks({ a }: { a: AnexoEmail }) {
  const qc = useQueryClient()
  const [confirmando, setConfirmando] = useState(false)
  const descartar = useMutation({
    mutationFn: () => descartarAnexoEmail(a.hash, false),
    onSuccess: () => {
      toast.success('Descartado.')
      setConfirmando(false)
      void qc.invalidateQueries({ queryKey: ['emails'] })
    },
  })
  let links: string[] = []
  try {
    const campos = a.campos_ia ? (JSON.parse(a.campos_ia) as { links?: string[] }) : null
    links = campos?.links ?? []
  } catch {
    // campos_ia malformado: mostra só o registro
  }

  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-[var(--texto)]" title={a.assunto ?? ''}>
            {a.assunto ?? '(sem assunto)'}
          </p>
          <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]">
            {a.remetente ?? ''} · {dataHoraBr(a.criado_em)}
          </p>
        </div>
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          {links.slice(0, 2).map((url) => (
            <a
              key={url}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full bg-sky-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-sky-700"
              title={url}
            >
              <LinkSimple size={12} /> Abrir em {dominioCurto(url)}
            </a>
          ))}
          <BotaoMini onClick={() => setConfirmando(true)} tom="perigo">
            <Prohibit size={13} /> Descartar
          </BotaoMini>
        </span>
      </div>
      {confirmando && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-red-50 px-3 py-2">
          <span className="text-xs text-red-800">Descartar este aviso?</span>
          <BotaoMini onClick={() => descartar.mutate()} tom="perigo" disabled={descartar.isPending}>
            {descartar.isPending ? 'Descartando…' : 'Sim'}
          </BotaoMini>
          <BotaoMini onClick={() => setConfirmando(false)}>Cancelar</BotaoMini>
        </div>
      )}
    </div>
  )
}

/** "https://portal.energisa.com.br/fatura?x=1" -> "energisa.com.br" */
function dominioCurto(url: string): string {
  const m = url.match(/^https?:\/\/([^/:]+)/i)
  return m ? m[1].replace(/^www\./i, '') : 'link'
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

  const { casados, avaliar, guias, links, notas_email: notasEmail, xmls, descartados, placar, barrados } = data

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Boletos</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Tudo que chegou em <span className="font-medium">boletos@boletosbluetransportes.com</span>.
          O sistema lê a linha digitável e casa com a nota sozinho — email nunca aprova nem paga nada.
          Desde 06/08 <span className="font-medium">qualquer remetente é aceito</span> (fornecedor
          mandando direto também): quem filtra é o conteúdo — só entra boleto cujo pagador é a
          Barbieri/Blue e nota endereçada ao grupo.
        </p>
      </div>

      {/* Placar HONESTO: casados ÷ boletos DE VERDADE (não ÷ tudo que chega). */}
      {placar && placar.boletos_lidos > 0 && (
        <div className="card flex flex-wrap items-baseline gap-x-4 gap-y-1 p-4">
          <span className="text-lg font-semibold text-[var(--texto)]">
            {placar.casados} de {placar.boletos_lidos} boletos casaram sozinhos
          </span>
          <span className="text-sm text-[var(--texto-2)]">
            ({Math.round((placar.casados / placar.boletos_lidos) * 100)}%) · {placar.pendentes} aguardando avaliação
          </span>
          <span className="w-full text-[11px] text-[var(--texto-2)]">
            Conta só boleto DE VERDADE (lido) — o resto do que entra (XML, comprovante, DANFE) não é boleto.
          </span>
        </div>
      )}

      {/* 1 — CASADOS (certeza) */}
      <div className="card overflow-hidden border-l-4 border-l-green-500 p-0">
        <div className="p-5 pb-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-green-700">
            <CheckCircle size={20} weight="fill" aria-hidden />
            Casados com a nota — {casados.length}
          </h2>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Boleto lido, nota encontrada, vencimento preenchido e PDF anexado. Nada a fazer.
          </p>
        </div>
        <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
          {casados.length === 0 ? (
            <p className="py-4 text-sm text-[var(--texto-2)]">Nenhum ainda.</p>
          ) : (
            casados.map((a) => <Linha key={a.hash} a={a} corChip="bg-green-100 text-green-800" />)
          )}
        </div>
      </div>

      {/* 2 — PRECISAM DE AVALIAÇÃO */}
      <div className="card overflow-hidden border-l-4 border-l-amber-500 p-0">
        <div className="p-5 pb-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-amber-700">
            <Question size={20} weight="fill" aria-hidden />
            Precisam de avaliação — {avaliar.length}
          </h2>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Boleto lido mas sem nota que case (ou ambíguo/ilegível). Veja o arquivo, reprocesse
            quando a nota chegar, ou descarte — com a opção de bloquear o fornecedor.
          </p>
        </div>
        <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
          {avaliar.length === 0 ? (
            <p className="py-4 text-sm text-[var(--texto-2)]">Nenhuma pendência.</p>
          ) : (
            avaliar.map((a) => (
              <Linha
                key={a.hash}
                a={a}
                corChip="bg-amber-100 text-amber-800"
                comAcoes={{ vincular: true, reprocessar: true, descartar: true }}
              />
            ))
          )}
        </div>
      </div>

      {/* TRIAGEM da IA (Fase 2 — modo sombra): confirmar mede o acerto e ensina */}
      <SecaoTriagem />

      {/* NOTAS FISCAIS por email que NÃO estão no sistema (buraco da NFS-e) */}
      {notasEmail.length > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-rose-500 p-0">
          <div className="p-5 pb-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-rose-700">
              <FileText size={20} weight="fill" aria-hidden />
              Notas fiscais que chegaram por email — {notasEmail.length}
            </h2>
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              A IA reconheceu estes documentos como <strong>nota fiscal</strong> e não achou nenhuma
              nota no sistema com o mesmo CNPJ e valor. Costuma ser{' '}
              <strong>nota de serviço (NFS-e)</strong>, que o robô da Receita não busca — se for
              conta a pagar, cadastre pela tela Nova nota. Confira antes: pode ser nota que a
              própria Barbieri emitiu, ou carga transportada (aí é só descartar).
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
            {notasEmail.map((a) => (
              <Linha
                key={a.hash}
                a={a}
                corChip="bg-rose-100 text-rose-800"
                comAcoes={{ reprocessar: true, descartar: true }}
              />
            ))}
          </div>
        </div>
      )}

      {/* FASE 6 — documento ATRÁS DE LINK (email sem anexo) */}
      {links.length > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-sky-500 p-0">
          <div className="p-5 pb-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-sky-700">
              <LinkSimple size={20} weight="bold" aria-hidden />
              Documento atrás de link — {links.length}
            </h2>
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Estes emails vieram <strong>sem anexo</strong>: o fornecedor mandou só um link
              ("clique para ver sua fatura"). O sistema <strong>tenta baixar sozinho</strong> toda
              madrugada — quando o portal exige login ou navegador, ele não cede o PDF e a linha
              fica aqui com o motivo. Abra o link, baixe e reencaminhe pro boletos@ (aí entra
              normal). Dica: no portal da maioria dos fornecedores dá pra pedir a fatura{' '}
              <strong>anexada em PDF</strong>, e aí nunca mais precisa desse passo.
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
            {links.map((a) => (
              <LinhaComLinks key={a.hash} a={a} />
            ))}
          </div>
        </div>
      )}

      {/* GUIAS DE TRIBUTO (GNRE/DARF…) — dinheiro a pagar, balde próprio */}
      {guias.length > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-indigo-500 p-0">
          <div className="p-5 pb-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-indigo-700">
              <Bank size={20} weight="fill" aria-hidden />
              Guias de tributo — {guias.length}
            </h2>
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              GNRE, DARF e afins que chegaram por email. Não são boleto de fornecedor — são
              tributo pra pagar. Abra o arquivo pra pagar no banco; descarte quando resolver.
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)] px-5">
            {guias.map((a) => (
              <Linha
                key={a.hash}
                a={a}
                corChip="bg-indigo-100 text-indigo-800"
                comAcoes={{ reprocessar: true, descartar: true }}
              />
            ))}
          </div>
        </div>
      )}

      {/* XMLs que são nota no sistema (viraram nota agora OU já estavam) */}
      {xmls.length > 0 && (
        <div className="card p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--texto)]">
            <EnvelopeSimple size={20} aria-hidden />
            XMLs que são nota no sistema — {xmls.length}
          </h2>
          <div className="mt-2 divide-y divide-[var(--separador)]">
            {xmls.map((a) => (
              <Linha key={a.hash} a={a} corChip="bg-blue-100 text-blue-700" />
            ))}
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

      {/* Emails BARRADOS por remetente (informativo — o CT-e do multicte cai aqui) */}
      {barrados.length > 0 && (
        <Colapsavel
          titulo={`Emails barrados por remetente — ${barrados.length}`}
          id="boletos-barrados"
        >
          <div className="divide-y divide-[var(--separador)]">
            {barrados.map((b) => (
              <div key={b.remetente ?? 'sem'} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="min-w-0 flex-1 truncate text-sm text-[var(--texto)]" title={b.motivo ?? ''}>
                  {b.remetente ?? '(sem remetente)'}
                  <span className="ml-2 text-xs text-[var(--texto-2)]">{b.motivo ?? ''}</span>
                </p>
                <span className="shrink-0 rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--texto-2)]">
                  {b.total} email(s)
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-[var(--texto-2)]">
            <strong>Histórico:</strong> esses emails chegaram antes de 06/08, quando o sistema só
            aceitava remetente de dentro da empresa — foram descartados sem abrir. Hoje isso não
            acontece mais: qualquer remetente entra e o filtro é pelo conteúdo. Se algum destes era
            importante, peça pro fornecedor reenviar.
          </p>
        </Colapsavel>
      )}

      {/* 3 — DESCARTADOS (recolhido) */}
      <Colapsavel
        titulo={`Descartados — ${descartados.length} (imagens, PDFs que não são boleto, XML ignorado)`}
        id="boletos-descartados"
      >
        <div className="divide-y divide-[var(--separador)]">
          {descartados.length === 0 ? (
            <p className="py-3 text-sm text-[var(--texto-2)]">Nada descartado.</p>
          ) : (
            descartados.map((a) => (
              <Linha
                key={a.hash}
                a={a}
                corChip="bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]"
                comAcoes={{ excluir: true, reprocessar: true }}
              />
            ))
          )}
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
