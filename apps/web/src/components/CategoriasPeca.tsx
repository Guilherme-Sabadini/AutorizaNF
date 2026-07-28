// Tabela EDITÁVEL de categorias de peça (Etapa 8).
//
// Pra que serve: numa transportadora, saber se uma peça comprada pro caminhão
// de 2020 serve no de 2022 depende do TIPO da peça. Filtro, bateria e óleo
// costumam servir entre anos da mesma geração; motor, injeção e câmbio são
// específicos por ano. O sistema SUGERE a categoria pela palavra-chave que
// aparece na descrição da peça — e aqui você CONFIRMA/ajusta essa tabela.
import {
  ShieldCheck,
} from '@phosphor-icons/react'
import { useState } from 'react'
import type { CategoriaPeca, DadosCategoriaPeca } from '../lib/api'
import {
  useCategoriasPeca,
  useCriarCategoriaPeca,
  useEditarCategoriaPeca,
  useExcluirCategoriaPeca,
} from '../hooks/queries'

/** Quebra "FILTRO, ELEMENTO FILTRANTE" numa lista limpa de chips. */
function chips(palavras: string): string[] {
  return palavras
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
}

/** Mensagem amigável de um erro vindo do servidor. */
function mensagemErro(erro: unknown): string {
  return (erro as Error)?.message ?? 'Não foi possível concluir a operação.'
}

// ---- Formulário (usado tanto pra criar quanto pra editar) ----

interface FormularioProps {
  /** null = criando uma categoria nova */
  inicial: CategoriaPeca | null
  salvando: boolean
  erro: string | null
  onSalvar: (dados: DadosCategoriaPeca) => void
  onCancelar: () => void
}

function Formulario({ inicial, salvando, erro, onSalvar, onCancelar }: FormularioProps) {
  const [nome, setNome] = useState(inicial?.categoria ?? '')
  const [palavras, setPalavras] = useState(inicial?.palavras_chave ?? '')
  const [entreAnos, setEntreAnos] = useState(inicial ? inicial.compativel_entre_anos === 1 : false)
  const [essencial, setEssencial] = useState(inicial ? inicial.essencial === 1 : false)
  const [dias, setDias] = useState(inicial?.intervalo_dias != null ? String(inicial.intervalo_dias) : '')
  const [garantia, setGarantia] = useState(inicial?.garantia_dias != null ? String(inicial.garantia_dias) : '')
  const [observacao, setObservacao] = useState(inicial?.observacao ?? '')
  const [aviso, setAviso] = useState<string | null>(null)

  function enviar(evento: React.FormEvent) {
    evento.preventDefault()
    const nomeLimpo = nome.trim()
    const palavrasLimpas = chips(palavras).join(', ')
    if (!nomeLimpo) {
      setAviso('Escreva o nome da categoria (ex.: Filtro).')
      return
    }
    if (!palavrasLimpas) {
      setAviso('Escreva ao menos uma palavra-chave.')
      return
    }
    let intervalo: number | null = null
    if (dias.trim()) {
      const n = Number(dias)
      if (!Number.isInteger(n) || n < 1 || n > 3650) {
        setAviso('O prazo de troca precisa ser um número de dias entre 1 e 3650.')
        return
      }
      intervalo = n
    }
    let garantiaDias: number | null = null
    if (garantia.trim()) {
      const n = Number(garantia)
      if (!Number.isInteger(n) || n < 1 || n > 3650) {
        setAviso('A garantia precisa ser um número de dias entre 1 e 3650.')
        return
      }
      garantiaDias = n
    }
    setAviso(null)
    onSalvar({
      categoria: nomeLimpo,
      palavras_chave: palavrasLimpas,
      compativel_entre_anos: entreAnos,
      essencial,
      intervalo_dias: intervalo,
      garantia_dias: garantiaDias,
      observacao: observacao.trim() ? observacao.trim() : null,
    })
  }

  return (
    <form onSubmit={enviar} className="card border border-blue-200 p-5">
      <p className="text-sm font-semibold text-[var(--texto)]">
        {inicial ? 'Editar categoria' : 'Nova categoria'}
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs font-medium text-[var(--texto-medio)]">Nome da categoria</span>
          <input
            className="campo mt-1"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Ex.: Filtro"
            maxLength={60}
          />
        </label>

        <label className="block">
          <span className="text-xs font-medium text-[var(--texto-medio)]">Trocar a cada (dias) — opcional</span>
          <input
            className="campo mt-1"
            value={dias}
            onChange={(e) => setDias(e.target.value.replace(/\D/g, ''))}
            placeholder="Ex.: 180"
            inputMode="numeric"
          />
        </label>

        <label className="block">
          <span className="text-xs font-medium text-[var(--texto-medio)]"><ShieldCheck size={14} weight="fill" className="inline align-[-0.15em]" /> Garantia (dias) — opcional</span>
          <input
            className="campo mt-1"
            value={garantia}
            onChange={(e) => setGarantia(e.target.value.replace(/\D/g, ''))}
            placeholder="Ex.: 90"
            inputMode="numeric"
          />
          <span className="mt-1 block text-xs text-[var(--texto-2)]">
            Recompra da mesma peça pro mesmo caminhão dentro deste prazo vira alerta
            "acione a garantia — não pague de novo".
          </span>
        </label>
      </div>

      <label className="mt-4 block">
        <span className="text-xs font-medium text-[var(--texto-medio)]">Palavras-chave</span>
        <input
          className="campo mt-1"
          value={palavras}
          onChange={(e) => setPalavras(e.target.value)}
          placeholder="FILTRO, ELEMENTO FILTRANTE"
        />
        <span className="mt-1 block text-xs text-[var(--texto-2)]">
          Separe por vírgula — ex: FILTRO, ELEMENTO FILTRANTE
        </span>
      </label>

      <div className="mt-4 space-y-2">
        <label className="flex items-start gap-2 text-sm text-[var(--texto-medio)]">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={entreAnos}
            onChange={(e) => setEntreAnos(e.target.checked)}
          />
          <span>Costuma servir entre anos da mesma geração</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-[var(--texto-medio)]">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={essencial}
            onChange={(e) => setEssencial(e.target.checked)}
          />
          <span>Peça essencial de manutenção</span>
        </label>
      </div>

      <label className="mt-4 block">
        <span className="text-xs font-medium text-[var(--texto-medio)]">Observação — opcional</span>
        <textarea
          className="campo mt-1 h-20 resize-none"
          value={observacao}
          onChange={(e) => setObservacao(e.target.value)}
          placeholder="Ex.: conferir o número de peça antes de aproveitar em outro ano."
          maxLength={300}
        />
      </label>

      {(aviso || erro) && (
        <p className="mt-3 text-sm font-medium text-red-600">{aviso ?? erro}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={salvando}
          className="min-h-[44px] rounded-full bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
        >
          {salvando ? 'Salvando…' : 'Salvar'}
        </button>
        <button
          type="button"
          onClick={onCancelar}
          className="min-h-[44px] rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-5 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
        >
          Cancelar
        </button>
      </div>
    </form>
  )
}

// ---- Cartão de uma categoria já cadastrada ----

interface CartaoProps {
  categoria: CategoriaPeca
  confirmandoExclusao: boolean
  excluindo: boolean
  onEditar: () => void
  onExcluir: () => void
  onCancelarExclusao: () => void
}

function Cartao({
  categoria,
  confirmandoExclusao,
  excluindo,
  onEditar,
  onExcluir,
  onCancelarExclusao,
}: CartaoProps) {
  const serveEntreAnos = categoria.compativel_entre_anos === 1
  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-[var(--texto)]">{categoria.categoria}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {chips(categoria.palavras_chave).map((palavra) => (
              <span
                key={palavra}
                className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-1 text-xs font-medium text-[var(--texto-medio)]"
              >
                {palavra}
              </span>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              serveEntreAnos ? 'bg-green-100 text-green-700' : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-medio)]'
            }`}
          >
            {serveEntreAnos ? 'serve entre anos' : 'específica por ano'}
          </span>
          {categoria.essencial === 1 && (
            <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-700">
              essencial
            </span>
          )}
          {categoria.intervalo_dias != null && (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
              troca a cada {categoria.intervalo_dias} dias
            </span>
          )}
          {categoria.garantia_dias != null && (
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">
              <ShieldCheck size={14} weight="fill" className="inline align-[-0.15em]" /> garantia {categoria.garantia_dias} dias
            </span>
          )}
        </div>
      </div>

      {categoria.observacao && (
        <p className="mt-3 text-sm text-[var(--texto-medio)]">{categoria.observacao}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onEditar}
          className="min-h-[40px] rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
        >
          Editar
        </button>
        {confirmandoExclusao ? (
          <>
            <button
              type="button"
              onClick={onExcluir}
              disabled={excluindo}
              className="min-h-[40px] rounded-full bg-red-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              {excluindo ? 'Excluindo…' : 'Confirmar exclusão?'}
            </button>
            <button
              type="button"
              onClick={onCancelarExclusao}
              className="min-h-[40px] rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
            >
              Cancelar
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onExcluir}
            className="min-h-[40px] rounded-full border border-red-200 bg-[var(--fundo-elevado)] px-4 text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
          >
            Excluir
          </button>
        )}
      </div>
    </div>
  )
}

// ---- Componente principal ----

export default function CategoriasPeca() {
  const { data: categorias, isLoading } = useCategoriasPeca()
  const criar = useCriarCategoriaPeca()
  const editar = useEditarCategoriaPeca()
  const excluir = useExcluirCategoriaPeca()

  // 'novo' = formulário em branco; um id = editando aquela categoria
  const [formulario, setFormulario] = useState<'novo' | string | null>(null)
  const [confirmando, setConfirmando] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const editando =
    formulario && formulario !== 'novo'
      ? (categorias ?? []).find((c) => c.id === formulario) ?? null
      : null

  function fecharFormulario() {
    setFormulario(null)
    setErro(null)
  }

  function salvar(dados: DadosCategoriaPeca) {
    setErro(null)
    if (editando) {
      editar.mutate(
        { id: editando.id, dados },
        { onSuccess: fecharFormulario, onError: (e: unknown) => setErro(mensagemErro(e)) },
      )
      return
    }
    criar.mutate(dados, {
      onSuccess: fecharFormulario,
      onError: (e: unknown) => setErro(mensagemErro(e)),
    })
  }

  function pedirExclusao(id: string) {
    setErro(null)
    if (confirmando !== id) {
      setConfirmando(id)
      return
    }
    excluir.mutate(id, {
      onSuccess: () => setConfirmando(null),
      onError: (e: unknown) => {
        setConfirmando(null)
        setErro(mensagemErro(e))
      },
    })
  }

  const salvando = criar.isPending || editar.isPending

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
            Categorias de peça
          </h2>
          <p className="mt-1 text-sm text-[var(--texto-medio)]">
            Esta tabela diz se uma peça comprada pra um caminhão costuma servir em outro ano do
            mesmo modelo. Filtro, bateria e óleo geralmente servem; motor, injeção e câmbio são
            específicos por ano. O sistema sugere a categoria pela palavra-chave da descrição da
            peça — aqui você confirma e ajusta.
          </p>
        </div>
        {formulario !== 'novo' && (
          <button
            type="button"
            onClick={() => {
              setFormulario('novo')
              setErro(null)
            }}
            className="min-h-[44px] shrink-0 rounded-full bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
          >
            + Nova categoria
          </button>
        )}
      </div>

      {erro && !formulario && <p className="text-sm font-medium text-red-600">{erro}</p>}

      {formulario === 'novo' && (
        <Formulario
          key="nova"
          inicial={null}
          salvando={salvando}
          erro={erro}
          onSalvar={salvar}
          onCancelar={fecharFormulario}
        />
      )}

      {isLoading && (
        <div className="space-y-3">
          <div className="skeleton h-28 rounded-3xl" />
          <div className="skeleton h-28 rounded-3xl" />
          <div className="skeleton h-28 rounded-3xl" />
        </div>
      )}

      {!isLoading && (categorias ?? []).length === 0 && formulario !== 'novo' && (
        <div className="card p-5">
          <p className="text-sm text-[var(--texto-medio)]">
            Nenhuma categoria cadastrada ainda. Clique em "+ Nova categoria" pra começar (ex.:
            Filtro, Bateria, Óleo).
          </p>
        </div>
      )}

      {!isLoading &&
        (categorias ?? []).map((categoria) =>
          editando && editando.id === categoria.id ? (
            <Formulario
              key={categoria.id}
              inicial={categoria}
              salvando={salvando}
              erro={erro}
              onSalvar={salvar}
              onCancelar={fecharFormulario}
            />
          ) : (
            <Cartao
              key={categoria.id}
              categoria={categoria}
              confirmandoExclusao={confirmando === categoria.id}
              excluindo={excluir.isPending && confirmando === categoria.id}
              onEditar={() => {
                setFormulario(categoria.id)
                setErro(null)
                setConfirmando(null)
              }}
              onExcluir={() => pedirExclusao(categoria.id)}
              onCancelarExclusao={() => setConfirmando(null)}
            />
          ),
        )}
    </section>
  )
}
