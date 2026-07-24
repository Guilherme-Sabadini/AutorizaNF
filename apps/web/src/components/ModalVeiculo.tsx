// Modal de cadastro/edição de um veículo da frota. Usado na lista (Veiculos) e
// na ficha (VeiculoDetalhe). Cria quando `editando` é null, senão edita.
import { useState } from 'react'
import { toast } from 'sonner'
import type { DadosVeiculo, Veiculo } from '../lib/api'
import { useCriarVeiculo, useEditarVeiculo } from '../hooks/queries'

const vazio: DadosVeiculo = {
  placa: '',
  renavam: '',
  ano_modelo: null,
  ano_fabricacao: null,
  tipo: '',
  tipo_carreta: '',
  marca_modelo: '',
  chassi: '',
  cidade: '',
}

export default function ModalVeiculo({
  editando,
  aoFechar,
}: {
  editando: Veiculo | null
  aoFechar: () => void
}) {
  const [form, setForm] = useState<DadosVeiculo>(
    editando
      ? {
          placa: editando.placa,
          renavam: editando.renavam ?? '',
          ano_modelo: editando.ano_modelo,
          ano_fabricacao: editando.ano_fabricacao,
          tipo: editando.tipo ?? '',
          tipo_carreta: editando.tipo_carreta ?? '',
          marca_modelo: editando.marca_modelo ?? '',
          chassi: editando.chassi ?? '',
          cidade: editando.cidade ?? '',
        }
      : vazio,
  )
  const criar = useCriarVeiculo()
  const editar = useEditarVeiculo()
  const salvando = criar.isPending || editar.isPending

  function set<K extends keyof DadosVeiculo>(campo: K, valor: DadosVeiculo[K]) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  async function salvar() {
    if (!form.placa?.trim()) {
      toast.error('Informe a placa.')
      return
    }
    try {
      if (editando) await editar.mutateAsync({ id: editando.id, dados: form })
      else await criar.mutateAsync(form)
      toast.success(editando ? 'Veículo atualizado.' : 'Veículo cadastrado.')
      aoFechar()
    } catch (e) {
      toast.error((e as Error).message || 'Não consegui salvar.')
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      onClick={aoFechar}
    >
      <div
        className="card max-h-[92vh] w-full max-w-lg overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold text-[var(--texto)]">
          {editando ? `Editar ${editando.placa}` : 'Novo veículo'}
        </h2>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Placa</span>
            <input
              className="campo mt-1 font-mono uppercase"
              value={form.placa ?? ''}
              onChange={(e) => set('placa', e.target.value.toUpperCase())}
              placeholder="ABC1D23"
            />
          </label>
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Renavam</span>
            <input
              className="campo mt-1"
              value={form.renavam ?? ''}
              onChange={(e) => set('renavam', e.target.value)}
            />
          </label>
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Tipo</span>
            <input
              className="campo mt-1"
              value={form.tipo ?? ''}
              onChange={(e) => set('tipo', e.target.value)}
              placeholder="Cavalo / Carreta"
            />
          </label>
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Marca / Modelo</span>
            <input
              className="campo mt-1"
              value={form.marca_modelo ?? ''}
              onChange={(e) => set('marca_modelo', e.target.value)}
            />
          </label>
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Ano modelo</span>
            <input
              className="campo mt-1"
              inputMode="numeric"
              value={form.ano_modelo ?? ''}
              onChange={(e) => set('ano_modelo', e.target.value ? Number(e.target.value) : null)}
            />
          </label>
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Ano fabricação</span>
            <input
              className="campo mt-1"
              inputMode="numeric"
              value={form.ano_fabricacao ?? ''}
              onChange={(e) => set('ano_fabricacao', e.target.value ? Number(e.target.value) : null)}
            />
          </label>
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Cidade</span>
            <input
              className="campo mt-1"
              value={form.cidade ?? ''}
              onChange={(e) => set('cidade', e.target.value)}
            />
          </label>
          <label className="col-span-1 text-sm">
            <span className="text-[var(--texto-medio)]">Tipo carreta</span>
            <input
              className="campo mt-1"
              value={form.tipo_carreta ?? ''}
              onChange={(e) => set('tipo_carreta', e.target.value)}
            />
          </label>
          <label className="col-span-2 text-sm">
            <span className="text-[var(--texto-medio)]">Chassi</span>
            <input
              className="campo mt-1 font-mono"
              value={form.chassi ?? ''}
              onChange={(e) => set('chassi', e.target.value)}
            />
          </label>
        </div>
        <div className="mt-5 flex gap-3">
          <button type="button" onClick={aoFechar} className="btn-secondary flex-1">
            Cancelar
          </button>
          <button type="button" onClick={salvar} disabled={salvando} className="btn-primary flex-1">
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    </div>
  )
}
