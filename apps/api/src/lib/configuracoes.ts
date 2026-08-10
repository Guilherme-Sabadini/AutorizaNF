// Configurações gerais do sistema (Etapa 4) — chave/valor no D1, com PADRÃO
// pra toda chave ausente. Nunca lança na leitura: valor ilegível cai no padrão.
import type { TipoAviso } from './avisos';

export interface Configuracoes {
  /** Prefixo do número da guia de pagamento (GP-2026-0001) */
  guia_prefixo: string;
  /** Vencimento sugerido no modal da guia = hoje + N dias */
  guia_vencimento_dias: number;
  /**
   * Prazo do aprovador em HORAS (Trilha B da Mesa): nota esperando resposta há
   * mais que isso pinta o aprovador de vermelho na Mesa (e é o corte do
   * "Cobrar"). Default 48h — o mesmo corte que o SLA já usava.
   */
  prazo_aprovador_horas: number;
  /**
   * KILL SWITCH da auto-aprovação por regra (Fase 4, freio 4): enquanto for
   * false, NENHUMA regra auto-aprova, mesmo com opt-in. Default DESLIGADO.
   */
  auto_aprovacao_ativa: boolean;
  /**
   * JANELA DE ARREPENDIMENTO (item 1) em MINUTOS: nota nova com destino claro
   * entra agendada e vai sozinha pro aprovador quando o prazo vence. 0 =
   * DESLIGADO (fluxo manual de sempre). Nasce desligado de proposito — igual
   * ao kill switch da auto-aprovacao, ligar e decisao do dono.
   */
  janela_envio_min: number;
  /**
   * Boletos por email (29/07): ASSUNTO que contém qualquer destas palavras é
   * descartado direto (recibo de motorista etc.) — sem aviso, com registro.
   * Editável em Configurações; minúsculas, comparação case-insensitive.
   */
  boletos_assuntos_descarte: string[];
  /** Liga/desliga cada tipo de aviso do sino */
  avisos_ativos: Record<TipoAviso, boolean>;
  /**
   * Entrada de emergência (break-glass): enquanto true, a senha mestre
   * (ADMIN_PASSWORD) loga como admin principal — garante que você nunca fica
   * trancado fora. Pode ser desligada (só admin principal, via /api/usuarios).
   */
  login_mestre_ativo: boolean;
  /**
   * AUTO-DESCARTE de comprovante (Fase 2, 1ª ação do classificador — 04/08):
   * anexo de email que a IA classifica como 'comprovante' com confiança alta
   * (recibo de descarga/chapa/acerto — o reembolso de motorista que não é
   * boleto) vai sozinho pros descartados e o aviso pendente é arquivado.
   * SEMPRE recuperável (Reprocessar/reenvio). Aprovado pelo Guilherme 04/08 —
   * nasce LIGADO. Boleto/nota/fatura NUNCA são tocados por isto.
   */
  auto_descarte_comprovante: boolean;
  /**
   * FATURA AUTOMÁTICA (06/08, pedido do Guilherme "quero que seja
   * automático"): fatura de consumo e guia de tributo que a IA lê com
   * confiança alta viram nota sozinhas (status 'recebida', pra conferir e
   * pagar — nunca autorizadas nem pagas). Nasce LIGADO. Desligar faz elas
   * voltarem a só aparecer na área Boletos.
   */
  fatura_automatica: boolean;
  /**
   * FREIO DE CUSTO DA IA (10/08 — "não quero mais a IA lendo todo doc que
   * chega do email"): true = leitura automática de PDF por IA no email, mas SÓ
   * quando a regra falhou E o documento tem prova de que é da Barbieri, e no
   * máximo 1 chamada por documento. false = zero IA automática no email —
   * cada pendente vira um botão "Ler com IA" na área Boletos.
   */
  ia_email_automatica: boolean;
  /**
   * Teto DIÁRIO de leituras de documento por IA (chamadas "pesadas", com o
   * arquivo em base64 — onde o token explode). Estourou o teto → o documento
   * fica 'aguardando' e o cron tenta no dia seguinte. Chamada de texto
   * (resumo ✨, categoria) não conta no teto, só no painel.
   */
  ia_teto_diario: number;
}

export const CONFIG_PADRAO: Configuracoes = {
  guia_prefixo: 'GP',
  guia_vencimento_dias: 7,
  prazo_aprovador_horas: 48,
  auto_aprovacao_ativa: false,
  janela_envio_min: 0,
  // 30/07: "pagamento de descarga" e "pagamento de chapa" entraram no padrão —
  // os 5 "a revisar" fúteis de produção eram todos comprovantes desses dois.
  boletos_assuntos_descarte: ['acerto', 'reembolso', 'pagamento de descarga', 'pagamento de chapa'],
  login_mestre_ativo: true,
  auto_descarte_comprovante: true,
  fatura_automatica: true,
  ia_email_automatica: true,
  ia_teto_diario: 40,
  avisos_ativos: {
    duplicata: true,
    // Diagnóstico 28/07 (decisão do Guilherme): filial, divergencia e
    // fornecedor_novo nasceram ligados e ele NUNCA resolveu nenhum (40
    // abertos, 100% lidos e ignorados) — viraram ruído que ensinou a ignorar
    // o sino. Desligados por padrão; religa em Configurações se mudar de ideia.
    filial: false,
    nome_parecido: true,
    divergencia: false,
    fornecedor_bloqueado: true,
    sla_parada: true,
    conta_recorrente: true,
    lote_concluido: true,
    estoque_acao: true,
    troca_precipitada: true,
    preco_acima_padrao: true,
    preco_acordado_furado: true,
    fornecedor_novo: false, // desligado 28/07 (decisão do Guilherme, ver `filial`)
    robo_mudo: true,
    ingestao_atrasada: true,
    resumo_descartes: true,
    recorrente_sem_nota: true,
    itens_nao_gravados: true,
    aplicacao_divergente: true,
    nota_devolvida: true,
    envio_agendado: true,
    boleto_casado: true,
    boleto_pendente: true,
  },
};

/** Todos os tipos de aviso — usado no PUT de configurações e na leitura. */
export const TIPOS_AVISO = [
  'duplicata',
  'filial',
  'nome_parecido',
  'divergencia',
  'fornecedor_bloqueado',
  'sla_parada',
  'conta_recorrente',
  'lote_concluido',
  'estoque_acao',
  'troca_precipitada',
  'preco_acima_padrao',
  'preco_acordado_furado',
  'fornecedor_novo',
  'robo_mudo',
  'ingestao_atrasada',
  'resumo_descartes',
  'recorrente_sem_nota',
  'itens_nao_gravados',
  'aplicacao_divergente',
  'nota_devolvida',
  'envio_agendado',
  'boleto_casado',
  'boleto_pendente',
] as const;

/** Prefixo canônico: 1–8 caracteres A–Z/0–9, maiúsculo. null se inválido. */
export function normalizarPrefixoGuia(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const limpo = valor.trim().toUpperCase();
  return /^[A-Z0-9]{1,8}$/.test(limpo) ? limpo : null;
}

/** Lê TODAS as configurações, mesclando com os padrões. */
export async function lerConfiguracoes(db: D1Database): Promise<Configuracoes> {
  const config: Configuracoes = {
    ...CONFIG_PADRAO,
    avisos_ativos: { ...CONFIG_PADRAO.avisos_ativos },
  };
  try {
    const { results } = await db
      .prepare('SELECT chave, valor FROM configuracoes')
      .all<{ chave: string; valor: string }>();
    for (const linha of results) {
      let v: unknown;
      try {
        v = JSON.parse(linha.valor);
      } catch {
        continue; // valor corrompido: mantém o padrão
      }
      if (linha.chave === 'guia_prefixo') {
        const p = normalizarPrefixoGuia(v);
        if (p) config.guia_prefixo = p;
      } else if (linha.chave === 'guia_vencimento_dias') {
        if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 180) {
          config.guia_vencimento_dias = v;
        }
      } else if (linha.chave === 'prazo_aprovador_horas') {
        if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 720) {
          config.prazo_aprovador_horas = v;
        }
      } else if (linha.chave === 'janela_envio_min') {
        if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1440) {
          config.janela_envio_min = v;
        }
      } else if (linha.chave === 'boletos_assuntos_descarte') {
        if (Array.isArray(v)) {
          config.boletos_assuntos_descarte = v
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim().toLowerCase())
            .filter((x) => x.length >= 3 && x.length <= 40)
            .slice(0, 30);
        }
      } else if (linha.chave === 'auto_aprovacao_ativa') {
        if (typeof v === 'boolean') config.auto_aprovacao_ativa = v;
      } else if (linha.chave === 'auto_descarte_comprovante') {
        if (typeof v === 'boolean') config.auto_descarte_comprovante = v;
      } else if (linha.chave === 'fatura_automatica') {
        if (typeof v === 'boolean') config.fatura_automatica = v;
      } else if (linha.chave === 'ia_email_automatica') {
        if (typeof v === 'boolean') config.ia_email_automatica = v;
      } else if (linha.chave === 'ia_teto_diario') {
        if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 500) {
          config.ia_teto_diario = v;
        }
      } else if (linha.chave === 'login_mestre_ativo') {
        if (typeof v === 'boolean') config.login_mestre_ativo = v;
      } else if (linha.chave === 'avisos_ativos' && v && typeof v === 'object') {
        for (const tipo of TIPOS_AVISO) {
          const b = (v as Record<string, unknown>)[tipo];
          if (typeof b === 'boolean') config.avisos_ativos[tipo] = b;
        }
      }
    }
  } catch (erro) {
    console.error('Falha ao ler configurações (usando padrões):', erro);
  }
  return config;
}

/** true se aquele tipo de aviso está ligado (usado por criarAviso). */
export async function avisoTipoAtivo(db: D1Database, tipo: TipoAviso): Promise<boolean> {
  const config = await lerConfiguracoes(db);
  return config.avisos_ativos[tipo] !== false;
}
