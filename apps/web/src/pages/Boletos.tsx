// Área BOLETOS (29/07/2026, pedido do Guilherme): a vitrine do que chegou em
// boletos@boletosbluetransportes.com — casados (certeza), precisam de
// avaliação, e descartados. Ações (0070): VER o arquivo, EXCLUIR inútil,
// REPROCESSAR ("puxar de volta" — ex.: a nota chegou depois do boleto) e
// DESCARTAR com opção de BLOQUEAR o fornecedor (CNPJ do beneficiário nunca
// mais gera pendência). Email continua nunca decidindo nada.
import { useState } from 'react'
import { CheckCircle, EnvelopeSimple, Eye, FileText, FileX, Prohibit, Question, Trash } from '@phosphor-icons/react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAreaBoletos, useBloqueiosBoleto } from '../hooks/queries'
import { dataBr, dataHoraBr, dinheiro, cnpj as fmtCnpj } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import {
  abrirArquivoProtegido,
  caminhoAnexoEmail,
  caminhoArquivoNota,
  caminhoDanfe,
  descartarAnexoEmail,
  desbloquearBoleto,
  excluirAnexoEmail,
  reprocessarAnexoEmail,
  type AnexoEmail,
} from '../lib/api'
import Colapsavel from '../components/Colapsavel'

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
}

function rotulo(r: string | null): string {
  if (!r) return '—'
  if (r.startsWith('xml')) return 'XML — virou nota no sistema'
  return ROTULO_RESULTADO[r] ?? r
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
  comAcoes?: { excluir?: boolean; reprocessar?: boolean; descartar?: boolean }
}) {
  const qc = useQueryClient()
  const [confirmando, setConfirmando] = useState<'excluir' | 'descartar' | null>(null)
  const [bloquear, setBloquear] = useState(false)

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
    </div>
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

  const { casados, avaliar, xmls, descartados, resumo } = data

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Boletos</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Tudo que chegou em <span className="font-medium">boletos@boletosbluetransportes.com</span>.
          O sistema lê a linha digitável e casa com a nota sozinho — email nunca aprova nem paga nada.
          {resumo && resumo.emails_ignorados > 0 && (
            <> {resumo.emails_ignorados} email(s) de remetente de fora da empresa foram barrados sem abrir.</>
          )}
        </p>
      </div>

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
                comAcoes={{ reprocessar: true, descartar: true }}
              />
            ))
          )}
        </div>
      </div>

      {/* XMLs que viraram nota (bônus do canal) */}
      {xmls.length > 0 && (
        <div className="card p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--texto)]">
            <EnvelopeSimple size={20} aria-hidden />
            XMLs que viraram nota — {xmls.length}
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

      {/* 3 — DESCARTADOS (recolhido) */}
      <Colapsavel
        titulo={`Descartados — ${descartados.length} (imagens, PDFs que não são boleto, bloqueados)`}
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
