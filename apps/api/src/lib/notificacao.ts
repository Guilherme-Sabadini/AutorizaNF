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
