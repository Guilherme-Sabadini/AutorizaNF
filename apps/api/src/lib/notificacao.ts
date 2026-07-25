// Módulo de notificação ao gestor — ÚNICO lugar do código que sabe COMO o
// gestor é avisado (seção 7.4 da especificação).
// Fase 1 (atual): semi-manual via wa.me — montamos a mensagem e a URL, o admin
// aperta enviar no WhatsApp dele.
// Fase 2 (futura): trocar por Meta WhatsApp Cloud API mexendo SÓ neste arquivo.

export interface DadosNotificacao {
  gestorNome: string;
  /** Telefone E.164 sem '+' (ex.: 5549999999999) */
  gestorWhatsapp: string;
  emitenteNome: string;
  /** Valor em centavos (null se desconhecido) */
  valorCentavos: number | null;
  numero: string | null;
  dataEmissao: string | null;
  magicLink: string;
}

function valorBr(centavos: number | null): string {
  if (centavos === null) return '(valor não informado)';
  return (centavos / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function dataBr(iso: string | null): string {
  if (!iso) return '(data não informada)';
  const [ano, mes, dia] = iso.slice(0, 10).split('-');
  if (!ano || !mes || !dia) return iso;
  return `${dia}/${mes}/${ano}`;
}

/** Template da mensagem (seção 7.3) — editável só aqui. */
export function montarMensagem(dados: DadosNotificacao): string {
  return [
    `Olá, ${dados.gestorNome}! Há uma nota fiscal aguardando sua autorização:`,
    `📄 ${dados.emitenteNome} — R$ ${valorBr(dados.valorCentavos)}`,
    `Nº ${dados.numero ?? '(sem número)'} · Emitida em ${dataBr(dados.dataEmissao)}`,
    'Autorize ou recuse pelo link (válido por 7 dias):',
    dados.magicLink,
  ].join('\n');
}

/** URL wa.me pronta: abre o WhatsApp do gestor com a mensagem preenchida. */
export function montarLinkWhatsApp(dados: DadosNotificacao): string {
  const telefone = dados.gestorWhatsapp.replace(/\D/g, '');
  return `https://wa.me/${telefone}?text=${encodeURIComponent(montarMensagem(dados))}`;
}

/** Mensagem de LOTE: um link só, várias notas na fila do gestor. A instrução
 *  do PIN só entra pra gestor que TEM PIN configurado (gestores.pin_hash) —
 *  mandar "digite seu PIN" pra quem não tem só confunde. */
export function montarMensagemLote(
  gestorNome: string,
  quantidade: number,
  magicLink: string,
  temPin: boolean
): string {
  const plural = quantidade > 1 ? 's' : '';
  const instrucao = temPin
    ? 'Abra o link, digite seu PIN e responda cada uma (válido por 7 dias):'
    : 'Abra o link e responda às notas pendentes (válido por 7 dias):';
  return [
    `Olá, ${gestorNome}! Você tem ${quantidade} nota${plural} fiscal aguardando sua autorização.`,
    instrucao,
    magicLink,
  ].join('\n');
}

/** URL wa.me pronta pro envio em lote. */
export function montarLinkWhatsAppLote(
  gestorWhatsapp: string,
  gestorNome: string,
  quantidade: number,
  magicLink: string,
  temPin: boolean
): string {
  const telefone = gestorWhatsapp.replace(/\D/g, '');
  const texto = montarMensagemLote(gestorNome, quantidade, magicLink, temPin);
  return `https://wa.me/${telefone}?text=${encodeURIComponent(texto)}`;
}

/** Mensagem de AVISO: em vez do link de autorização, só avisa que há notas
 *  novas e manda o link da PÁGINA PERMANENTE do aprovador (/p/<token>) — a
 *  "aba dele", onde ficam todas as pendentes. A instrução do PIN segue a
 *  mesma regra do lote (só pra quem tem PIN). */
export function montarMensagemAviso(
  gestorNome: string,
  quantidade: number,
  linkPagina: string,
  temPin: boolean
): string {
  const plural = quantidade > 1 ? 's' : '';
  const nova = quantidade > 1 ? 'novas' : 'nova';
  const instrucao = temPin
    ? 'Acesse sua página de aprovação, digite seu PIN e responda quando puder:'
    : 'Acesse sua página de aprovação e responda quando puder:';
  return [
    `Olá, ${gestorNome}! Você tem ${quantidade} nota${plural} fiscal ${nova} aguardando sua autorização.`,
    instrucao,
    linkPagina,
  ].join('\n');
}

/** URL wa.me pronta pro aviso da página do aprovador. */
export function montarLinkWhatsAppAviso(
  gestorWhatsapp: string,
  gestorNome: string,
  quantidade: number,
  linkPagina: string,
  temPin: boolean
): string {
  const telefone = gestorWhatsapp.replace(/\D/g, '');
  const texto = montarMensagemAviso(gestorNome, quantidade, linkPagina, temPin);
  return `https://wa.me/${telefone}?text=${encodeURIComponent(texto)}`;
}

/** Mensagem de COBRANÇA (Trilha B da Mesa): lembrete educado de notas paradas,
 *  com link novo pra fila. `diasEsperando` = idade da nota mais antiga. */
export function montarMensagemCobranca(
  gestorNome: string,
  quantidade: number,
  diasEsperando: number,
  magicLink: string
): string {
  const plural = quantidade > 1 ? 's' : '';
  const espera =
    diasEsperando >= 2
      ? `há ${diasEsperando} dias`
      : diasEsperando === 1
        ? 'desde ontem'
        : 'desde hoje';
  return [
    `Olá, ${gestorNome}! Lembrete: você tem ${quantidade} nota${plural} fiscal aguardando sua autorização ${espera}.`,
    'Acesse quando puder — leva menos de um minuto:',
    magicLink,
  ].join('\n');
}

/** URL wa.me pronta pra cobrança. */
export function montarLinkWhatsAppCobranca(
  gestorWhatsapp: string,
  gestorNome: string,
  quantidade: number,
  diasEsperando: number,
  magicLink: string
): string {
  const telefone = gestorWhatsapp.replace(/\D/g, '');
  const texto = montarMensagemCobranca(gestorNome, quantidade, diasEsperando, magicLink);
  return `https://wa.me/${telefone}?text=${encodeURIComponent(texto)}`;
}
