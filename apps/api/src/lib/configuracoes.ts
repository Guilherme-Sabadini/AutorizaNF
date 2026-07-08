// Configurações gerais do sistema (Etapa 4) — chave/valor no D1, com PADRÃO
// pra toda chave ausente. Nunca lança na leitura: valor ilegível cai no padrão.
import type { TipoAviso } from './avisos';

export interface Configuracoes {
  /** Prefixo do número da guia de pagamento (GP-2026-0001) */
  guia_prefixo: string;
  /** Vencimento sugerido no modal da guia = hoje + N dias */
  guia_vencimento_dias: number;
  /** Liga/desliga cada tipo de aviso do sino */
  avisos_ativos: Record<TipoAviso, boolean>;
}

export const CONFIG_PADRAO: Configuracoes = {
  guia_prefixo: 'GP',
  guia_vencimento_dias: 7,
  avisos_ativos: { duplicata: true, filial: true, nome_parecido: true, divergencia: true },
};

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
      } else if (linha.chave === 'avisos_ativos' && v && typeof v === 'object') {
        for (const tipo of ['duplicata', 'filial', 'nome_parecido', 'divergencia'] as TipoAviso[]) {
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
