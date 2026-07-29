// Modal "Gerar guia de pagamento" (Etapa 2) — aberto na tela Notas com a
// seleção já validada (1+ notas AUTORIZADAS do MESMO fornecedor). Único input
// obrigatório: o vencimento (sugere hoje + 7 dias). Se o fornecedor não tem
// Pix/conta no cadastro, abre o preenchimento manual com a opção de salvar.
import {
  DownloadSimple,
  Receipt,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import SelectBonito from './SelectBonito'
import { toast } from 'sonner'
import {
  ApiError,
  baixarArquivoProtegido,
  caminhoGuiaPdf,
  listarFornecedores,
  type Fornecedor,
  type GuiaCriada,
  type NotaResumo,
  type PagamentoFornecedor,
  type TipoPix,
} from '../lib/api'
import { useConfiguracoes, useGerarGuia } from '../hooks/queries'
import { cnpj as formatarCnpj, dinheiro } from '../lib/formato'

const TIPOS_PIX: { valor: TipoPix; label: string }[] = [
  { valor: 'cnpj', label: 'CNPJ' },
  { valor: 'cpf', label: 'CPF' },
  { valor: 'email', label: 'E-mail' },
  { valor: 'telefone', label: 'Telefone' },
  { valor: 'aleatoria', label: 'Chave aleatória' },
]

const ROTULO_PIX: Record<string, string> = {
  cnpj: 'CNPJ', cpf: 'CPF', email: 'E-mail', telefone: 'Telefone', aleatoria: 'Chave aleatória',
}

function hojeMaisDias(dias: number): string {
  const d = new Date(Date.now() + dias * 86_400_000)
  return d.toISOString().slice(0, 10)
}

// Estilo canônico de input do design system (index.css)
const campo = 'campo'

export default function ModalGuia({
  notas,
  onFechar,
}: {
  /** Seleção já filtrada: todas autorizadas e do mesmo CNPJ */
  notas: NotaResumo[]
  onFechar: () => void
}) {
  const gerar = useGerarGuia()
  const { data: config } = useConfiguracoes()

  const cnpjFornecedor = notas[0]?.emitente_cnpj ?? ''
  const total = notas.reduce((s, n) => s + (n.valor ?? 0), 0)

  const [vencimento, setVencimento] = useState('')
  const [vencTocado, setVencTocado] = useState(false)
  const [fornecedor, setFornecedor] = useState<Fornecedor | null>(null)
  // Default do vencimento enquanto o usuário não mexer no campo: o PRAZO do
  // fornecedor (Fase 1) tem prioridade; senão hoje + dias configurados (Etapa 4)
  const prazoFornecedor = fornecedor?.prazo_pagamento_dias ?? null
  useEffect(() => {
    if (!vencTocado) {
      setVencimento(hojeMaisDias(prazoFornecedor ?? config?.guia_vencimento_dias ?? 7))
    }
  }, [config, vencTocado, prazoFornecedor])
  const [carregandoFornecedor, setCarregandoFornecedor] = useState(true)
  // preenchimento manual (fornecedor sem dados, ou forçado pelo backend)
  const [manual, setManual] = useState(false)
  const [pixTipo, setPixTipo] = useState<TipoPix | ''>('')
  const [pixChave, setPixChave] = useState('')
  const [bancoNome, setBancoNome] = useState('')
  const [bancoAgencia, setBancoAgencia] = useState('')
  const [bancoConta, setBancoConta] = useState('')
  const [salvarNoCadastro, setSalvarNoCadastro] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [guia, setGuia] = useState<GuiaCriada | null>(null)
  const [baixando, setBaixando] = useState(false)

  useEffect(() => {
    let ativo = true
    listarFornecedores()
      .then((lista) => {
        if (!ativo) return
        const f = lista.find((x) => x.cnpj === cnpjFornecedor) ?? null
        setFornecedor(f)
        const temDados = Boolean((f?.pix_tipo && f?.pix_chave) || f?.banco_conta)
        setManual(!temDados)
      })
      .catch(() => setManual(true)) // sem a lista, deixa preencher na mão
      .finally(() => ativo && setCarregandoFornecedor(false))
    return () => {
      ativo = false
    }
  }, [cnpjFornecedor])

  const nomeFornecedor = fornecedor?.nome ?? notas[0]?.emitente_nome ?? '(fornecedor)'

  const pagamentoManual = useMemo((): Partial<PagamentoFornecedor> | undefined => {
    if (!manual) return undefined
    const dados: Partial<PagamentoFornecedor> = {}
    if (pixTipo && pixChave.trim()) {
      dados.pix_tipo = pixTipo
      dados.pix_chave = pixChave.trim()
    }
    if (bancoNome.trim() || bancoAgencia.trim() || bancoConta.trim()) {
      dados.banco_nome = bancoNome.trim() || null
      dados.banco_agencia = bancoAgencia.trim() || null
      dados.banco_conta = bancoConta.trim() || null
    }
    return dados
  }, [manual, pixTipo, pixChave, bancoNome, bancoAgencia, bancoConta])

  function confirmar() {
    setErro(null)
    if (!vencimento) {
      setErro('Informe o vencimento.')
      return
    }
    gerar.mutate(
      {
        nota_ids: notas.map((n) => n.id),
        vencimento,
        pagamento: pagamentoManual,
        salvar_no_fornecedor: manual && salvarNoCadastro,
      },
      {
        onSuccess: (criada) => {
          setGuia(criada)
          // Item 6 (28/07): gerar a guia É o ato de pagar — as autorizadas
          // da guia viram "Paga" e saem da fila. O toast conta isso.
          toast.success(`Guia ${criada.numero} gerada.`, {
            description: 'As notas autorizadas da guia foram marcadas como pagas.',
          })
        },
        onError: (e) => {
          if (e instanceof ApiError && e.precisa_pagamento) {
            setManual(true)
            setErro('Este fornecedor não tem Pix nem conta no cadastro — preencha abaixo.')
          } else {
            setErro((e as Error).message)
          }
        },
      },
    )
  }

  async function baixar() {
    if (!guia) return
    setBaixando(true)
    try {
      await baixarArquivoProtegido(caminhoGuiaPdf(guia.id), `${guia.numero}.pdf`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBaixando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <div className="max-h-[90vh] w-full max-w-lg animate-sheet-in overflow-y-auto card p-6 shadow-2xl">
        {guia ? (
          // ---- Sucesso: baixar o PDF ----
          <div className="text-center">
            <p className="text-5xl"><Receipt size={14} className="inline align-[-0.15em]" /></p>
            <h2 className="mt-3 text-lg font-semibold tracking-tight text-[var(--texto)]">
              Guia {guia.numero} gerada!
            </h2>
            <p className="mt-1 text-sm text-[var(--texto-2)]">
              {guia.notas} nota{guia.notas > 1 ? 's' : ''} de {guia.fornecedor_nome} ·{' '}
              {dinheiro(guia.valor_total)}
            </p>
            {guia.substituiu.length > 0 && (
              <p className="mt-2 rounded-2xl bg-amber-50 p-3 text-xs text-amber-800">
                A{guia.substituiu.length > 1 ? 's' : ''} guia{guia.substituiu.length > 1 ? 's' : ''}{' '}
                {guia.substituiu.join(', ')} fico{guia.substituiu.length > 1 ? 'ram' : 'u'} marcada
                {guia.substituiu.length > 1 ? 's' : ''} como substituída
                {guia.substituiu.length > 1 ? 's' : ''} (nada foi apagado).
              </p>
            )}
            <button
              type="button"
              onClick={baixar}
              disabled={baixando}
              className="btn-primary mt-5 w-full"
            >
              {baixando ? (
              'Baixando…'
            ) : (
              <>
                <DownloadSimple size={15} className="mr-1 inline align-[-0.15em]" /> Baixar{' '}
                {guia.numero}.pdf
              </>
            )}
            </button>
            <button
              type="button"
              onClick={onFechar}
              className="mt-2 w-full rounded-full px-4 py-2.5 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
            >
              Fechar
            </button>
          </div>
        ) : (
          // ---- Formulário ----
          <>
            <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
              Gerar guia de pagamento
            </h2>
            <p className="mt-1 text-sm text-[var(--texto-2)]">
              {notas.length} nota{notas.length > 1 ? 's' : ''} de{' '}
              <span className="font-medium text-[var(--texto)]">{nomeFornecedor}</span>{' '}
              ({formatarCnpj(cnpjFornecedor)}) · total{' '}
              <span className="font-semibold text-[var(--texto)]">{dinheiro(total)}</span>
            </p>

            <div className="mt-5">
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
                Vencimento <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={vencimento}
                onChange={(e) => {
                  setVencimento(e.target.value)
                  setVencTocado(true)
                }}
                className={campo}
              />
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                {prazoFornecedor
                  ? `Sugestão: hoje + ${prazoFornecedor} dias (condição de pagamento deste fornecedor) — ajuste se precisar.`
                  : `Sugestão: hoje + ${config?.guia_vencimento_dias ?? 7} dias — ajuste se precisar.`}
              </p>
            </div>

            {fornecedor?.forma_pagamento && (
              <p className="mt-3 text-sm text-[var(--texto-medio)]">
                Forma de pagamento combinada:{' '}
                <span className="font-medium text-[var(--texto)]">
                  {fornecedor.forma_pagamento === 'boleto'
                    ? 'Boleto'
                    : fornecedor.forma_pagamento === 'pix'
                      ? 'Pix'
                      : 'Transferência'}
                </span>
              </p>
            )}

            {/* Dados de pagamento */}
            <div className="mt-5 rounded-2xl bg-[var(--fundo-sutil)] p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
                Dados para pagamento
              </p>
              {carregandoFornecedor ? (
                <div className="mt-3 h-5 w-48 animate-pulse rounded bg-[var(--fundo-sutil-3)]" />
              ) : !manual && fornecedor ? (
                <div className="mt-2 space-y-1 text-sm text-[var(--texto-medio)]">
                  {fornecedor.pix_tipo && fornecedor.pix_chave && (
                    <p>
                      <span className="text-[var(--texto-2)]">Pix ({ROTULO_PIX[fornecedor.pix_tipo]}):</span>{' '}
                      <span className="font-medium">
                        {fornecedor.pix_tipo === 'cnpj'
                          ? formatarCnpj(fornecedor.pix_chave)
                          : fornecedor.pix_chave}
                      </span>
                    </p>
                  )}
                  {fornecedor.banco_conta && (
                    <p>
                      <span className="text-[var(--texto-2)]">Conta:</span>{' '}
                      {fornecedor.banco_nome} · ag. {fornecedor.banco_agencia} · conta{' '}
                      {fornecedor.banco_conta}
                    </p>
                  )}
                  <p className="pt-1 text-xs text-[var(--texto-2)]">
                    Do cadastro do fornecedor.{' '}
                    <button
                      type="button"
                      onClick={() => setManual(true)}
                      className="font-medium text-blue-600 hover:underline"
                    >
                      Usar outros dados
                    </button>
                  </p>
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectBonito
                      rotulo="Tipo da chave Pix"
                      valor={pixTipo}
                      aoMudar={(v) => setPixTipo(v as TipoPix | '')}
                      classeGatilho="w-full"
                      opcoes={[
                        { valor: '', label: 'Pix — tipo da chave…' },
                        ...TIPOS_PIX.map((t) => ({ valor: t.valor, label: `Pix · ${t.label}` })),
                      ]}
                    />
                    <input
                      type="text"
                      value={pixChave}
                      onChange={(e) => setPixChave(e.target.value)}
                      placeholder="Chave Pix"
                      className={campo}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={bancoNome}
                      onChange={(e) => setBancoNome(e.target.value)}
                      placeholder="Banco (opcional)"
                      className={campo}
                    />
                    <input
                      type="text"
                      value={bancoAgencia}
                      onChange={(e) => setBancoAgencia(e.target.value)}
                      placeholder="Agência"
                      className={campo}
                    />
                    <input
                      type="text"
                      value={bancoConta}
                      onChange={(e) => setBancoConta(e.target.value)}
                      placeholder="Conta"
                      className={campo}
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--texto-medio)]">
                    <input
                      type="checkbox"
                      checked={salvarNoCadastro}
                      onChange={(e) => setSalvarNoCadastro(e.target.checked)}
                      className="h-4 w-4 accent-blue-600"
                    />
                    Salvar no cadastro do fornecedor pras próximas guias
                  </label>
                </div>
              )}
            </div>

            {erro && (
              <div className="mt-4 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
                {erro}
              </div>
            )}

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={onFechar}
                disabled={gerar.isPending}
                className="flex-1 rounded-full px-4 py-2.5 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmar}
                disabled={gerar.isPending || carregandoFornecedor}
                className="btn-primary flex-1"
              >
                {gerar.isPending ? 'Gerando…' : 'Gerar guia'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
