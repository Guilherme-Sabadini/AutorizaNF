// Lembretes — agenda PESSOAL e privada (só o usuário logado vê a própria lista).
// Serve tanto pra tarefa solta ("ligar pro contador dia 20") quanto pra fatura
// que se repete todo mês ("aluguel dia 10"). Fatia 1: o CRUD funcionando. O
// aviso automático (badge no menu quando um lembrete está chegando) vem na
// Fatia 2, reusando os campos data/dia_mes/dias_antes.
// Fatia 3: o lembrete pode apontar pra um FORNECEDOR — aí o card mostra se a
// nota dele já chegou no mês. É só aviso: quem marca "pago" é você.
import SelectBonito from '../components/SelectBonito'
import {
  Alarm,
  ArrowsClockwise,
  Check,
  CheckCircle,
  Note,
  Repeat,
} from '@phosphor-icons/react'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import { listarFornecedores, criarPostit, type Lembrete, type DadosLembrete } from '../lib/api'
import {
  useLembretes,
  useCriarLembrete,
  useEditarLembrete,
  useConcluirLembrete,
  useExcluirLembrete,
} from '../hooks/queries'

const MESES = [
  'jan', 'fev', 'mar', 'abr', 'mai', 'jun',
  'jul', 'ago', 'set', 'out', 'nov', 'dez',
]

/** AAAA-MM-DD → DD/MM/AAAA (sem depender de fuso). */
function dataBr(iso: string): string {
  const [a, m, d] = iso.split('-')
  return `${d}/${m}/${a}`
}

/** AAAA-MM → "mês/ano" curto. */
function mesBr(ref: string): string {
  const [a, m] = ref.split('-')
  const i = Number(m) - 1
  return `${MESES[i] ?? m}/${a}`
}

/** Texto do prazo mostrado no card. */
function prazoDe(l: Lembrete): string {
  if (l.repete_mensal) return `Todo dia ${l.dia_mes}`
  if (l.data) return dataBr(l.data)
  return 'Sem prazo'
}

type Rascunho = {
  texto: string
  repete_mensal: boolean
  data: string
  dia_mes: string
  dias_antes: string
  /** Etapa 4: '' = não repete; N = avisa a cada N dias após a data, até o OK */
  repetir_cada_dias: string
  /** '' = nenhum fornecedor vinculado */
  fornecedor_cnpj: string
}

const RASCUNHO_VAZIO: Rascunho = {
  texto: '',
  repete_mensal: false,
  data: '',
  dia_mes: '10',
  dias_antes: '0',
  repetir_cada_dias: '',
  fornecedor_cnpj: '',
}

export default function Lembretes() {
  useTitulo('Lembretes')
  const { data: lembretes, isLoading } = useLembretes()
  // Lista completa (são poucos fornecedores e o select precisa de todos).
  const { data: fornecedores } = useQuery({
    queryKey: ['fornecedores', 'todos'],
    queryFn: listarFornecedores,
  })
  const qc = useQueryClient()
  const criar = useCriarLembrete()
  const editar = useEditarLembrete()
  const concluir = useConcluirLembrete()
  const excluir = useExcluirLembrete()

  // Um formulário só serve pra criar E editar: quando `editandoId` tem valor,
  // o botão vira "Salvar" e mexe no lembrete existente.
  const [rascunho, setRascunho] = useState<Rascunho>(RASCUNHO_VAZIO)
  const [editandoId, setEditandoId] = useState<string | null>(null)

  const abertos = (lembretes ?? []).filter((l) => !l.resolvido)
  const resolvidos = (lembretes ?? []).filter((l) => l.resolvido)

  function limpar() {
    setRascunho(RASCUNHO_VAZIO)
    setEditandoId(null)
  }

  function comecarEdicao(l: Lembrete) {
    setEditandoId(l.id)
    setRascunho({
      texto: l.texto,
      repete_mensal: l.repete_mensal,
      data: l.data ?? '',
      dia_mes: String(l.dia_mes ?? 10),
      dias_antes: String(l.dias_antes),
      repetir_cada_dias: l.repetir_cada_dias ? String(l.repetir_cada_dias) : '',
      fornecedor_cnpj: l.fornecedor_cnpj ?? '',
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function salvar() {
    const texto = rascunho.texto.trim()
    if (!texto) {
      toast.error('Escreva o lembrete.')
      return
    }
    const dados: DadosLembrete = {
      texto,
      repete_mensal: rascunho.repete_mensal,
      dias_antes: Number(rascunho.dias_antes) || 0,
      data: rascunho.repete_mensal ? null : rascunho.data || null,
      dia_mes: rascunho.repete_mensal ? Number(rascunho.dia_mes) : null,
      repetir_cada_dias:
        !rascunho.repete_mensal && rascunho.data && rascunho.repetir_cada_dias
          ? Number(rascunho.repetir_cada_dias)
          : null,
      fornecedor_cnpj: rascunho.fornecedor_cnpj || null,
    }
    try {
      if (editandoId) {
        await editar.mutateAsync({ id: editandoId, dados })
        toast.success('Lembrete atualizado.')
      } else {
        await criar.mutateAsync(dados)
        toast.success('Lembrete criado.')
      }
      limpar()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu pra salvar.')
    }
  }

  async function alternarResolvido(l: Lembrete) {
    try {
      await concluir.mutateAsync({ id: l.id, resolvido: l.resolvido })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu pra atualizar.')
    }
  }

  async function remover(l: Lembrete) {
    if (!window.confirm('Excluir este lembrete?')) return
    try {
      await excluir.mutateAsync(l.id)
      if (editandoId === l.id) limpar()
      toast.success('Lembrete excluído.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu pra excluir.')
    }
  }

  const salvando = criar.isPending || editar.isPending

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Lembretes</h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Sua agenda pessoal — só você vê. Anote uma tarefa solta ou uma fatura
            que se repete todo mês.
          </p>
        </div>
        {/* Etapa 5: cria um post-it que flutua por cima de TODAS as telas */}
        <button
          type="button"
          onClick={async () => {
            try {
              await criarPostit()
              await qc.invalidateQueries({ queryKey: ['postits'] })
              toast.success('Post-it criado — arrasta ele pra onde quiser.')
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Não deu pra criar.')
            }
          }}
          className="btn-secondary"
        >
          <Note className="inline align-[-0.15em]" /> Bloco de anotações
        </button>
      </div>

      {/* Formulário de criar/editar */}
      <div className="card space-y-4 p-6">
        <h2 className="text-lg font-semibold text-[var(--texto)]">
          {editandoId ? 'Editar lembrete' : 'Novo lembrete'}
        </h2>

        <input
          className="campo"
          placeholder="Ex.: pagar aluguel, ligar pro contador…"
          value={rascunho.texto}
          maxLength={500}
          onChange={(e) => setRascunho({ ...rascunho, texto: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') salvar()
          }}
        />

        <label className="flex cursor-pointer items-center gap-3 text-sm text-[var(--texto-medio)]">
          <input
            type="checkbox"
            className="h-5 w-5 rounded"
            checked={rascunho.repete_mensal}
            onChange={(e) => setRascunho({ ...rascunho, repete_mensal: e.target.checked })}
          />
          Repetir todo mês (fatura fixa)
        </label>

        <div className="flex flex-wrap items-end gap-4">
          {rascunho.repete_mensal ? (
            <label className="text-sm text-[var(--texto-medio)]">
              <span className="mb-1 block">Dia do mês</span>
              <SelectBonito
                rotulo="Dia do mês"
                classeGatilho="w-28"
                valor={String(rascunho.dia_mes)}
                aoMudar={(v) => setRascunho({ ...rascunho, dia_mes: v })}
                opcoes={Array.from({ length: 31 }, (_, i) => ({
                  valor: String(i + 1),
                  label: String(i + 1),
                }))}
              />
            </label>
          ) : (
            <label className="text-sm text-[var(--texto-medio)]">
              <span className="mb-1 block">Data (opcional)</span>
              <input
                type="date"
                className="campo w-48"
                value={rascunho.data}
                onChange={(e) => setRascunho({ ...rascunho, data: e.target.value })}
              />
            </label>
          )}

          <label className="text-sm text-[var(--texto-medio)]">
            <span className="mb-1 block">Avisar dias antes</span>
            <input
              type="number"
              min={0}
              max={60}
              className="campo w-28"
              value={rascunho.dias_antes}
              onChange={(e) => setRascunho({ ...rascunho, dias_antes: e.target.value })}
            />
          </label>

          {/* Etapa 4: alerta recorrente — repete o aviso a cada N dias após a
              data, até você dar o OK (concluir). Só faz sentido com data. */}
          {!rascunho.repete_mensal && rascunho.data && (
            <label className="text-sm text-[var(--texto-medio)]">
              <span className="mb-1 block"><Repeat className="inline align-[-0.15em]" /> Repetir aviso a cada (dias)</span>
              <input
                type="number"
                min={1}
                max={365}
                placeholder="não repete"
                className="campo w-36"
                value={rascunho.repetir_cada_dias}
                onChange={(e) => setRascunho({ ...rascunho, repetir_cada_dias: e.target.value })}
              />
            </label>
          )}
        </div>

        {/* Fatia 3: vincular a um fornecedor. O sistema não paga nem resolve
            nada sozinho — só avisa no card quando a nota dele chega no mês. */}
        <label className="block text-sm text-[var(--texto-medio)]">
          <span className="mb-1 block">Fornecedor (opcional)</span>
          <SelectBonito
            rotulo="Fornecedor do lembrete"
            classeGatilho="w-full max-w-md"
            valor={rascunho.fornecedor_cnpj}
            aoMudar={(v) => setRascunho({ ...rascunho, fornecedor_cnpj: v })}
            opcoes={[
              { valor: '', label: 'Nenhum — lembrete solto' },
              ...(fornecedores ?? []).map((f) => ({
                valor: f.cnpj,
                label: f.apelido || f.nome || f.cnpj,
              })),
            ]}
          />
          <span className="mt-1 block text-xs text-[var(--texto-2)]">
            Vinculando, o lembrete avisa quando a nota desse fornecedor chega no
            mês. Marcar como pago continua sendo você.
          </span>
        </label>

        <div className="flex gap-3">
          <button
            type="button"
            className="btn-primary px-6 disabled:opacity-50"
            disabled={salvando}
            onClick={salvar}
          >
            {salvando ? 'Salvando…' : editandoId ? 'Salvar' : 'Adicionar'}
          </button>
          {editandoId && (
            <button
              type="button"
              className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]"
              onClick={limpar}
            >
              Cancelar
            </button>
          )}
        </div>
      </div>

      {/* Lista */}
      {isLoading ? (
        <div className="card p-6 text-sm text-[var(--texto-2)]">Carregando…</div>
      ) : abertos.length === 0 && resolvidos.length === 0 ? (
        <div className="card p-8 text-center text-sm text-[var(--texto-2)]">
          Nenhum lembrete ainda. Crie o primeiro acima.
        </div>
      ) : (
        <div className="space-y-6">
          {abertos.length > 0 && (
            <div className="space-y-3">
              {abertos.map((l) => (
                <LinhaLembrete
                  key={l.id}
                  lembrete={l}
                  prazo={prazoDe(l)}
                  chegando={l.chegando}
                  onConcluir={() => alternarResolvido(l)}
                  onEditar={() => comecarEdicao(l)}
                  onExcluir={() => remover(l)}
                />
              ))}
            </div>
          )}

          {resolvidos.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-medium text-[var(--texto-2)]">Concluídos</h3>
              {resolvidos.map((l) => (
                <LinhaLembrete
                  key={l.id}
                  lembrete={l}
                  prazo={
                    l.repete_mensal && l.pago_referencia
                      ? `Pago em ${mesBr(l.pago_referencia)}`
                      : 'Concluído'
                  }
                  resolvido
                  onConcluir={() => alternarResolvido(l)}
                  onEditar={() => comecarEdicao(l)}
                  onExcluir={() => remover(l)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function LinhaLembrete({
  lembrete,
  prazo,
  resolvido,
  chegando,
  onConcluir,
  onEditar,
  onExcluir,
}: {
  lembrete: Lembrete
  prazo: string
  resolvido?: boolean
  chegando?: boolean
  onConcluir: () => void
  onEditar: () => void
  onExcluir: () => void
}) {
  return (
    <div
      className={`card flex items-center gap-3 p-4 ${resolvido ? 'opacity-60' : ''} ${
        chegando ? 'ring-1 ring-amber-300' : ''
      }`}
    >
      <button
        type="button"
        aria-label={resolvido ? 'Reabrir' : 'Concluir'}
        onClick={onConcluir}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm ${
          resolvido
            ? 'border-blue-500 bg-blue-500 text-white'
            : 'border-[var(--separador-forte)] text-transparent hover:border-blue-400'
        }`}
      >
        <Check size={12} weight="bold" className="inline align-[-0.1em]" />
      </button>

      <div className="min-w-0 flex-1">
        <p className={`truncate text-[var(--texto)] ${resolvido ? 'line-through' : ''}`}>
          {lembrete.texto}
        </p>
        <p className={`text-xs ${chegando ? 'font-medium text-amber-700' : 'text-[var(--texto-2)]'}`}>
          {chegando ? (
                  <Alarm size={13} weight="fill" className="mr-1 inline align-[-0.15em]" />
                ) : lembrete.repete_mensal && !resolvido ? (
                  <ArrowsClockwise size={13} className="mr-1 inline align-[-0.15em]" />
                ) : null}
          {prazo}
          {lembrete.dias_antes > 0 && !resolvido ? ` · avisar ${lembrete.dias_antes}d antes` : ''}
          {lembrete.repetir_cada_dias && !resolvido
            ? ` · repete a cada ${lembrete.repetir_cada_dias}d até o OK${
                lembrete.proximo_aviso ? ` (próximo: ${dataBr(lembrete.proximo_aviso)})` : ''
              }`
            : ''}
        </p>

        {/* Fatia 3: a nota do fornecedor vinculado já chegou neste mês. É só
            aviso — a nota ter chegado não quer dizer que foi paga. */}
        {lembrete.nota_do_mes && (
          <Link
            to={`/notas/${lembrete.nota_do_mes.id}`}
            className="mt-1 inline-flex max-w-full items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
            title="Abrir a nota"
          >
            <span className="truncate">
              <CheckCircle className="inline align-[-0.15em]" /> Nota chegou
              {lembrete.nota_do_mes.numero ? ` — NF ${lembrete.nota_do_mes.numero}` : ''}
              {lembrete.nota_do_mes.valor != null ? ` · ${dinheiro(lembrete.nota_do_mes.valor)}` : ''}
            </span>
            <span aria-hidden>›</span>
          </Link>
        )}
      </div>

      <button type="button" className="text-sm text-[var(--texto-2)] hover:text-[var(--texto)]" onClick={onEditar}>
        Editar
      </button>
      <button type="button" className="text-sm text-red-500 hover:text-red-700" onClick={onExcluir}>
        Excluir
      </button>
    </div>
  )
}
