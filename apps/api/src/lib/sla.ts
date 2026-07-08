// D1 — SLA por autorizador: quanto tempo cada gestor leva pra responder uma
// nota, do momento em que o link foi (re)enviado até a decisão (autorizar ou
// recusar). Cálculo PURO e sem banco — a rota só junta as linhas do D1 e chama
// aqui; assim dá pra testar a matemática isoladamente (scripts/testa-metricas).
//
// "enviada_em" é o token mais recente cujo criado_em <= respondida_em (o link
// que estava valendo quando o gestor respondeu). "respondida_em" é a hora da
// decisão (notas.respondida_em). A diferença é o tempo de resposta.

/** Uma nota já decidida, com as duas pontas do tempo de resposta. */
export interface EntradaDecidida {
  gestor_id: string;
  gestor_nome: string | null;
  gestor_tipo: string | null;
  /** ISO da decisão (notas.respondida_em) */
  respondida_em: string | null;
  /** ISO do envio ao gestor (token mais recente <= respondida_em); null se não há */
  enviada_em: string | null;
}

/** Uma nota ainda aguardando o gestor (status enviada_gestor). */
export interface EntradaPendente {
  gestor_id: string;
  gestor_nome: string | null;
  gestor_tipo: string | null;
  /** ISO do envio ao gestor (token mais recente); null se não há */
  enviada_em: string | null;
}

export interface SlaGestor {
  gestor_id: string;
  gestor_nome: string | null;
  gestor_tipo: string | null;
  /** Decisões com tempo medível no período (par envio→resposta válido) */
  total_decididas: number;
  media_horas: number | null;
  mediana_horas: number | null;
  min_horas: number | null;
  max_horas: number | null;
  /** Quantas decisões passaram de 48h pra responder */
  acima_48h: number;
  pct_acima_48h: number | null;
  /** Notas aguardando resposta AGORA (independe do período) */
  pendentes: number;
  /** Dessas, quantas já esperam há mais de 48h */
  pendentes_atrasadas: number;
  /** Espera (horas) da pendente mais antiga */
  espera_max_horas: number | null;
}

export interface RelatorioSla {
  gestores: SlaGestor[];
  geral: {
    total_decididas: number;
    media_horas: number | null;
    mediana_horas: number | null;
    pendentes: number;
    pendentes_atrasadas: number;
  };
}

const LIMITE_48H = 48;
const MS_POR_HORA = 3_600_000;

/** Horas entre dois ISO; null se algum é inválido ou se o fim vem ANTES do
 *  início (dado inconsistente — não conta como tempo de resposta). */
function horasEntre(inicioIso: string, fimIso: string): number | null {
  const ini = Date.parse(inicioIso);
  const fim = Date.parse(fimIso);
  if (Number.isNaN(ini) || Number.isNaN(fim)) return null;
  const h = (fim - ini) / MS_POR_HORA;
  return h >= 0 ? h : null;
}

function mediana(valores: number[]): number | null {
  if (valores.length === 0) return null;
  const ord = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ord.length / 2);
  return ord.length % 2 === 1 ? ord[meio] : (ord[meio - 1] + ord[meio]) / 2;
}

function media(valores: number[]): number | null {
  if (valores.length === 0) return null;
  return valores.reduce((soma, v) => soma + v, 0) / valores.length;
}

/** Arredonda pra 1 casa (horas); preserva null. */
function arred1(v: number | null): number | null {
  return v === null ? null : Math.round(v * 10) / 10;
}

export function calcularSla(
  decididas: EntradaDecidida[],
  pendentes: EntradaPendente[],
  agoraMs: number
): RelatorioSla {
  type Acc = {
    gestor_nome: string | null;
    gestor_tipo: string | null;
    duracoes: number[];
    pendentes: number;
    pendentes_atrasadas: number;
    espera_max: number | null;
  };
  const porGestor = new Map<string, Acc>();
  const obter = (id: string, nome: string | null, tipo: string | null): Acc => {
    let a = porGestor.get(id);
    if (!a) {
      a = {
        gestor_nome: nome,
        gestor_tipo: tipo,
        duracoes: [],
        pendentes: 0,
        pendentes_atrasadas: 0,
        espera_max: null,
      };
      porGestor.set(id, a);
    }
    return a;
  };

  const todasDuracoes: number[] = [];
  for (const d of decididas) {
    const a = obter(d.gestor_id, d.gestor_nome, d.gestor_tipo);
    if (d.respondida_em && d.enviada_em) {
      const h = horasEntre(d.enviada_em, d.respondida_em);
      if (h !== null) {
        a.duracoes.push(h);
        todasDuracoes.push(h);
      }
    }
  }

  for (const p of pendentes) {
    const a = obter(p.gestor_id, p.gestor_nome, p.gestor_tipo);
    a.pendentes += 1;
    if (p.enviada_em) {
      const espera = (agoraMs - Date.parse(p.enviada_em)) / MS_POR_HORA;
      if (!Number.isNaN(espera)) {
        if (espera > LIMITE_48H) a.pendentes_atrasadas += 1;
        a.espera_max = a.espera_max === null ? espera : Math.max(a.espera_max, espera);
      }
    }
  }

  const gestores: SlaGestor[] = [...porGestor.entries()].map(([id, a]) => {
    const acima = a.duracoes.filter((h) => h > LIMITE_48H).length;
    return {
      gestor_id: id,
      gestor_nome: a.gestor_nome,
      gestor_tipo: a.gestor_tipo,
      total_decididas: a.duracoes.length,
      media_horas: arred1(media(a.duracoes)),
      mediana_horas: arred1(mediana(a.duracoes)),
      min_horas: a.duracoes.length ? arred1(Math.min(...a.duracoes)) : null,
      max_horas: a.duracoes.length ? arred1(Math.max(...a.duracoes)) : null,
      acima_48h: acima,
      pct_acima_48h: a.duracoes.length ? Math.round((acima / a.duracoes.length) * 100) : null,
      pendentes: a.pendentes,
      pendentes_atrasadas: a.pendentes_atrasadas,
      espera_max_horas: arred1(a.espera_max),
    };
  });

  // Quem está pior aparece primeiro: mais pendentes atrasadas, depois maior média.
  gestores.sort((x, y) => {
    if (y.pendentes_atrasadas !== x.pendentes_atrasadas) {
      return y.pendentes_atrasadas - x.pendentes_atrasadas;
    }
    return (y.media_horas ?? -1) - (x.media_horas ?? -1);
  });

  return {
    gestores,
    geral: {
      total_decididas: todasDuracoes.length,
      media_horas: arred1(media(todasDuracoes)),
      mediana_horas: arred1(mediana(todasDuracoes)),
      pendentes: pendentes.length,
      pendentes_atrasadas: gestores.reduce((soma, g) => soma + g.pendentes_atrasadas, 0),
    },
  };
}
