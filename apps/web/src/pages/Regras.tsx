// Tela Regras (Fase 4) — o motor "QUANDO → ENTÃO" que classifica, roteia e
// (com os freios) AUTO-aprova notas. A tela tem 4 blocos:
//   1. Kill switch global da auto-aprovação (freio 4 — default DESLIGADO);
//   2. Lista das regras (ordem de avaliação), ligar/desligar, editar, excluir;
//   3. Formulário de criar/editar (QUANDO: fornecedor/categoria/valor;
//      ENTÃO: aprovador/categoria/vencimento/estoque/auto-aprovação com TETO);
//   4. Relatório do que foi auto-aprovado no período (freio 5).
import {
  CheckCircle,
  Flask,
  Lightning,
  Package,
  Ruler,
  Warning,
} from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import SelectBonito from '../components/SelectBonito'
import { toast } from 'sonner'
import {
  alternarAtivaRegra,
  backtestRegra,
  criarRegra,
  editarRegra,
  excluirRegra,
  listarCategorias,
  listarFornecedores,
  listarRegras,
  listarSugestoesRegra,
  relatorioAutoAprovadas,
  type AutoAprovadaItem,
  type Categoria,
  type Fornecedor,
  type RegraApi,
  type RegraCorpo,
  type ResultadoBacktest,
  type SugestaoRegra,
} from '../lib/api'
import { useConfiguracoes, useGestores, useSalvarConfiguracoes } from '../hooks/queries'
import { cnpj as fmtCnpj, dataHoraBr, dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'

// "1.234,56" / "1234,56" / "1234" -> centavos; null se vazio/inválido
function reaisParaCentavos(texto: string): number | null {
  let s = texto.trim().replace(/R\$/gi, '').replace(/\s/g, '')
  if (s === '') return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  const n = Number(s)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

function centavosParaTexto(c: number | null): string {
  return c === null ? '' : (c / 100).toFixed(2).replace('.', ',')
}

interface FormRegra {
  nome: string
  prioridade: string
  quando_cnpj: string
  /** Etapa 6: palavra-chave na descrição da nota (sem acento/caixa no match) */
  quando_descricao: string
  quando_categoria: string
  modo_valor: 'nenhum' | 'faixa' | 'exato'
  valor_min: string
  valor_max: string
  valor_exato: string
  entao_gestor_id: string
  entao_categoria: string
  entao_vencimento_dias: string
  entao_estoque: boolean
  entao_auto_aprovar: boolean
  entao_auto_teto: string
}

const FORM_VAZIO: FormRegra = {
  nome: '',
  prioridade: '100',
  quando_cnpj: '',
  quando_descricao: '',
  quando_categoria: '',
  modo_valor: 'nenhum',
  valor_min: '',
  valor_max: '',
  valor_exato: '',
  entao_gestor_id: '',
  entao_categoria: '',
  entao_vencimento_dias: '',
  entao_estoque: false,
  entao_auto_aprovar: false,
  entao_auto_teto: '',
}

/** Resumo humano do QUANDO de uma regra (pra lista). */
function resumoQuando(r: RegraApi, nomeFornecedor: (cnpj: string) => string): string {
  const partes: string[] = []
  if (r.quando_cnpj) partes.push(`fornecedor ${nomeFornecedor(r.quando_cnpj)}`)
  if (r.quando_descricao) partes.push(`descrição contém "${r.quando_descricao}"`)
  if (r.quando_categoria) partes.push(`categoria "${r.quando_categoria}"`)
  if (r.quando_valor_exato !== null) partes.push(`valor exato ${dinheiro(r.quando_valor_exato)}`)
  else {
    if (r.quando_valor_min !== null && r.quando_valor_max !== null)
      partes.push(`valor entre ${dinheiro(r.quando_valor_min)} e ${dinheiro(r.quando_valor_max)}`)
    else if (r.quando_valor_min !== null) partes.push(`valor ≥ ${dinheiro(r.quando_valor_min)}`)
    else if (r.quando_valor_max !== null) partes.push(`valor ≤ ${dinheiro(r.quando_valor_max)}`)
  }
  return partes.join(' + ')
}

/** Resumo humano do ENTÃO. */
function resumoEntao(r: RegraApi, nomeGestor: (id: string) => string): string {
  const partes: string[] = []
  if (r.entao_gestor_id) partes.push(`aprovador ${nomeGestor(r.entao_gestor_id)}`)
  if (r.entao_categoria) partes.push(`classifica "${r.entao_categoria}"`)
  if (r.entao_vencimento_dias !== null) partes.push(`vencimento emissão+${r.entao_vencimento_dias}d`)
  if (r.entao_estoque === 1) partes.push('pede código de estoque')
  if (r.entao_auto_aprovar === 1)
    partes.push(`AUTO-APROVA até ${r.entao_auto_teto !== null ? dinheiro(r.entao_auto_teto) : '?'}`)
  return partes.join(' · ')
}

export default function Regras() {
  useTitulo('Regras')
  const { data: config } = useConfiguracoes()
  const salvarConfig = useSalvarConfiguracoes()
  const { data: gestores = [] } = useGestores()

  const [regras, setRegras] = useState<RegraApi[]>([])
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([])
  const [relatorio, setRelatorio] = useState<AutoAprovadaItem[]>([])
  // F3-14: sugestões do histórico (fornecedor 100% aprovado, 5+ notas)
  const [sugestoes, setSugestoes] = useState<SugestaoRegra[]>([])
  const [carregando, setCarregando] = useState(true)
  const [emAcao, setEmAcao] = useState(false)
  // Item 4 — backtest do rascunho contra o histórico (só simulação)
  const [testando, setTestando] = useState(false)
  const [backtest, setBacktest] = useState<ResultadoBacktest | null>(null)

  // Form (null = fechado; ''= criando; id = editando)
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [form, setForm] = useState<FormRegra>(FORM_VAZIO)
  const [confirmandoExcluir, setConfirmandoExcluir] = useState<string | null>(null)
  const [confirmandoSwitch, setConfirmandoSwitch] = useState(false)

  function recarregar() {
    return Promise.all([listarRegras(), relatorioAutoAprovadas(30)])
      .then(([rs, rel]) => {
        setRegras(rs)
        setRelatorio(rel)
      })
      .catch((e: Error) => toast.error(e.message))
  }

  useEffect(() => {
    Promise.all([
      listarRegras(),
      listarCategorias(),
      listarFornecedores(),
      relatorioAutoAprovadas(30),
      // F3-14: sugestão falhar nunca derruba a tela (é um extra)
      listarSugestoesRegra().catch(() => [] as SugestaoRegra[]),
    ])
      .then(([rs, cats, forns, rel, sugs]) => {
        setRegras(rs)
        setCategorias(cats)
        setFornecedores(forns)
        setRelatorio(rel)
        setSugestoes(sugs)
      })
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setCarregando(false))
  }, [])

  const gestoresAtivos = gestores.filter((g) => g.ativo)
  const nomeGestor = (id: string) => gestores.find((g) => g.id === id)?.nome ?? '(removido)'
  const nomeFornecedor = (c: string) => {
    const f = fornecedores.find((x) => x.cnpj.replace(/\D/g, '') === c || x.cnpj === c)
    return f ? (f.apelido || f.nome || fmtCnpj(c)) : fmtCnpj(c)
  }

  function abrirCriar() {
    setForm(FORM_VAZIO)
    setEditandoId('')
  }

  function abrirEditar(r: RegraApi) {
    setForm({
      nome: r.nome,
      prioridade: String(r.prioridade),
      quando_cnpj: r.quando_cnpj ?? '',
      quando_descricao: r.quando_descricao ?? '',
      quando_categoria: r.quando_categoria ?? '',
      modo_valor:
        r.quando_valor_exato !== null
          ? 'exato'
          : r.quando_valor_min !== null || r.quando_valor_max !== null
            ? 'faixa'
            : 'nenhum',
      valor_min: centavosParaTexto(r.quando_valor_min),
      valor_max: centavosParaTexto(r.quando_valor_max),
      valor_exato: centavosParaTexto(r.quando_valor_exato),
      entao_gestor_id: r.entao_gestor_id ?? '',
      entao_categoria: r.entao_categoria ?? '',
      entao_vencimento_dias: r.entao_vencimento_dias !== null ? String(r.entao_vencimento_dias) : '',
      entao_estoque: r.entao_estoque === 1,
      entao_auto_aprovar: r.entao_auto_aprovar === 1,
      entao_auto_teto: centavosParaTexto(r.entao_auto_teto),
    })
    setEditandoId(r.id)
  }

  function montarCorpo(): RegraCorpo | null {
    const nome = form.nome.trim()
    if (nome.length < 2) {
      toast.error('Dê um nome pra regra.')
      return null
    }
    const prioridade = Number(form.prioridade)
    if (!Number.isInteger(prioridade) || prioridade < 1 || prioridade > 999) {
      toast.error('Prioridade: número de 1 a 999 (menor roda primeiro).')
      return null
    }
    let valorMin: number | null = null
    let valorMax: number | null = null
    let valorExato: number | null = null
    if (form.modo_valor === 'faixa') {
      valorMin = form.valor_min.trim() ? reaisParaCentavos(form.valor_min) : null
      valorMax = form.valor_max.trim() ? reaisParaCentavos(form.valor_max) : null
      if (form.valor_min.trim() && valorMin === null) {
        toast.error('Valor mínimo inválido.')
        return null
      }
      if (form.valor_max.trim() && valorMax === null) {
        toast.error('Valor máximo inválido.')
        return null
      }
    } else if (form.modo_valor === 'exato') {
      valorExato = reaisParaCentavos(form.valor_exato)
      if (valorExato === null) {
        toast.error('Informe o valor exato (ex.: 1234,56).')
        return null
      }
    }
    let autoTeto: number | null = null
    if (form.entao_auto_aprovar) {
      autoTeto = reaisParaCentavos(form.entao_auto_teto)
      if (autoTeto === null || autoTeto <= 0) {
        toast.error('A auto-aprovação exige um TETO em R$ maior que zero.')
        return null
      }
    }
    let vencDias: number | null = null
    if (form.entao_vencimento_dias.trim() !== '') {
      const v = Number(form.entao_vencimento_dias)
      if (!Number.isInteger(v) || v < 0 || v > 365) {
        toast.error('Vencimento: número de dias de 0 a 365.')
        return null
      }
      vencDias = v
    }
    return {
      nome,
      prioridade,
      quando_cnpj: form.quando_cnpj || null,
      quando_descricao: form.quando_descricao.trim() || null,
      quando_categoria: form.quando_categoria || null,
      quando_valor_min: valorMin,
      quando_valor_max: valorMax,
      quando_valor_exato: valorExato,
      entao_gestor_id: form.entao_gestor_id || null,
      entao_categoria: form.entao_categoria || null,
      entao_vencimento_dias: vencDias,
      entao_estoque: form.entao_estoque ? 1 : 0,
      entao_auto_aprovar: form.entao_auto_aprovar ? 1 : 0,
      entao_auto_teto: autoTeto,
    }
  }

  // Item 4 — simula a regra contra o histórico. Não grava nada; o resultado
  // fica na tela até o admin mexer no formulário de novo.
  async function testar() {
    const corpo = montarCorpo()
    if (!corpo) return
    setTestando(true)
    setBacktest(null)
    try {
      setBacktest(await backtestRegra(corpo))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setTestando(false)
    }
  }

  async function salvar() {
    const corpo = montarCorpo()
    if (!corpo) return
    setEmAcao(true)
    try {
      if (editandoId === '') await criarRegra(corpo)
      else if (editandoId) await editarRegra(editandoId, corpo)
      await recarregar()
      setEditandoId(null)
      toast.success('Regra salva.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  async function alternar(r: RegraApi) {
    setEmAcao(true)
    try {
      await alternarAtivaRegra(r.id, r.ativa !== 1)
      setRegras((lista) => lista.map((x) => (x.id === r.id ? { ...x, ativa: r.ativa === 1 ? 0 : 1 } : x)))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  async function excluir(r: RegraApi) {
    setEmAcao(true)
    try {
      await excluirRegra(r.id)
      setRegras((lista) => lista.filter((x) => x.id !== r.id))
      setConfirmandoExcluir(null)
      toast.success('Regra excluída.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  function alternarKillSwitch() {
    if (!config) return
    const ligar = !config.auto_aprovacao_ativa
    salvarConfig.mutate(
      { auto_aprovacao_ativa: ligar },
      {
        onSuccess: () => {
          setConfirmandoSwitch(false)
          toast.success(ligar ? 'Auto-aprovação LIGADA.' : 'Auto-aprovação desligada.')
        },
      },
    )
  }

  const inputCls = 'campo'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Regras</h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Padrões que classificam, roteiam e (se você ligar) auto-aprovam notas.
            A primeira regra que casa é aplicada — menor prioridade roda primeiro.
          </p>
        </div>
        {editandoId === null && (
          <button type="button" onClick={abrirCriar} className="btn-primary px-6">
            ＋ Nova regra
          </button>
        )}
      </div>

      {/* Kill switch global (freio 4) */}
      <div
        className={`card p-6 ${config?.auto_aprovacao_ativa ? 'border-green-200 bg-green-50/60' : ''}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--texto)]">
              Auto-aprovação {config?.auto_aprovacao_ativa ? 'LIGADA' : 'desligada'}
            </h2>
            <p className="mt-1 text-sm text-[var(--texto-2)]">
              {config?.auto_aprovacao_ativa
                ? 'Regras com auto-aprovação estão valendo (dentro do teto de cada uma). Desligar aqui PARA TUDO na hora.'
                : 'Chave geral de segurança: enquanto estiver desligada, NENHUMA regra auto-aprova — mesmo as marcadas. As demais ações (classificar, rotear, vencimento) funcionam normalmente.'}
            </p>
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Fornecedor bloqueado e nota parecida com uma já recusada NUNCA são auto-aprovados.
            </p>
          </div>
          {confirmandoSwitch ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={alternarKillSwitch}
                disabled={salvarConfig.isPending}
                className={config?.auto_aprovacao_ativa ? 'btn-secondary px-5' : 'btn-danger px-5'}
              >
                {salvarConfig.isPending
                  ? 'Salvando…'
                  : config?.auto_aprovacao_ativa
                    ? 'Sim, desligar'
                    : 'Sim, LIGAR auto-aprovação'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmandoSwitch(false)}
                className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-2)]"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmandoSwitch(true)}
              disabled={!config}
              className={config?.auto_aprovacao_ativa ? 'btn-danger px-5' : 'btn-secondary px-5'}
            >
              {config?.auto_aprovacao_ativa ? 'Desligar' : 'Ligar…'}
            </button>
          )}
        </div>
      </div>

      {/* F3-14 — SUGESTÕES DO HISTÓRICO: o sistema propõe a regra, você
          revisa, testa no histórico e salva (nada é criado sozinho, e a
          auto-aprovação continua atrás do kill switch). */}
      {sugestoes.length > 0 && (
        <div className="card border-blue-200 bg-blue-50/50 p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">
            Sugestões do seu histórico
          </h2>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Fornecedores que você aprovou <strong>100% das vezes</strong> (5+ notas, sem
            recusa nem ressalva) e ainda não têm regra. Usar uma sugestão só
            preenche o formulário — revise, teste no histórico e salve.
          </p>
          <div className="mt-4 divide-y divide-[var(--separador)]">
            {sugestoes.map((s) => (
              <div key={s.cnpj} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--texto)]">
                    {s.nome ?? fmtCnpj(s.cnpj)}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                    {s.decididas} notas aprovadas · maior valor {dinheiro(s.valor_max)} · total{' '}
                    {dinheiro(s.soma)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setForm({
                      ...FORM_VAZIO,
                      nome: `Auto: ${(s.nome ?? fmtCnpj(s.cnpj)).slice(0, 40)} até ${dinheiro(s.teto_sugerido)}`,
                      quando_cnpj: s.cnpj,
                      entao_auto_aprovar: true,
                      entao_auto_teto: centavosParaTexto(s.teto_sugerido),
                    })
                    setEditandoId('')
                    toast.info(
                      'Formulário preenchido com a sugestão — revise o teto, rode "Testar no histórico" e salve.',
                    )
                  }}
                  className="shrink-0 rounded-full bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
                >
                  Usar esta sugestão
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Formulário criar/editar */}
      {editandoId !== null && (
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">
            {editandoId === '' ? 'Nova regra' : 'Editar regra'}
          </h2>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Nome</label>
              <input
                value={form.nome}
                onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))}
                placeholder="Ex.: Energia da matriz até R$ 2.000"
                maxLength={80}
                className={inputCls}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
                Prioridade (menor roda primeiro)
              </label>
              <input
                value={form.prioridade}
                onChange={(e) => setForm((f) => ({ ...f, prioridade: e.target.value }))}
                inputMode="numeric"
                className={inputCls}
              />
            </div>
          </div>

          <h3 className="mt-6 text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
            Quando (condições — todas as preenchidas precisam bater)
          </h3>
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Fornecedor</label>
              <SelectBonito
                rotulo="Fornecedor"
                valor={form.quando_cnpj}
                aoMudar={(v) => setForm((f) => ({ ...f, quando_cnpj: v }))}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: '(qualquer)' },
                  ...fornecedores.map((f) => ({
                    valor: f.cnpj,
                    label: f.apelido || f.nome || fmtCnpj(f.cnpj),
                  })),
                  // F3-14: CNPJ vindo de sugestão/edição que não está na lista
                  // de fornecedores ainda aparece selecionado (não some calado)
                  ...(form.quando_cnpj && !fornecedores.some((f) => f.cnpj === form.quando_cnpj)
                    ? [{ valor: form.quando_cnpj, label: fmtCnpj(form.quando_cnpj) }]
                    : []),
                ]}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Categoria</label>
              <SelectBonito
                rotulo="Categoria"
                valor={form.quando_categoria}
                aoMudar={(v) => setForm((f) => ({ ...f, quando_categoria: v }))}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: '(qualquer)' },
                  ...categorias.map((c) => ({ valor: c.nome, label: c.nome })),
                ]}
              />
            </div>
            {/* Etapa 6: regra por palavra-chave na descrição/itens da nota */}
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
                Descrição contém
              </label>
              <input
                className={inputCls}
                placeholder='Ex.: "rastreador" — casa nos itens/serviços e nas infos da nota (ignora acento e maiúsculas)'
                value={form.quando_descricao}
                maxLength={60}
                onChange={(e) => setForm((f) => ({ ...f, quando_descricao: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Valor</label>
              <div className="flex flex-wrap items-center gap-2">
                <SelectBonito
                  rotulo="Modo do valor"
                  valor={form.modo_valor}
                  aoMudar={(v) =>
                    setForm((f) => ({ ...f, modo_valor: v as FormRegra['modo_valor'] }))
                  }
                  classeGatilho="w-auto"
                  opcoes={[
                    { valor: 'nenhum', label: '(qualquer valor)' },
                    { valor: 'faixa', label: 'faixa (de/até)' },
                    { valor: 'exato', label: 'valor exato' },
                  ]}
                />
                {form.modo_valor === 'faixa' && (
                  <>
                    <input
                      value={form.valor_min}
                      onChange={(e) => setForm((f) => ({ ...f, valor_min: e.target.value }))}
                      placeholder="de R$ (opcional)"
                      inputMode="decimal"
                      className={`${inputCls} w-36`}
                    />
                    <input
                      value={form.valor_max}
                      onChange={(e) => setForm((f) => ({ ...f, valor_max: e.target.value }))}
                      placeholder="até R$ (opcional)"
                      inputMode="decimal"
                      className={`${inputCls} w-36`}
                    />
                  </>
                )}
                {form.modo_valor === 'exato' && (
                  <input
                    value={form.valor_exato}
                    onChange={(e) => setForm((f) => ({ ...f, valor_exato: e.target.value }))}
                    placeholder="R$ exato (ex.: 1234,56)"
                    inputMode="decimal"
                    className={`${inputCls} w-44`}
                  />
                )}
              </div>
            </div>
          </div>

          <h3 className="mt-6 text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
            Então (ações — pelo menos uma)
          </h3>
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
                Enviar pro aprovador
              </label>
              <SelectBonito
                rotulo="Enviar pro aprovador"
                valor={form.entao_gestor_id}
                aoMudar={(v) => setForm((f) => ({ ...f, entao_gestor_id: v }))}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: '(não mexer)' },
                  ...gestoresAtivos.map((g) => ({ valor: g.id, label: g.nome })),
                ]}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
                Classificar como
              </label>
              <SelectBonito
                rotulo="Classificar como"
                valor={form.entao_categoria}
                aoMudar={(v) => setForm((f) => ({ ...f, entao_categoria: v }))}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: '(não mexer)' },
                  ...categorias.map((c) => ({ valor: c.nome, label: c.nome })),
                ]}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
                Vencimento (dias após a emissão)
              </label>
              <input
                value={form.entao_vencimento_dias}
                onChange={(e) => setForm((f) => ({ ...f, entao_vencimento_dias: e.target.value }))}
                placeholder="(não mexer)"
                inputMode="numeric"
                className={inputCls}
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex min-h-11 items-center gap-2 text-sm text-[var(--texto-medio)]">
                <input
                  type="checkbox"
                  checked={form.entao_estoque}
                  onChange={(e) => setForm((f) => ({ ...f, entao_estoque: e.target.checked }))}
                  className="h-4 w-4 rounded border-[var(--separador-forte)]"
                />
                <Package className="inline align-[-0.15em]" /> Pedir código de estoque na aprovação
              </label>
            </div>
          </div>

          {/* Auto-aprovação: destaque + teto obrigatório */}
          <div
            className={`mt-4 rounded-2xl border p-4 ${
              form.entao_auto_aprovar ? 'border-amber-300 bg-amber-50' : 'border-[var(--separador)] bg-[var(--fundo-sutil)]'
            }`}
          >
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-[var(--texto)]">
              <input
                type="checkbox"
                checked={form.entao_auto_aprovar}
                onChange={(e) => setForm((f) => ({ ...f, entao_auto_aprovar: e.target.checked }))}
                className="h-4 w-4 rounded border-[var(--separador-forte)]"
              />
              <Lightning className="inline align-[-0.15em]" /> AUTO-aprovar a nota (sem passar pelo gestor)
            </label>
            {form.entao_auto_aprovar && (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-amber-800">
                  A nota que casar com esta regra entra DIRETO na fila a pagar, sem
                  aprovação humana. Só funciona com a chave geral ligada lá em cima, e
                  SEMPRE dentro do teto abaixo (que vale também pro valor do boleto).
                  Fica registrado na auditoria da nota.
                </p>
                <p className="text-xs text-amber-800">
                  Dica: se a condição for por CATEGORIA, configure a categoria padrão
                  no cadastro do fornecedor — por segurança, categoria digitada à mão
                  no formulário não dispara auto-aprovação (só as demais ações).
                </p>
                <div className="flex items-center gap-2">
                  <label className="text-sm font-medium text-[var(--texto-medio)]">Teto (obrigatório):</label>
                  <input
                    value={form.entao_auto_teto}
                    onChange={(e) => setForm((f) => ({ ...f, entao_auto_teto: e.target.value }))}
                    placeholder="R$ máx. (ex.: 2000,00)"
                    inputMode="decimal"
                    className={`${inputCls} w-44`}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Item 4 — BACKTEST: a regra deixa de nascer cega. Roda contra o
              histórico JÁ DECIDIDO e mostra o efeito ANTES de salvar — com o
              freio que faltava: "e dessas, N você recusou na época". */}
          {backtest && (
            <div
              className={`mt-5 rounded-2xl border p-4 ${
                backtest.auto_apesar_de_recusada > 0
                  ? 'border-red-200 bg-red-50'
                  : backtest.recusadas_na_epoca > 0
                    ? 'border-amber-200 bg-amber-50'
                    : 'border-[var(--separador)] bg-[var(--fundo-sutil)]'
              }`}
            >
              <p className="text-sm font-semibold text-[var(--texto)]">
                Teste contra os últimos {backtest.dias} dias ({backtest.analisadas} notas já
                decididas)
              </p>
              <p className="mt-1 text-sm text-[var(--texto-medio)]">
                Teria casado com <strong>{backtest.casadas}</strong> nota
                {backtest.casadas === 1 ? '' : 's'} ({dinheiro(backtest.soma)})
                {backtest.auto_aprovaria > 0 && (
                  <>
                    {' '}
                    · auto-aprovaria <strong>{backtest.auto_aprovaria}</strong> (
                    {dinheiro(backtest.soma_auto)})
                  </>
                )}
              </p>
              {backtest.recusadas_na_epoca > 0 ? (
                <p
                  className={`mt-2 text-sm font-semibold ${
                    backtest.auto_apesar_de_recusada > 0 ? 'text-red-800' : 'text-amber-900'
                  }`}
                >
                  <Warning size={14} weight="fill" className="mr-1 inline align-[-0.15em]" />
                  E dessas, <strong>{backtest.recusadas_na_epoca}</strong> você RECUSOU na época
                  {backtest.auto_apesar_de_recusada > 0 && (
                    <>
                      {' '}
                      — e a regra teria AUTO-APROVADO {backtest.auto_apesar_de_recusada} delas
                    </>
                  )}
                  .
                </p>
              ) : (
                backtest.casadas > 0 && (
                  <p className="mt-2 text-sm text-emerald-800">
                    <CheckCircle size={14} weight="fill" className="mr-1 inline align-[-0.15em]" />
                    Nenhuma das que casaram foi recusada por você no período.
                  </p>
                )
              )}
              {backtest.exemplos_recusadas.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-[var(--texto-2)]">
                  {backtest.exemplos_recusadas.map((n) => (
                    <li key={n.id}>
                      • {n.emitente_nome ?? '(sem emitente)'} NF {n.numero ?? 's/nº'} ·{' '}
                      {dinheiro(n.valor)}
                      {n.motivo_recusa ? ` — “${n.motivo_recusa}”` : ''}
                    </li>
                  ))}
                </ul>
              )}
              {backtest.casadas === 0 && (
                <p className="mt-2 text-sm text-[var(--texto-2)]">
                  Nenhuma nota do histórico casaria com estas condições — confira se elas não
                  estão restritas demais.
                </p>
              )}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="button" onClick={salvar} disabled={emAcao} className="btn-primary px-6">
              {emAcao ? 'Salvando…' : 'Salvar regra'}
            </button>
            <button
              type="button"
              onClick={testar}
              disabled={emAcao || testando}
              title="Roda esta regra contra as notas já decididas — não altera nada"
              className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-semibold text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)] disabled:opacity-50"
            >
              {testando ? (
                'Testando…'
              ) : (
                <>
                  <Flask size={15} className="mr-1 inline align-[-0.15em]" /> Testar no histórico
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setEditandoId(null)}
              disabled={emAcao}
              className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-2)]"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Lista de regras */}
      {carregando ? (
        <div className="space-y-3">
          <div className="skeleton h-24 w-full" />
          <div className="skeleton h-24 w-full" />
        </div>
      ) : regras.length === 0 ? (
        <div className="card p-8 text-center">
          <p className="text-3xl text-[var(--texto-2)]">
            <Ruler className="mx-auto" weight="light" />
          </p>
          <h2 className="mt-2 text-base font-semibold text-[var(--texto)]">Nenhuma regra ainda</h2>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Crie a primeira — ex.: “toda nota da categoria energia até R$ 2.000 vai
            pro Fulano” ou “conta de valor exato R$ 350,00 classifica como aluguel”.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {regras.map((r) => (
            <div key={r.id} className={`card p-5 ${r.ativa === 1 ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--texto)]">{r.nome}</span>
                    <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-medio)]">
                      prioridade {r.prioridade}
                    </span>
                    {r.ativa !== 1 && (
                      <span className="rounded-full bg-[var(--fundo-sutil-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-medio)]">
                        desligada
                      </span>
                    )}
                    {r.entao_auto_aprovar === 1 && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                        <Lightning size={11} weight="fill" className="inline align-[-0.1em]" /> auto até {r.entao_auto_teto !== null ? dinheiro(r.entao_auto_teto) : '?'}
                      </span>
                    )}
                  </p>
                  <p className="mt-1.5 text-sm text-[var(--texto-medio)]">
                    <span className="font-medium text-[var(--texto-2)]">QUANDO</span>{' '}
                    {resumoQuando(r, nomeFornecedor) || '—'}
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--texto-medio)]">
                    <span className="font-medium text-[var(--texto-2)]">ENTÃO</span>{' '}
                    {resumoEntao(r, nomeGestor) || '—'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => alternar(r)}
                    disabled={emAcao}
                    className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
                  >
                    {r.ativa === 1 ? 'Desligar' : 'Ligar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => abrirEditar(r)}
                    className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                  >
                    Editar
                  </button>
                  {confirmandoExcluir === r.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => excluir(r)}
                        disabled={emAcao}
                        className="rounded-full bg-red-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                      >
                        Confirmar exclusão
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmandoExcluir(null)}
                        className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-2)]"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmandoExcluir(r.id)}
                      className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-2)] transition-colors hover:bg-red-50 hover:text-red-600"
                    >
                      excluir
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Relatório: o que foi auto-aprovado (freio 5) */}
      <div className="card p-6">
        <h2 className="text-sm font-semibold text-[var(--texto)]">
          Auto-aprovadas nos últimos 30 dias
        </h2>
        {relatorio.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--texto-2)]">Nenhuma nota foi auto-aprovada no período.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--separador)]">
            {relatorio.map((item) => (
              <li key={`${item.nota_id}-${item.autorizada_em}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0">
                  <a
                    href={`/notas/${item.nota_id}`}
                    className="font-medium text-blue-600 hover:underline"
                  >
                    {item.emitente_nome ?? '(sem emitente)'}
                  </a>
                  <span className="ml-2 text-[var(--texto-2)]">
                    {item.regra_nome ? `regra “${item.regra_nome}”` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-medium text-[var(--texto)]">
                    {item.valor !== null ? dinheiro(item.valor) : '—'}
                  </span>
                  <span className="text-xs text-[var(--texto-2)]">{dataHoraBr(item.autorizada_em)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
