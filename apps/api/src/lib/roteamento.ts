// ---------------------------------------------------------------------------
// CARIMBO DE PROVENIÊNCIA (item 3 do plano de automação, 27/07/2026)
//
// Responde "por que esta nota foi pra ESTA pessoa?" — pergunta que o sistema
// não sabia responder depois do cadastro: a origem da sugestão existia só na
// resposta do preview e evaporava.
//
// Agora o motivo é MATERIALIZADO na linha da nota (migration 0066), no espírito
// do CODEOWNERS do GitHub (mostra a linha que decidiu) e do `reason` tipado do
// LaunchDarkly. Vira selo na nota e destrava a pergunta inversa ("quais notas
// foram pro Rover POR CAUSA da regra 7?").
//
// Este arquivo é só o vocabulário + as frases. Quem grava é cada caminho de
// roteamento (cadastro, edição, lote, delegação, devolução).
// ---------------------------------------------------------------------------

export const MOTIVOS_ROTEAMENTO = [
  'PADRAO_FORNECEDOR',
  'HISTORICO',
  'FILIAL',
  'POR_UF',
  'REGRA',
  'MANUAL',
  'OVERRIDE_LOTE',
  'DELEGACAO',
  'DEVOLVIDA',
  'ROTA_ESTOQUE',
] as const;

export type MotivoRoteamento = (typeof MOTIVOS_ROTEAMENTO)[number];

/** Converte a `origem_sugestao` do preview no motivo canônico. */
export function motivoDaSugestao(
  origem: 'fornecedor' | 'filial' | 'uf' | 'regra' | null
): MotivoRoteamento | null {
  if (origem === 'fornecedor') return 'PADRAO_FORNECEDOR';
  if (origem === 'filial') return 'FILIAL';
  if (origem === 'uf') return 'POR_UF';
  if (origem === 'regra') return 'REGRA';
  return null;
}

/** Frase pronta pro selo — em português de gente, sem jargão do banco. */
export function frasePorque(motivo: string | null, ref: string | null): string | null {
  switch (motivo) {
    case 'PADRAO_FORNECEDOR':
      return 'é o aprovador padrão deste fornecedor';
    case 'HISTORICO':
      return 'o histórico deste fornecedor aponta essa pessoa';
    case 'FILIAL':
      return `outra unidade do mesmo grupo${ref ? ` (CNPJ ${ref})` : ''} já vai pra ela`;
    case 'POR_UF':
      return `é o gestor de manutenção da UF${ref ? ` ${ref}` : ''}`;
    case 'REGRA':
      return `uma regra do motor mandou${ref ? `: “${ref}”` : ''}`;
    case 'MANUAL':
      return 'você escolheu na mão';
    case 'OVERRIDE_LOTE':
      return 'você redirecionou no envio em lote';
    case 'DELEGACAO':
      return 'o titular está em delegação e o suplente assumiu';
    case 'DEVOLVIDA':
      return `${ref ?? 'o aprovador anterior'} devolveu dizendo que não era dele`;
    case 'ROTA_ESTOQUE':
      return 'este fornecedor vai pra fila compartilhada do Estoque';
    default:
      return null;
  }
}
