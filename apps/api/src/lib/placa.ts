// Extração e normalização de placas de veículo brasileiras (Etapa A3).
// Autocontido — não depende de nada do projeto.
//
// Formatos aceitos: antigo AAA-9999 / AAA9999 e Mercosul AAA9A99, sempre
// case-insensitive. Formato CANÔNICO de armazenamento: maiúsculas, sem hífen,
// 7 caracteres. A extração é MELHOR ESFORÇO (o admin pode editar depois) —
// e sugestão vinda de IA só entra se bater com o formato canônico.

/** Placa já no formato canônico: ABC1234 (antigo) ou ABC1D23 (Mercosul). */
const REGEX_CANONICO = /^[A-Z]{3}(?:\d{4}|\d[A-Z]\d{2})$/;

// Para achar placa dentro de texto corrido: antigo E Mercosul, com ou sem
// hífen ("ABC-1234", "ABC1234", "RLP-7I69", "RLP7I69" — na prática o pessoal
// escreve Mercosul com hífen também). Espaço como separador NÃO é aceito de
// propósito — "JUN 2026" numa data por extenso viraria placa. Bordas evitam
// capturar pedaço de código maior (ex.: chave de acesso, número de peça).
const REGEX_NO_TEXTO = /(?<![A-Za-z0-9])([A-Za-z]{3})-?(\d{4})(?![A-Za-z0-9])|(?<![A-Za-z0-9])([A-Za-z]{3})-?(\d)([A-Za-z])(\d{2})(?![A-Za-z0-9])/g;

/**
 * Normaliza uma placa vinda de qualquer fonte (IA, digitação, regex) pro
 * formato canônico. Devolve null se não for uma placa válida.
 */
export function normalizarPlaca(bruto: string | null | undefined): string | null {
  if (typeof bruto !== 'string') return null;
  const limpa = bruto.toUpperCase().replace(/[\s-]/g, '');
  return REGEX_CANONICO.test(limpa) ? limpa : null;
}

/**
 * Procura a primeira placa num texto livre (descrição de itens, infCpl,
 * texto extraído de PDF). Devolve a placa canônica ou null.
 */
export function extrairPlacaDeTexto(texto: string | null | undefined): string | null {
  if (!texto) return null;
  for (const m of texto.matchAll(REGEX_NO_TEXTO)) {
    const candidata = m[1] !== undefined ? `${m[1]}${m[2]}` : `${m[3]}${m[4]}${m[5]}${m[6]}`;
    const canonica = normalizarPlaca(candidata);
    if (canonica) return canonica;
  }
  return null;
}

/** Mesma busca, sobre vários textos (na ordem) — devolve a primeira que achar. */
export function extrairPlacaDeTextos(textos: Array<string | null | undefined>): string | null {
  for (const texto of textos) {
    const placa = extrairPlacaDeTexto(texto);
    if (placa) return placa;
  }
  return null;
}

/** TODAS as placas de um texto (canônicas, na ordem, sem repetir). */
export function extrairPlacasDeTexto(texto: string | null | undefined): string[] {
  if (!texto) return [];
  const vistas = new Set<string>();
  const achadas: string[] = [];
  for (const m of texto.matchAll(REGEX_NO_TEXTO)) {
    const candidata = m[1] !== undefined ? `${m[1]}${m[2]}` : `${m[3]}${m[4]}${m[5]}${m[6]}`;
    const canonica = normalizarPlaca(candidata);
    if (canonica && !vistas.has(canonica)) {
      vistas.add(canonica);
      achadas.push(canonica);
    }
  }
  return achadas;
}

/** Todas as placas achadas em vários textos (na ordem, sem repetir). */
export function extrairPlacasDeTextos(textos: Array<string | null | undefined>): string[] {
  const vistas = new Set<string>();
  const todas: string[] = [];
  for (const texto of textos) {
    for (const p of extrairPlacasDeTexto(texto)) {
      if (!vistas.has(p)) {
        vistas.add(p);
        todas.push(p);
      }
    }
  }
  return todas;
}

/**
 * Escolhe a placa de um texto PREFERINDO a que está na frota cadastrada. A frota
 * é a fonte da verdade: se alguma candidata do texto está na frota, ela vence
 * (mesmo que não seja a primeira) — resolve o "pesquei a sequência errada".
 * Sem nenhuma da frota (ou frota vazia), cai na primeira candidata (comportamento
 * de antes). Devolve null quando o texto não tem placa nenhuma.
 */
export function escolherPlacaComFrota(
  textos: Array<string | null | undefined>,
  frota: Set<string>,
): string | null {
  const candidatos = extrairPlacasDeTextos(textos);
  if (candidatos.length === 0) return null;
  if (frota.size > 0) {
    const daFrota = candidatos.find((c) => frota.has(c));
    if (daFrota) return daFrota;
  }
  return candidatos[0];
}

/**
 * Normaliza uma LISTA de placas (Fase 3C — uma nota pode cobrir vários
 * veículos): cada uma pro formato canônico, descartando inválidas e
 * duplicadas, preservando a ordem. Devolve [] se nada válido.
 */
export function normalizarPlacas(brutos: Array<string | null | undefined>): string[] {
  const vistas = new Set<string>();
  const placas: string[] = [];
  for (const bruto of brutos) {
    const p = normalizarPlaca(bruto);
    if (p && !vistas.has(p)) {
      vistas.add(p);
      placas.push(p);
    }
  }
  return placas;
}

/**
 * A fórmula CANÔNICA do "⚠ sem placa" (D2 do plano Mesa, 25/07/2026): a
 * fórmula existia em 5 cópias espalhadas e uma tinha divergido (o caminho do
 * estoque limpava as placas e gravava placa_ausente=0 fixo). Regra única:
 * avisa quando NÃO há placa E a nota é de gestor de MANUTENÇÃO E o fornecedor
 * NÃO foi marcado "placa não obrigatória". Nunca bloqueia nada — é só o aviso.
 */
export function calcularPlacaAusente(params: {
  temPlaca: boolean;
  gestorEhManutencao: boolean;
  placaDispensada: boolean;
}): 0 | 1 {
  return !params.temPlaca && params.gestorEhManutencao && !params.placaDispensada ? 1 : 0;
}
