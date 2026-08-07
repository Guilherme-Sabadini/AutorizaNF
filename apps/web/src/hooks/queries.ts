// Hooks de dados com React Query — a fonte da fluidez estilo Multa Control.
// As telas leem daqui em vez de fazer fetch na mão: ao voltar numa tela, os
// dados vêm do cache NA HORA e revalidam em segundo plano (sem skeleton).
// As mutações invalidam as chaves certas pra tudo ficar coerente sozinho.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  adicionarComentario,
  adicionarNotaAoLink,
  adicionarNotasAoLinkLote,
  atualizarPlacaNota,
  autorizarNotaAdmin,
  conferirConta,
  buscarFilaEstoque,
  enviarAnexoNota,
  removerAnexoNota,
  contadorAvisos,
  desfazerEnviadaFinanceiro,
  ajustarAgendamento,
  aplicarLote,
  definirPadraoPorCnpj,
  planoLote,
  editarNota,
  reabrirNota,
  descartarFornecedorNota,
  recuperarNota,
  removerComentario,
  salvarPlacasNota,
  salvarVencimentoNota,
  salvarRateioNota,
  salvarTagsNota,
  editarResumoNota,
  gerarDanfeNota,
  enviarLote,
  enviarWhatsApp,
  excluirNota,
  gerarGuia,
  ignorarAviso,
  listarAvisos,
  type NivelAviso,
  listarDescartes,
  listarFiliaisNotas,
  obterMesa,
  obterEsperando,
  recuperarDescarte,
  type FiltroDescartes,
  listarFornecedoresPagina,
  listarGestores,
  listarNotas,
  listarSla,
  marcarAvisosLidos,
  marcarEnviadaFinanceiro,
  obterConfiguracoes,
  linterRoteamento,
  obterNota,
  custoDaNota,
  painelCusto,
  comparacaoCusto,
  movimentoCusto,
  ppvCusto,
  maverickCusto,
  abcCusto,
  cpiCusto,
  cuboCusto,
  consolidacaoCusto,
  roiCusto,
  benfordCusto,
  custoForaDasContas,
  itemCustoDetalhe,
  listarModelosFrota,
  unificarModelosFrota,
  mapaCusto,
  oportunidadesRegiao,
  consolidacaoRegiao,
  painelCategorizar,
  categorizarLote,
  acionarAchado,
  type EixoAbc,
  type EixoCubo,
  custoVeiculos,
  fichaVeiculo,
  listarVeiculos,
  criarVeiculo,
  editarVeiculo,
  ativarVeiculo,
  excluirVeiculo,
  serieCusto,
  gastoPorCategoria,
  alertasCusto,
  fornecedorItensCusto,
  rankingCusto,
  melhorPorCategoria,
  modeloPecas,
  compararFornecedoresCusto,
  custoModelos,
  trocasPrecipitadas,
  produtoDoCusto,
  listarCategorias,
  listarCategoriasPeca,
  listarNotasFornecedor,
  listarBloqueiosBoleto,
  obterAreaBoletos,
  obterSecaoBoletos,
  type SecaoBoletos,
  obterFornecedor,
  criarCategoriaPeca,
  editarCategoriaPeca,
  excluirCategoriaPeca,
  itensComCategoria,
  confirmarCategoriaItem,
  type PeriodoVeiculo,
  type FiltrosCusto,
  type ControlesLente,
  type DadosVeiculo,
  type DadosCategoriaPeca,
  resolverAviso,
  salvarConfiguracoes,
  listarLembretes,
  contadorLembretes,
  criarLembrete,
  editarLembrete,
  concluirLembrete,
  reabrirLembrete,
  excluirLembrete,
  type Aviso,
  type CamposEditaveisNota,
  type Configuracoes,
  type DadosLembrete,
  type FiltrosAutorizacoes,
  type FiltrosNotas,
  type ModoEnvioLote,
  type PeriodoSla,
} from '../lib/api'

// Parâmetros da lista paginada de fornecedores (chave de cache da tela)
export interface ParamsFornecedores {
  pagina: number
  por_pagina?: number
  busca?: string
}

// Chaves de cache centralizadas (evita string solta e erro de digitação)
export const chaves = {
  notas: (filtros: FiltrosNotas) => ['notas', filtros] as const,
  notasTodas: ['notas'] as const,
  nota: (id: string) => ['nota', id] as const,
  custoNota: (id: string) => ['nota', id, 'custo'] as const,
  custoPainel: ['custo-painel'] as const,
  custoVeiculos: (dias: PeriodoVeiculo) => ['custo-veiculos', dias] as const,
  // Módulo Custo (Etapa 8) — tudo abaixo do prefixo ['custo'] pra invalidar junto
  custoSerie: (meses: number, fornecedor = '') => ['custo', 'serie', meses, fornecedor] as const,
  custoRanking: (c?: ControlesLente) =>
    [
      'custo',
      'ranking',
      c?.fornecedor ?? '',
      c?.categoria ?? '',
      String(c?.dias ?? ''),
      c?.modo ?? 'importa',
      c?.busca ?? '',
      c?.pagina ?? 1,
      c?.por_pagina ?? 30,
    ] as const,
  custoComparar: (a?: string, b?: string, f?: FiltrosCusto) =>
    ['custo', 'comparar', a ?? '', b ?? '', f?.categoria ?? '', String(f?.dias ?? '')] as const,
  custoMelhorCategoria: (c?: ControlesLente) =>
    [
      'custo',
      'melhor-categoria',
      c?.categoria ?? '',
      String(c?.dias ?? ''),
      c?.modo ?? 'importa',
      c?.busca ?? '',
      c?.pagina ?? 1,
      c?.por_pagina ?? 30,
    ] as const,
  custoModeloPecas: (modelo: string, f?: FiltrosCusto) =>
    ['custo', 'modelo-pecas', modelo, f?.categoria ?? '', String(f?.dias ?? '')] as const,
  custoModelos: (dias: PeriodoVeiculo) => ['custo', 'modelos', dias] as const,
  custoProduto: (chave: string) => ['custo', 'produto', chave] as const,
  custoComparacao: (c?: ControlesLente) =>
    [
      'custo',
      'comparacao',
      c?.modo ?? 'importa',
      c?.busca ?? '',
      c?.fornecedor ?? '',
      c?.categoria ?? '',
      String(c?.dias ?? ''),
      c?.pagina ?? 1,
      c?.por_pagina ?? 30,
    ] as const,
  custoMovimento: (lente: string, c?: ControlesLente) =>
    [
      'custo',
      'movimento',
      lente,
      c?.modo ?? 'importa',
      c?.busca ?? '',
      c?.fornecedor ?? '',
      c?.categoria ?? '',
      String(c?.dias ?? ''),
      c?.pagina ?? 1,
      c?.por_pagina ?? 30,
    ] as const,
  custoTrocas: (dias: PeriodoVeiculo, c?: ControlesLente) =>
    ['custo', 'trocas', dias, c?.busca ?? '', c?.pagina ?? 1, c?.por_pagina ?? 30] as const,
  custoPpv: (c?: ControlesLente) =>
    [
      'custo',
      'ppv',
      c?.fornecedor ?? '',
      c?.categoria ?? '',
      String(c?.dias ?? ''),
      c?.busca ?? '',
      c?.pagina ?? 1,
      c?.por_pagina ?? 30,
    ] as const,
  custoMaverick: (c?: ControlesLente) =>
    [
      'custo',
      'maverick',
      c?.fornecedor ?? '',
      c?.categoria ?? '',
      String(c?.dias ?? ''),
      c?.busca ?? '',
      c?.pagina ?? 1,
      c?.por_pagina ?? 30,
    ] as const,
  categoriasPeca: () => ['custo', 'categorias-peca'] as const,
  itensCategoria: () => ['custo', 'itens-categoria'] as const,
  veiculos: (params: { busca: string; ativo?: '1' | '0'; pagina: number; por_pagina?: number }) =>
    ['veiculos', params] as const,
  veiculosTodos: ['veiculos'] as const,
  fichaVeiculo: (id: string, dias: PeriodoVeiculo) => ['veiculo', id, 'ficha', dias] as const,
  autorizacoes: (filtros: FiltrosAutorizacoes) => ['autorizacoes', filtros] as const,
  gestores: ['gestores'] as const,
  sla: (dias: PeriodoSla) => ['sla', dias] as const,
  avisos: (arquivados: boolean, pagina: number, porPagina = 50) =>
    ['avisos', arquivados, pagina, porPagina] as const,
  avisosTodos: ['avisos'] as const,
  avisosContador: ['avisos', 'contador'] as const,
  fornecedores: (params: ParamsFornecedores) => ['fornecedores', params] as const,
  fornecedoresTodos: ['fornecedores'] as const,
  configuracoes: ['configuracoes'] as const,
  lembretes: ['lembretes'] as const,
  lembretesContador: ['lembretes', 'contador'] as const,
  descartes: (filtro: FiltroDescartes, pagina: number, porPagina = 50) =>
    ['descartes', filtro, pagina, porPagina] as const,
  descartesTodos: ['descartes'] as const,
  filiaisNotas: ['notas-filiais'] as const,
}

// ---- Leituras ----

export function useNotas(filtros: FiltrosNotas) {
  return useQuery({
    queryKey: chaves.notas(filtros),
    queryFn: () => listarNotas(filtros),
  })
}

export function useNota(id: string | undefined) {
  return useQuery({
    queryKey: chaves.nota(id ?? ''),
    queryFn: () => obterNota(id as string),
    enabled: Boolean(id),
  })
}

/** "O Olho" do custo de uma nota (tríade: preço justo, custo futuro, contestação). */
export function useCustoNota(id: string | undefined) {
  return useQuery({
    queryKey: chaves.custoNota(id ?? ''),
    queryFn: () => custoDaNota(id as string),
    enabled: Boolean(id),
    staleTime: 5 * 60 * 1000,
  })
}

/** A área "Custo": onde dá pra economizar + o que mudou de preço. */
export function usePainelCusto() {
  return useQuery({
    queryKey: chaves.custoPainel,
    queryFn: painelCusto,
    staleTime: 5 * 60 * 1000,
  })
}

/** Lente "onde economizar" — a mesma consulta serve o modo enxuto e o "Tudo". */
export function useComparacaoCusto(ativo: boolean, controles?: ControlesLente) {
  return useQuery({
    queryKey: chaves.custoComparacao(controles),
    queryFn: () => comparacaoCusto(controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior, // troca de página sem piscar
    staleTime: 5 * 60 * 1000,
  })
}

/** Lente de movimento de preço (subiu / melhorou / tudo). */
export function useMovimentoCusto(
  lente: 'subiu' | 'melhorou' | 'tudo',
  ativo: boolean,
  controles?: ControlesLente,
) {
  return useQuery({
    queryKey: chaves.custoMovimento(lente, controles),
    queryFn: () => movimentoCusto(lente, controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** PPV — quanto se pagou acima do preço-padrão de cada item (o número do mês). */
export function usePpvCusto(ativo: boolean, controles?: ControlesLente) {
  return useQuery({
    queryKey: chaves.custoPpv(controles),
    queryFn: () => ppvCusto(controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Maverick — comprou do caro tendo o barato; soma o R$ vazado. */
export function useMaverickCusto(ativo: boolean, controles?: ControlesLente) {
  return useQuery({
    queryKey: chaves.custoMaverick(controles),
    queryFn: () => maverickCusto(controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Custo por veículo (placa). `ativo` só busca quando a lente está aberta. */
export function useCustoVeiculos(dias: PeriodoVeiculo, ativo: boolean) {
  return useQuery({
    queryKey: chaves.custoVeiculos(dias),
    queryFn: () => custoVeiculos(dias),
    enabled: ativo,
    staleTime: 5 * 60 * 1000,
  })
}

// ---- Módulo Custo (Etapa 8) ----
// Tudo aqui é análise pesada no servidor: cache de 5 minutos, igual ao
// useCustoVeiculos. As lentes que só abrem no clique usam `ativo`.

/** Onde um fornecedor cobra mais que o mais barato (só quando a linha expande). */
export function useFornecedorItensCusto(cnpj: string | null, filtros?: FiltrosCusto) {
  return useQuery({
    queryKey: ['custo', 'fornecedor-itens', cnpj ?? '', filtros?.categoria ?? '', String(filtros?.dias ?? '')] as const,
    queryFn: () => fornecedorItensCusto(cnpj as string, filtros),
    enabled: !!cnpj,
    staleTime: 5 * 60 * 1000,
  })
}

/** Sino da área de Custo: itens caros + oportunidades de troca, ao vivo. */
export function useAlertasCusto() {
  return useQuery({
    queryKey: ['custo', 'alertas'] as const,
    queryFn: alertasCusto,
    staleTime: 5 * 60 * 1000,
  })
}

/** Gasto por categoria de peça no período (a lente "por categoria" do Panorama). */
export function useGastoCategoria(dias: PeriodoVeiculo, ativo: boolean) {
  return useQuery({
    queryKey: ['custo', 'gasto-categoria', dias] as const,
    queryFn: () => gastoPorCategoria(dias),
    enabled: ativo,
    staleTime: 5 * 60 * 1000,
  })
}

/** Curva ABC (80/20): onde o gasto se concentra, por produto ou fornecedor. */
export function useAbcCusto(eixo: EixoAbc, ativo: boolean, filtros?: FiltrosCusto) {
  return useQuery({
    queryKey: ['custo', 'abc', eixo, filtros?.fornecedor ?? '', filtros?.categoria ?? '', String(filtros?.dias ?? '')] as const,
    queryFn: () => abcCusto(eixo, filtros),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** CPI: inflação real da cesta (índice de preço próprio). */
export function useCpiCusto(meses: number, ativo: boolean, filtros?: FiltrosCusto) {
  return useQuery({
    queryKey: ['custo', 'cpi', meses, filtros?.fornecedor ?? '', filtros?.categoria ?? '', String(filtros?.dias ?? '')] as const,
    queryFn: () => cpiCusto(meses, filtros),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Cubo de gastos (cross-tab de dois eixos). */
export function useCuboCusto(linha: EixoCubo, coluna: EixoCubo, ativo: boolean, filtros?: FiltrosCusto) {
  return useQuery({
    queryKey: ['custo', 'cubo', linha, coluna, filtros?.fornecedor ?? '', filtros?.categoria ?? '', String(filtros?.dias ?? '')] as const,
    queryFn: () => cuboCusto(linha, coluna, filtros),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Consolidação de fornecedores por categoria. */
export function useConsolidacaoCusto(ativo: boolean, filtros?: FiltrosCusto) {
  return useQuery({
    queryKey: ['custo', 'consolidacao', filtros?.fornecedor ?? '', filtros?.categoria ?? '', String(filtros?.dias ?? '')] as const,
    queryFn: () => consolidacaoCusto(filtros),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Benford: valores das notas que fogem da curva (forense). */
export function useBenfordCusto(ativo: boolean) {
  return useQuery({
    queryKey: ['custo', 'benford'] as const,
    queryFn: () => benfordCusto(),
    enabled: ativo,
    staleTime: 5 * 60 * 1000,
  })
}

/** Painel de categorização: fornecedores ordenados pelo gasto sem categoria. */
export function usePainelCategorizar(ativo: boolean) {
  return useQuery({
    queryKey: ['custo', 'categorizar'] as const,
    queryFn: () => painelCategorizar(),
    enabled: ativo,
    staleTime: 30 * 1000,
  })
}

/** Classifica fornecedores em lote e retroage nas notas antigas. */
export function useCategorizarLote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (itens: { fornecedor_id: string; categoria: string }[]) => categorizarLote(itens),
    onSuccess: () => {
      // Categoria mexe em nota, fornecedor e em TODA lente de custo.
      qc.invalidateQueries({ queryKey: ['custo'] })
      qc.invalidateQueries({ queryKey: ['fornecedores'] })
      qc.invalidateQueries({ queryKey: ['notas'] })
    },
  })
}

/** Consolidação regional: onde o gasto está pulverizado e o que dá pra juntar. */
export function useConsolidacaoRegiao(ativo: boolean, controles?: ControlesLente) {
  return useQuery({
    queryKey: ['custo', 'consolidacao-regiao', controles] as const,
    queryFn: () => consolidacaoRegiao(controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 60 * 1000,
  })
}

/** Oportunidades regionais: dava pra ter comprado do vizinho por menos. */
export function useOportunidadesRegiao(ativo: boolean, controles?: ControlesLente) {
  return useQuery({
    queryKey: ['custo', 'oportunidades-regiao', controles] as const,
    queryFn: () => oportunidadesRegiao(controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 60 * 1000,
  })
}

/** Mapa do Brasil: gasto por UF + fornecedores localizados (bolhas). */
export function useMapaCusto(dias: number | 'tudo', ativo: boolean) {
  return useQuery({
    queryKey: ['custo', 'mapa', dias] as const,
    queryFn: () => mapaCusto(dias),
    enabled: ativo,
    staleTime: 60 * 1000,
  })
}

/** Modelos EFETIVOS da frota (com grafias) — a tela "Unificar modelos". */
export function useModelosFrota(ativo: boolean) {
  return useQuery({
    queryKey: ['veiculos', 'modelos'] as const,
    queryFn: () => listarModelosFrota(),
    enabled: ativo,
    staleTime: 60 * 1000,
  })
}

/** Unifica grafias de modelo num nome canônico (invalida frota + custo). */
export function useUnificarModelos() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ de, para }: { de: string[]; para: string }) => unificarModelosFrota(de, para),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['veiculos'] })
      qc.invalidateQueries({ queryKey: ['custo'] })
    },
  })
}

/** Página do item: ficha da peça com série de preço, fornecedores e aplicação. */
export function useItemCusto(id: string | undefined) {
  return useQuery({
    queryKey: ['custo', 'item', id] as const,
    queryFn: () => itemCustoDetalhe(id!),
    enabled: !!id,
    staleTime: 60 * 1000,
  })
}

/** Fora das contas: o que o motor de custo NÃO conseguiu comparar (e por quê). */
export function useForaDasContas(ativo: boolean) {
  return useQuery({
    queryKey: ['custo', 'fora-das-contas'] as const,
    queryFn: () => custoForaDasContas(),
    enabled: ativo,
    staleTime: 60 * 1000,
  })
}

/** ROI: funil "apontado → agido" por mês. */
export function useRoiCusto(meses: number, ativo: boolean) {
  return useQuery({
    queryKey: ['custo', 'roi', meses] as const,
    queryFn: () => roiCusto(meses),
    enabled: ativo,
    staleTime: 5 * 60 * 1000,
  })
}

/** Marca que agiu num achado (registra na auditoria e revalida o ROI). */
export function useAcionarAchado() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: acionarAchado,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['custo', 'roi'] }),
  })
}

/** Gasto mês a mês (linha do tempo) + tendência. */
export function useSerieCusto(meses = 12, fornecedor?: string) {
  return useQuery({
    queryKey: chaves.custoSerie(meses, fornecedor ?? ''),
    queryFn: () => serieCusto(meses, fornecedor),
    staleTime: 5 * 60 * 1000,
  })
}

/** Ranking de fornecedores por sobrepreço (com filtros da F3). */
export function useRankingCusto(ativo = true, controles?: ControlesLente) {
  return useQuery({
    queryKey: chaves.custoRanking(controles),
    queryFn: () => rankingCusto(controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Melhor fornecedor de cada categoria de peça (F1). */
export function useMelhorPorCategoria(ativo = true, controles?: ControlesLente) {
  return useQuery({
    queryKey: chaves.custoMelhorCategoria(controles),
    queryFn: () => melhorPorCategoria(controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Compara dois fornecedores item a item (sem a e b, só traz a lista pra escolher). */
export function useCompararFornecedoresCusto(
  a?: string,
  b?: string,
  ativo = true,
  filtros?: FiltrosCusto,
) {
  return useQuery({
    queryKey: chaves.custoComparar(a, b, filtros),
    queryFn: () => compararFornecedoresCusto(a, b, filtros),
    enabled: ativo,
    staleTime: 5 * 60 * 1000,
  })
}

/** Preço da mesma peça por fornecedor dentro de um modelo (F5). */
export function useModeloPecas(modelo: string, ativo = true, filtros?: FiltrosCusto) {
  return useQuery({
    queryKey: chaves.custoModeloPecas(modelo, filtros),
    queryFn: () => modeloPecas(modelo, filtros),
    enabled: ativo && !!modelo,
    staleTime: 5 * 60 * 1000,
  })
}

/** Custo por modelo de veículo no período. */
export function useCustoModelos(dias: PeriodoVeiculo, ativo = true) {
  return useQuery({
    queryKey: chaves.custoModelos(dias),
    queryFn: () => custoModelos(dias),
    enabled: ativo,
    staleTime: 5 * 60 * 1000,
  })
}

/** Peça essencial comprada de novo pra mesma placa antes da hora (Etapa 9). */
export function useTrocasPrecipitadas(
  dias: PeriodoVeiculo,
  ativo = true,
  controles?: ControlesLente,
) {
  return useQuery({
    queryKey: chaves.custoTrocas(dias, controles),
    queryFn: () => trocasPrecipitadas(dias, controles),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Ficha de um produto (histórico de compras e preços). Com `null` não busca. */
export function useProdutoCusto(chave: string | null) {
  return useQuery({
    queryKey: chaves.custoProduto(chave ?? ''),
    queryFn: () => produtoDoCusto(chave as string),
    enabled: Boolean(chave),
    staleTime: 5 * 60 * 1000,
  })
}

/** Categorias de peça (o dicionário que ensina o sistema a agrupar). */
export function useCategoriasPeca() {
  return useQuery({
    queryKey: chaves.categoriasPeca(),
    queryFn: listarCategoriasPeca,
    staleTime: 5 * 60 * 1000,
  })
}

/** Itens do catálogo com a categoria que caiu neles (pra confirmar na mão). */
export function useItensCategoria(ativo = true) {
  return useQuery({
    queryKey: chaves.itensCategoria(),
    queryFn: itensComCategoria,
    enabled: ativo,
    staleTime: 5 * 60 * 1000,
  })
}

// Mexer no dicionário de categorias muda todas as análises de custo —
// por isso invalida o prefixo ['custo'] inteiro além da lista de categorias.
function useMutacaoCategoriaPeca<T>(fn: (arg: T) => Promise<unknown>, tambemItens = false) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.categoriasPeca() })
      qc.invalidateQueries({ queryKey: ['custo'] })
      if (tambemItens) qc.invalidateQueries({ queryKey: chaves.itensCategoria() })
    },
  })
}

export function useCriarCategoriaPeca() {
  return useMutacaoCategoriaPeca((dados: DadosCategoriaPeca) => criarCategoriaPeca(dados))
}

export function useEditarCategoriaPeca() {
  return useMutacaoCategoriaPeca(({ id, dados }: { id: string; dados: DadosCategoriaPeca }) =>
    editarCategoriaPeca(id, dados),
  )
}

export function useExcluirCategoriaPeca() {
  return useMutacaoCategoriaPeca((id: string) => excluirCategoriaPeca(id), true)
}

/** Admin confirma (ou corrige) a categoria de um item do catálogo. */
export function useConfirmarCategoriaItem() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, categoria }: { id: string; categoria: string | null }) =>
      confirmarCategoriaItem(id, categoria),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['custo'] })
    },
  })
}

// ---- Cadastro de veículos (frota) ----

export function useVeiculos(params: {
  busca: string
  ativo?: '1' | '0'
  pagina: number
  por_pagina?: number
}) {
  return useQuery({
    queryKey: chaves.veiculos(params),
    queryFn: () => listarVeiculos({ ...params, por_pagina: params.por_pagina ?? 30 }),
    placeholderData: (anterior) => anterior,
  })
}

/** Ficha de um veículo (identidade + custo no período + notas). */
export function useFichaVeiculo(id: string, dias: PeriodoVeiculo) {
  return useQuery({
    queryKey: chaves.fichaVeiculo(id, dias),
    queryFn: () => fichaVeiculo(id, dias),
    placeholderData: (anterior) => anterior,
    staleTime: 5 * 60 * 1000,
  })
}

/** Depois de mexer na frota, revalida a lista, a ficha aberta E o custo. */
function useMutacaoVeiculo<T>(fn: (arg: T) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.veiculosTodos })
      qc.invalidateQueries({ queryKey: ['veiculo'] })
      qc.invalidateQueries({ queryKey: ['custo-veiculos'] })
    },
  })
}

export function useCriarVeiculo() {
  return useMutacaoVeiculo((dados: DadosVeiculo) => criarVeiculo(dados))
}
export function useEditarVeiculo() {
  return useMutacaoVeiculo(({ id, dados }: { id: string; dados: DadosVeiculo }) => editarVeiculo(id, dados))
}
export function useAtivarVeiculo() {
  return useMutacaoVeiculo(({ id, ativo }: { id: string; ativo: boolean }) => ativarVeiculo(id, ativo))
}
export function useExcluirVeiculo() {
  return useMutacaoVeiculo((id: string) => excluirVeiculo(id))
}

export function useGestores() {
  return useQuery({ queryKey: chaves.gestores, queryFn: listarGestores })
}

export function useSla(dias: PeriodoSla) {
  return useQuery({ queryKey: chaves.sla(dias), queryFn: () => listarSla(dias) })
}

// Contador do sininho — revalida a cada 60s e ao voltar o foco pra janela.
// staleTime 0 pra o refetchOnWindowFocus não ser bloqueado pelo staleTime
// global de 5 min (main.tsx).
export function useContadorAvisos() {
  return useQuery({
    queryKey: chaves.avisosContador,
    queryFn: contadorAvisos,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
}

export function useAvisos(
  arquivados: boolean,
  pagina: number,
  porPagina = 50,
  nivel: NivelAviso = 'caixa',
) {
  return useQuery({
    queryKey: [...chaves.avisos(arquivados, pagina, porPagina), nivel] as const,
    queryFn: () => listarAvisos(arquivados, { pagina, por_pagina: porPagina }, nivel),
  })
}

// Mesa de trabalho (Trilha B): a tela inicial. staleTime curto — é a tela de
// "agora"; o placeholderData global segura o flash na revisita.
export function useMesa() {
  return useQuery({
    queryKey: ['mesa'] as const,
    queryFn: obterMesa,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  })
}

// Item 8 (28/07): categorias no cache compartilhado — Nova nota, filtros da
// lista e FornecedorDetalhe pediam a mesma lista de novo a cada visita.
export function useCategorias() {
  return useQuery({
    queryKey: ['categorias'] as const,
    queryFn: listarCategorias,
    staleTime: 5 * 60 * 1000,
  })
}

// Item 8 (28/07): ficha do fornecedor no cache — revisitar não recarrega frio.
export function useFornecedorDetalhe(id: string | undefined) {
  return useQuery({
    queryKey: ['fornecedor', id] as const,
    queryFn: () => obterFornecedor(id!),
    enabled: !!id,
    staleTime: 30_000,
  })
}

export function useNotasFornecedor(id: string | undefined) {
  return useQuery({
    queryKey: ['fornecedor', id, 'notas'] as const,
    queryFn: () => listarNotasFornecedor(id!),
    enabled: !!id,
    staleTime: 30_000,
  })
}

// Área Boletos (29/07): o que chegou no boletos@ — casados/avaliar/descartados
// 30/07: o resumo/contagens vêm aqui; as LISTAS vêm por seção, paginadas.
export function useAreaBoletos() {
  return useQuery({
    queryKey: ['emails', 'boletos'] as const,
    queryFn: obterAreaBoletos,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  })
}

export function useSecaoBoletos(secao: SecaoBoletos, pagina: number) {
  return useQuery({
    queryKey: ['emails', 'boletos', secao, pagina] as const,
    queryFn: () => obterSecaoBoletos(secao, pagina),
    staleTime: 30_000,
    placeholderData: (anterior) => anterior, // troca de página sem flash
  })
}

export function useBloqueiosBoleto() {
  return useQuery({
    queryKey: ['emails', 'bloqueios'] as const,
    queryFn: listarBloqueiosBoleto,
    staleTime: 60_000,
  })
}

// Item 7/8 (28/07): a fila do estoque no cache padrão — revisita instantânea
// e a lista de aprovadores (pro "não é minha") vem na mesma viagem.
export function useFilaEstoque() {
  return useQuery({
    queryKey: ['estoque', 'fila'] as const,
    queryFn: buscarFilaEstoque,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  })
}

// Item 6 (28/07): vencimento preenchido NA fila de pagamento (Mesa), na hora
// em que o boleto chega por email/zap. Revalida a Mesa (reordena a fila) e a
// nota (o detalhe mostra a data nova).
export function useSalvarVencimento() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, vencimento }: { id: string; vencimento: string | null }) =>
      salvarVencimentoNota(id, vencimento),
    onSuccess: (_r, { id }) => {
      qc.invalidateQueries({ queryKey: ['mesa'] })
      qc.invalidateQueries({ queryKey: chaves.nota(id) })
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

/** Item 13 — linter do roteamento. Configuração muda pouco: cache de 5 min. */
export function useLinterRoteamento() {
  return useQuery({
    queryKey: ['linter-roteamento'] as const,
    queryFn: linterRoteamento,
    staleTime: 5 * 60 * 1000,
  })
}

/** Item 2 — "estou esperando": aging de APROVAÇÃO (bloco da Mesa). */
export function useEsperando() {
  return useQuery({
    queryKey: ['mesa', 'esperando'] as const,
    queryFn: obterEsperando,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  })
}

// Filiais que existem nas notas (Trilha A, achado B6) — alimenta o filtro da
// tela Notas com dados reais, não lista fixa. Muda raramente: cache de 10 min.
export function useFiliaisNotas() {
  return useQuery({
    queryKey: chaves.filiaisNotas,
    queryFn: listarFiliaisNotas,
    staleTime: 10 * 60 * 1000,
  })
}

// Lixeira da importação (24/07/2026) — o que a porta automática filtrou.
export function useDescartes(filtro: FiltroDescartes, pagina: number, porPagina = 50) {
  return useQuery({
    queryKey: chaves.descartes(filtro, pagina, porPagina),
    queryFn: () => listarDescartes(filtro, { pagina, por_pagina: porPagina }),
  })
}

// Recuperar descarte: o XML re-entra ignorando os filtros e vira nota normal.
// Invalida a lixeira E as listas de notas (a nota nova precisa aparecer).
export function useRecuperarDescarte() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => recuperarDescarte(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.descartesTodos })
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

// Fornecedores paginados por grupo (Fase 1) — a tela lê daqui; o cache guarda
// cada página/busca separadamente pra a revisita ser instantânea.
export function useFornecedoresPagina(params: ParamsFornecedores) {
  return useQuery({
    queryKey: chaves.fornecedores(params),
    queryFn: () => listarFornecedoresPagina(params),
  })
}

// Forma dos caches de lista de avisos (pros updates otimistas abaixo).
// CUIDADO: a chave do CONTADOR (['avisos','contador']) também casa o prefixo
// ['avisos'] — todo update otimista precisa checar a forma do dado antes.
type CacheAvisos = { avisos: Aviso[]; nao_lidos: number; paginacao: unknown }
function ehCacheListaAvisos(dados: unknown): dados is CacheAvisos {
  return Boolean(dados && typeof dados === 'object' && Array.isArray((dados as CacheAvisos).avisos))
}

// Ao abrir a central, marca como lidas (tira o destaque de "novo") — mas o
// badge NÃO zera mais (item 9, 28/07): ele conta o que está ABERTO, e
// pendência só sai resolvendo/ignorando. "Lido" tinha virado a saída fácil.
export function useMarcarAvisosLidos() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => marcarAvisosLidos(),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: chaves.avisosTodos })
    },
  })
}

// Resolver/ignorar: o aviso SOME da lista na hora (otimista); se o servidor
// recusar, volta como estava (rollback) e o toast de erro global avisa.
export function useArquivarAviso() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, acao }: { id: string; acao: 'resolver' | 'ignorar' }) =>
      acao === 'resolver' ? resolverAviso(id) : ignorarAviso(id),
    onMutate: async ({ id }) => {
      await qc.cancelQueries({ queryKey: chaves.avisosTodos })
      const anteriores = qc.getQueriesData({ queryKey: chaves.avisosTodos })
      qc.setQueriesData({ queryKey: chaves.avisosTodos }, (dados: unknown) => {
        if (!ehCacheListaAvisos(dados)) return dados
        return { ...dados, avisos: dados.avisos.filter((a) => a.id !== id) }
      })
      return { anteriores }
    },
    onError: (_erro, _vars, ctx) => {
      for (const [chave, dados] of ctx?.anteriores ?? []) qc.setQueryData(chave, dados)
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: chaves.avisosTodos })
      // Item 9: a Mesa lista os acionáveis — resolver/ignorar atualiza lá também
      qc.invalidateQueries({ queryKey: ['mesa'] })
    },
  })
}

// ---- Mutações (invalidam o que precisa; o erro vira toast no MutationCache) ----

// Toda mudança de status mexe na fila, nos contadores da lista e na própria nota.
// B4 do plano Mesa (achado B8): as invalidações do 'fila-pagar' saíram — a rota
// /a-pagar era um endpoint MORTO (nenhuma tela lia); a Mesa tem a fila própria.
function useInvalidarAposStatus() {
  const qc = useQueryClient()
  return (notaId: string) => {
    qc.invalidateQueries({ queryKey: chaves.notasTodas })
    qc.invalidateQueries({ queryKey: ['mesa'] })
    qc.invalidateQueries({ queryKey: chaves.nota(notaId) })
  }
}

// "Enviada ao financeiro": o botão saiu da tela (D-2 — 0 usos), a mutação fica
// só por segurança de tipo; o otimista da fila-pagar morreu junto com a rota.
export function useMarcarFinanceiro() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => marcarEnviadaFinanceiro(id),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useDesfazerFinanceiro() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => desfazerEnviadaFinanceiro(id),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useEnviarWhatsApp() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => enviarWhatsApp(id),
    onSuccess: (resposta) => {
      qc.setQueryData(chaves.nota(resposta.nota.id), resposta.nota)
      invalidar(resposta.nota.id)
    },
  })
}

export function useAutorizarAdmin() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, observacao }: { id: string; observacao?: string }) =>
      autorizarNotaAdmin(id, observacao),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

/** Confere uma conta (fatura/guia) — o fluxo sem aprovador da Fase 3. */
export function useConferirConta() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, observacao }: { id: string; observacao?: string }) =>
      conferirConta(id, observacao),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useReabrirNota() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => reabrirNota(id),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

// Adiciona a nota à página fixa (/p/) do aprovador, sem gerar link/WhatsApp.
export function useAdicionarAoLink() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, gestorId }: { id: string; gestorId?: string }) =>
      adicionarNotaAoLink(id, gestorId),
    onSuccess: (resultado) => {
      qc.setQueryData(chaves.nota(resultado.nota.id), resultado.nota)
      invalidar(resultado.nota.id)
    },
  })
}

// Descarte por fornecedor (0037): arquiva as pendentes do CNPJ + marca o
// fornecedor. Some da fila principal — invalida listas/contadores.
export function useDescartarFornecedor() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => descartarFornecedorNota(id),
    onSuccess: (_arquivadas, id) => {
      invalidar(id)
      qc.invalidateQueries({ queryKey: ['fornecedores'] })
    },
  })
}

// Recupera uma nota descartada (volta pra fila) — atualiza a nota + listas.
export function useRecuperarNota() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => recuperarNota(id),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

// Anotações (Fase 3B) — só a nota em si muda; não mexe em fila/contadores
export function useAdicionarComentario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, texto }: { id: string; texto: string }) => adicionarComentario(id, texto),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useRemoverComentario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, comentarioId }: { id: string; comentarioId: string }) =>
      removerComentario(id, comentarioId),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useSalvarTags() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, tags }: { id: string; tags: string[] }) => salvarTagsNota(id, tags),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

// Item 4: editar o resumo que o gestor vê. Só o detalhe da nota muda.
export function useEditarResumo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, resumo }: { id: string; resumo: string | null }) =>
      editarResumoNota(id, resumo),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

// DANFE: (re)gera o documento auxiliar do XML. Só o detalhe da nota muda.
export function useGerarDanfe() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => gerarDanfeNota(id),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useEnviarAnexo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      arquivos,
      tipo,
      lerIa,
    }: {
      id: string
      arquivos: File[]
      tipo: 'os' | 'outro'
      lerIa?: boolean
    }) => enviarAnexoNota(id, arquivos, tipo, lerIa),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useRemoverAnexo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, anexoId }: { id: string; anexoId: string }) =>
      removerAnexoNota(id, anexoId),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useSalvarRateio() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      rateio,
    }: {
      id: string
      rateio: { rotulo: string; valor_centavos: number }[]
    }) => salvarRateioNota(id, rateio),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useSalvarPlacas() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, placas }: { id: string; placas: string[] }) => salvarPlacasNota(id, placas),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useAtualizarPlaca() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, placa }: { id: string; placa: string | null }) =>
      atualizarPlacaNota(id, placa),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

export function useEnviarLote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      notaIds,
      overrideGestorId,
      pedirEstoque,
      modo,
    }: {
      notaIds: string[]
      overrideGestorId?: string
      pedirEstoque?: boolean
      modo?: ModoEnvioLote
    }) => enviarLote(notaIds, overrideGestorId, pedirEstoque, modo),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

// Adiciona várias notas à página fixa do aprovador (sem WhatsApp).
export function useAdicionarAoLinkLote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ notaIds, gestorId }: { notaIds: string[]; gestorId?: string }) =>
      adicionarNotasAoLinkLote(notaIds, gestorId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

// ---- Configurações gerais (Etapa 4) ----

export function useConfiguracoes() {
  return useQuery({ queryKey: chaves.configuracoes, queryFn: obterConfiguracoes })
}

export function useSalvarConfiguracoes() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (campos: Partial<Configuracoes>) => salvarConfiguracoes(campos),
    onSuccess: (config) => {
      qc.setQueryData(chaves.configuracoes, config)
    },
  })
}

// Editar dados / trocar destinatário: atualiza a nota no cache e revalida as
// listas (emitente, valor, gestor aparecem lá).
export function useEditarNota() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, campos }: { id: string; campos: CamposEditaveisNota }) =>
      editarNota(id, campos),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

/** Item 1 — cancela/reagenda o envio automático de UMA nota (janela de
 *  arrependimento). Invalida as listas pro chip sumir/atualizar. */
export function useAjustarAgendamento() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ notaId, dados }: { notaId: string; dados: { minutos?: number; cancelar?: boolean } }) =>
      ajustarAgendamento(notaId, dados),
    onSuccess: (_r, { notaId }) => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      qc.invalidateQueries({ queryKey: chaves.nota(notaId) })
    },
  })
}

/** 9.4 — calcula o plano da ação em lote. É LEITURA (não muda nada), mas vive
 *  como mutation porque é sob demanda, com corpo. */
export function usePlanoLote() {
  return useMutation({
    mutationFn: (dados: Parameters<typeof planoLote>[0]) => planoLote(dados),
  })
}

/** 9.4 — aplica o plano exibido. Mexe em notas (e, no escopo 'padrao', em
 *  fornecedores), então invalida as duas famílias. */
export function useAplicarLote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: Parameters<typeof aplicarLote>[0]) => aplicarLote(dados),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      qc.invalidateQueries({ queryKey: chaves.fornecedoresTodos })
      // A Mesa (e o bloco "estou esperando") conta notas por status — o lote
      // acabou de mudar isso. O prefixo ['mesa'] pega os dois queries.
      qc.invalidateQueries({ queryKey: ['mesa'] })
    },
  })
}

/** 9.2 — 2º seletor da tela de notas: define o aprovador PADRÃO do fornecedor
 *  pelo CNPJ da nota. Mexe em fornecedores E nas notas 'recebida' dele, então
 *  invalida as duas famílias de cache. */
export function useDefinirPadraoAprovador() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: Parameters<typeof definirPadraoPorCnpj>[0]) => definirPadraoPorCnpj(dados),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      qc.invalidateQueries({ queryKey: ['fornecedores'] })
    },
  })
}

// Gerar guia de pagamento (Etapa 2): o detalhe de cada nota ganha o selo da
// guia, então invalida as notas envolvidas além das listas.
export function useGerarGuia() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (entrada: Parameters<typeof gerarGuia>[0]) => gerarGuia(entrada),
    onSuccess: (_guia, entrada) => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      // Item 6 (28/07): a guia agora MARCA as notas como pagas — a fila "pra
      // pagar" da Mesa muda junto.
      qc.invalidateQueries({ queryKey: ['mesa'] })
      for (const id of entrada.nota_ids) {
        qc.invalidateQueries({ queryKey: chaves.nota(id) })
      }
    },
  })
}

// Excluir: tira a nota do cache e revalida listas e fila a pagar.
export function useExcluirNota() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => excluirNota(id),
    onSuccess: (_resultado, id) => {
      qc.removeQueries({ queryKey: chaves.nota(id) })
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

// ---- Lembretes (agenda pessoal, privada por usuário) ----

export function useLembretes() {
  return useQuery({ queryKey: chaves.lembretes, queryFn: listarLembretes })
}

// Badge no menu: polling leve, igual ao contador de avisos. Como a chave é
// prefixada por ['lembretes'], as mutações da lista já revalidam o badge.
export function useContadorLembretes() {
  return useQuery({
    queryKey: chaves.lembretesContador,
    queryFn: contadorLembretes,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
}

export function useCriarLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: DadosLembrete) => criarLembrete(dados),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}

export function useEditarLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, dados }: { id: string; dados: DadosLembrete }) => editarLembrete(id, dados),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}

export function useConcluirLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, resolvido }: { id: string; resolvido: boolean }) =>
      resolvido ? reabrirLembrete(id) : concluirLembrete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}

export function useExcluirLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => excluirLembrete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}
