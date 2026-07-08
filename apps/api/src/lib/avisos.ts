// Central de Avisos (Etapa 3) — criação dos avisos que o sininho do admin
// mostra. REGRA DE OURO: aviso NUNCA trava o fluxo principal — toda função
// aqui engole o próprio erro (só loga). Dedupe por (tipo, chave): enquanto
// houver um aviso ABERTO igual, não recria.

import { avisoTipoAtivo } from './configuracoes';

export type TipoAviso = 'duplicata' | 'filial' | 'nome_parecido' | 'divergencia';
export type SeveridadeAviso = 'info' | 'atencao';

/** Uma linha da comparação lado a lado da tela de avisos */
export interface ComparacaoCampo {
  campo: string;
  a: string | null;
  b: string | null;
}

/** O que vai no payload (JSON) — ids pras ações + a comparação pronta */
export interface PayloadAviso {
  nota_id?: string;
  nota_existente_id?: string;
  fornecedor_id?: string;
  fornecedor_existente_id?: string;
  /** Rótulos das colunas da comparação (ex.: "Nota barrada" / "Nota existente") */
  rotulo_a?: string;
  rotulo_b?: string;
  comparacao?: ComparacaoCampo[];
}

export async function criarAviso(
  db: D1Database,
  aviso: {
    tipo: TipoAviso;
    severidade: SeveridadeAviso;
    titulo: string;
    descricao?: string | null;
    /** Identidade do aviso pro dedupe (ex.: 'duplicata:<id da existente>') */
    chave: string;
    payload?: PayloadAviso;
  }
): Promise<void> {
  try {
    // Tipo desligado nas Configurações (Etapa 4)? Não gera.
    if (!(await avisoTipoAtivo(db, aviso.tipo))) return;

    const aberto = await db
      .prepare(`SELECT id FROM avisos WHERE tipo = ? AND chave = ? AND status = 'aberto' LIMIT 1`)
      .bind(aviso.tipo, aviso.chave)
      .first();
    if (aberto) return; // já tem um igual esperando — não empilha

    const agora = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO avisos (id, tipo, severidade, titulo, descricao, payload, chave, lido, status, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'aberto', ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        aviso.tipo,
        aviso.severidade,
        aviso.titulo,
        aviso.descricao ?? null,
        aviso.payload ? JSON.stringify(aviso.payload) : null,
        aviso.chave,
        agora,
        agora
      )
      .run();
  } catch (erro) {
    console.error('Falha ao criar aviso (ignorada — não trava o fluxo):', erro);
  }
}

// ---- Similaridade de nomes (comparação simples de propósito) ----

/** Nome de empresa "canônico" pra comparar: maiúsculo, sem acento, sem os
 *  sufixos societários (LTDA/ME/EPP/EIRELI/S.A.), só letras/números/espaço. */
export function nomeCanonico(nome: string): string {
  return nome
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // tira acentos (combinantes do NFD)
    .replace(/\b(LTDA|EIRELI|EPP|ME|S\/?A|S\.A\.?)\b/g, ' ')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Distância de edição (Levenshtein) — quantas letras mudam de um pro outro. */
function distanciaEdicao(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let anterior = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const atual = [i];
    for (let j = 1; j <= n; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + custo);
    }
    anterior = atual;
  }
  return anterior[n];
}

/**
 * "Muito parecidos" = quase o mesmo nome (possível cadastro errado / typo no
 * CNPJ). Compara os canônicos SEM espaço: iguais, um contém o outro, ou
 * similaridade de edição ≥ 85% ("THERMO DALLA" vs "THERMO DALA"). NÃO casa
 * empresas que só compartilham uma palavra genérica ("AUTO PEÇAS SILVA" vs
 * "AUTO PEÇAS SOUZA") — a distância entre os sufixos derruba a similaridade.
 */
export function nomesParecidos(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const ca = nomeCanonico(a).replace(/ /g, '');
  const cb = nomeCanonico(b).replace(/ /g, '');
  if (ca.length < 5 || cb.length < 5) return false;
  if (ca === cb) return true;
  if ((ca.length >= 8 && cb.includes(ca)) || (cb.length >= 8 && ca.includes(cb))) return true;
  const similaridade = 1 - distanciaEdicao(ca, cb) / Math.max(ca.length, cb.length);
  return similaridade >= 0.85;
}

/** Linha de fornecedor usada nas buscas de similaridade */
export type FornecedorResumo = {
  id: string;
  cnpj: string;
  cnpj_raiz: string;
  nome: string | null;
};

/** Primeiro fornecedor com nome MUITO parecido e CNPJ (raiz) diferente. */
export async function acharNomeParecido(
  db: D1Database,
  nome: string | null,
  cnpjRaizNova: string
): Promise<FornecedorResumo | null> {
  if (!nome) return null;
  try {
    const { results } = await db
      .prepare(`SELECT id, cnpj, cnpj_raiz, nome FROM fornecedores WHERE cnpj_raiz != ?`)
      .bind(cnpjRaizNova)
      .all<FornecedorResumo>();
    return results.find((f) => nomesParecidos(f.nome, nome)) ?? null;
  } catch (erro) {
    console.error('Busca de nome parecido falhou (ignorada):', erro);
    return null;
  }
}
