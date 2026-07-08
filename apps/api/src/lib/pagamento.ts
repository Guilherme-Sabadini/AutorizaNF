// Dados de pagamento do fornecedor (Etapa 2): Pix e/ou conta bancária, tudo
// OPCIONAL. Validação LEVE — o objetivo é pegar erro de digitação óbvio, não
// reimplementar as regras do Bacen. Reusado pelo POST /api/fornecedores e
// pelo modal da guia (pagamento manual + "salvar no cadastro").
import { normalizarCnpj, cnpjValido } from './cnpj';

export const TIPOS_PIX = ['cnpj', 'cpf', 'email', 'telefone', 'aleatoria'] as const;
export type TipoPix = (typeof TIPOS_PIX)[number];

export interface DadosPagamento {
  pix_tipo: TipoPix | null;
  pix_chave: string | null;
  banco_nome: string | null;
  banco_agencia: string | null;
  banco_conta: string | null;
  banco_tipo_conta: string | null;
  banco_favorecido_nome: string | null;
  banco_favorecido_doc: string | null;
}

export type ResultadoPagamento =
  | { ok: true; dados: DadosPagamento }
  | { ok: false; erro: string };

function texto(valor: unknown, max = 120): string | null {
  return typeof valor === 'string' && valor.trim() !== '' ? valor.trim().slice(0, max) : null;
}

/** Chave Pix compatível com o tipo declarado? (checagem leve) */
export function validarChavePix(tipo: TipoPix, chave: string): string | null {
  const limpa = chave.trim();
  switch (tipo) {
    case 'cnpj': {
      const c = normalizarCnpj(limpa);
      return c && cnpjValido(c) ? c : null;
    }
    case 'cpf': {
      const d = limpa.replace(/\D/g, '');
      return d.length === 11 ? d : null;
    }
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpa) ? limpa.toLowerCase() : null;
    case 'telefone': {
      const d = limpa.replace(/\D/g, '');
      // 10-11 dígitos nacionais, ou 12-13 com o 55 na frente
      return d.length >= 10 && d.length <= 13 ? d : null;
    }
    case 'aleatoria': {
      // chave aleatória do Bacen é um UUID
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(limpa)
        ? limpa.toLowerCase()
        : null;
    }
  }
}

/**
 * Valida o bloco de pagamento vindo do cliente. Campos ausentes viram null
 * (Pix e banco são opcionais e independentes); Pix exige tipo + chave juntos
 * e a chave tem que bater com o tipo.
 */
export function validarPagamento(corpo: Record<string, unknown>): ResultadoPagamento {
  const pixTipoBruto = texto(corpo.pix_tipo, 20);
  const pixChaveBruta = texto(corpo.pix_chave, 140);

  let pixTipo: TipoPix | null = null;
  let pixChave: string | null = null;
  if (pixTipoBruto || pixChaveBruta) {
    if (!pixTipoBruto || !(TIPOS_PIX as readonly string[]).includes(pixTipoBruto)) {
      return { ok: false, erro: 'Tipo de chave Pix inválido — use cnpj, cpf, email, telefone ou aleatoria.' };
    }
    if (!pixChaveBruta) {
      return { ok: false, erro: 'Informe a chave Pix.' };
    }
    const chave = validarChavePix(pixTipoBruto as TipoPix, pixChaveBruta);
    if (!chave) {
      return { ok: false, erro: `A chave Pix não parece válida para o tipo "${pixTipoBruto}".` };
    }
    pixTipo = pixTipoBruto as TipoPix;
    pixChave = chave;
  }

  const banco: Pick<
    DadosPagamento,
    'banco_nome' | 'banco_agencia' | 'banco_conta' | 'banco_tipo_conta' | 'banco_favorecido_nome' | 'banco_favorecido_doc'
  > = {
    banco_nome: texto(corpo.banco_nome, 80),
    banco_agencia: texto(corpo.banco_agencia, 20),
    banco_conta: texto(corpo.banco_conta, 30),
    banco_tipo_conta: texto(corpo.banco_tipo_conta, 30),
    banco_favorecido_nome: texto(corpo.banco_favorecido_nome, 160),
    banco_favorecido_doc: texto(corpo.banco_favorecido_doc, 20),
  };
  // Dados bancários: se começou a preencher, banco + agência + conta são o mínimo
  const algumBanco = Object.values(banco).some((v) => v !== null);
  if (algumBanco && (!banco.banco_nome || !banco.banco_agencia || !banco.banco_conta)) {
    return { ok: false, erro: 'Dados bancários incompletos — informe banco, agência e conta.' };
  }

  return { ok: true, dados: { pix_tipo: pixTipo, pix_chave: pixChave, ...banco } };
}

/** Algum meio de pagamento preenchido? (Pix ou conta) */
export function temPagamento(d: DadosPagamento): boolean {
  return (d.pix_tipo !== null && d.pix_chave !== null) || d.banco_conta !== null;
}
