// Testes do CLASSIFICADOR de documentos (Fase 2 do 2.0, modo sombra) — a
// parte PURA: normalização/validação da resposta da ferramenta da IA.
// A chamada HTTP em si segue o padrão da casa (nunca lança, null em falha) e
// é a mesma do ia-extracao, já provada em produção.
// Rodar: node --experimental-strip-types scripts/testa-classificador.ts
import { normalizarClasseSugerida, CLASSES_DOCUMENTO } from '../src/lib/ia-classificador.ts';

let passou = 0;
let falhou = 0;
function ok(cond: boolean, nome: string) {
  if (cond) {
    passou++;
    console.log(`ok - ${nome}`);
  } else {
    falhou++;
    console.error(`FALHOU - ${nome}`);
  }
}

// resposta completa e válida
const s1 = normalizarClasseSugerida({
  classe: 'boleto',
  confianca: 92,
  cnpj_beneficiario: '04.849.745/0001-80',
  valor: 1234.56,
  vencimento: '2026-08-15',
  tributo: null,
  descricao: 'Boleto do Bradesco, beneficiário Araldi Truck',
});
ok(s1?.classe === 'boleto' && s1.confianca === 92, 'classe e confiança passam');
ok(s1?.campos.cnpj === '04849745000180', 'CNPJ normalizado (DV conferido)');
ok(s1?.campos.valor_centavos === 123456, 'valor em reais vira centavos INTEIROS');
ok(s1?.campos.vencimento === '2026-08-15', 'vencimento AAAA-MM-DD passa');
ok(s1?.campos.descricao === 'Boleto do Bradesco, beneficiário Araldi Truck', 'descrição passa');

// lixo vira defaults seguros
const s2 = normalizarClasseSugerida({
  classe: 'nota_de_pedido',
  confianca: 250,
  cnpj_beneficiario: '11.111.111/1111-11',
  valor: -5,
  vencimento: '15/08/2026',
  tributo: 'IPTU',
  descricao: '   ',
});
ok(s2?.classe === 'outro', 'classe desconhecida vira "outro"');
ok(s2?.confianca === 100, 'confiança acima de 100 é grampeada');
ok(s2?.campos.cnpj === null, 'CNPJ com DV inválido cai fora');
ok(s2?.campos.valor_centavos === null, 'valor negativo cai fora');
ok(s2?.campos.vencimento === null, 'data em formato BR cai fora (exige AAAA-MM-DD)');
ok(s2?.campos.tributo === null, 'tributo só vale quando classe=guia');
ok(s2?.campos.descricao === null, 'descrição vazia vira null');

// tributo válido quando classe=guia
const s3 = normalizarClasseSugerida({ classe: 'guia', confianca: 88, tributo: 'gnre' });
ok(s3?.classe === 'guia' && s3.campos.tributo === 'GNRE', 'tributo canonizado em maiúsculas na guia');

// confiança não-numérica vira 0; negativa gruda no 0
ok(normalizarClasseSugerida({ classe: 'os', confianca: 'alta' })?.confianca === 0, 'confiança não-numérica vira 0');
ok(normalizarClasseSugerida({ classe: 'os', confianca: -3 })?.confianca === 0, 'confiança negativa vira 0');

// null entra, null sai
ok(normalizarClasseSugerida(null) === null, 'resposta null da IA propaga null');

// descrição comprida é cortada em 120
const longa = 'x'.repeat(300);
ok(
  (normalizarClasseSugerida({ classe: 'fatura', confianca: 70, descricao: longa })?.campos.descricao ?? '').length === 120,
  'descrição cortada em 120 caracteres'
);

// o enum exportado cobre as 7 classes do plano
ok(CLASSES_DOCUMENTO.length === 7, 'enum tem as 7 classes do plano 2.0');

// ---- auto-descarte de comprovante (Fase 2, 1ª ação — 04/08) ----
import { talvezAutoDescartar, LIMIAR_AUTO_DESCARTE } from '../src/lib/ia-classificador.ts';

// D1 falso: registra os SQL disparados; o UPDATE de email_anexos devolve o
// `changes` que a gente configurar (simula "já mudou de estado" quando 0).
function fakeDb(changesDoAnexo: number) {
  const sqls: string[] = [];
  const db = {
    prepare(sql: string) {
      const s = sql.replace(/\s+/g, ' ').trim();
      return {
        bind(..._args: unknown[]) {
          return {
            async run() {
              sqls.push(s);
              const ehAnexo = s.startsWith('UPDATE email_anexos');
              return { meta: { changes: ehAnexo ? changesDoAnexo : 1 } };
            },
          };
        },
      };
    },
  };
  return { db: db as unknown as D1Database, sqls };
}
const comp = (conf: number) => normalizarClasseSugerida({ classe: 'comprovante', confianca: conf })!;

{
  const { db, sqls } = fakeDb(1);
  const r = await talvezAutoDescartar(db, 'h1', 'e1', comp(90), true);
  ok(r === true, 'comprovante 90% + ligado → descarta');
  ok(sqls.some((s) => s.startsWith('UPDATE email_anexos')), 'disparou o UPDATE do anexo');
  ok(sqls.some((s) => s.startsWith('UPDATE avisos')), 'arquivou o aviso pendente');
}
{
  const { db, sqls } = fakeDb(1);
  const r = await talvezAutoDescartar(db, 'h2', 'e2', comp(LIMIAR_AUTO_DESCARTE - 1), true);
  ok(r === false, 'comprovante 84% (abaixo do limiar) → NÃO descarta');
  ok(sqls.length === 0, 'nada disparado abaixo do limiar');
}
{
  const { db } = fakeDb(1);
  ok((await talvezAutoDescartar(db, 'h3', 'e3', comp(99), false)) === false, 'kill switch desligado → NÃO descarta');
}
{
  const { db } = fakeDb(1);
  const danfe = normalizarClasseSugerida({ classe: 'danfe', confianca: 99 })!;
  ok((await talvezAutoDescartar(db, 'h4', 'e4', danfe, true)) === false, 'classe danfe (não comprovante) → NÃO descarta');
}
{
  const { db, sqls } = fakeDb(0); // anexo já saiu do estado sombra
  const r = await talvezAutoDescartar(db, 'h5', 'e5', comp(95), true);
  ok(r === false, 'corrida (changes=0) → NÃO descarta e NÃO arquiva aviso');
  ok(!sqls.some((s) => s.startsWith('UPDATE avisos')), 'sem changes, não mexe no aviso');
}

// ---- FATURA AUTOMÁTICA (06/08: "quero que seja automático") ----
import { talvezCriarFatura, LIMIAR_FATURA_AUTOMATICA } from '../src/lib/ia-classificador.ts';

function fatura(over: Record<string, unknown> = {}) {
  return normalizarClasseSugerida({
    classe: 'fatura',
    confianca: 95,
    cnpj_beneficiario: '04.849.745/0001-80',
    valor: 3450,
    vencimento: '2026-08-20',
    emitente_nome: 'ENERGISA SA',
    ...over,
  })!;
}
// criador falso: registra a chamada e devolve o que mandarmos
function criadorFalso(resultado = 'criada') {
  const chamadas: unknown[] = [];
  const fn = async (_b: ArrayBuffer, _n: string, dados: unknown) => {
    chamadas.push(dados);
    return { resultado, nota_id: 'nota-nova' };
  };
  return { fn, chamadas };
}
const bytesFake = new ArrayBuffer(8);

{
  const { db } = fakeDb(1);
  const c = criadorFalso();
  const id = await talvezCriarFatura(db, 'h1', 'fatura.pdf', bytesFake, fatura(), true, c.fn);
  ok(id === 'nota-nova', 'fatura completa + ligado → cria a nota');
  ok(c.chamadas.length === 1, 'chamou o criador uma vez');
  const d = c.chamadas[0] as { valor_centavos: number; classe: string; emitente_nome: string };
  ok(d.valor_centavos === 345000, 'valor em centavos inteiros chega ao criador');
  ok(d.classe === 'fatura' && d.emitente_nome === 'ENERGISA SA', 'classe e emitente repassados');
}
{
  const { db } = fakeDb(1);
  const c = criadorFalso();
  ok(
    (await talvezCriarFatura(db, 'h2', 'f.pdf', bytesFake, fatura(), false, c.fn)) === null,
    'kill switch desligado → NÃO cria'
  );
  ok(c.chamadas.length === 0, 'nem chama o criador com o switch desligado');
}
{
  const { db } = fakeDb(1);
  const c = criadorFalso();
  const baixa = fatura({ confianca: LIMIAR_FATURA_AUTOMATICA - 1 });
  ok((await talvezCriarFatura(db, 'h3', 'f.pdf', bytesFake, baixa, true, c.fn)) === null, 'confiança abaixo do limiar → NÃO cria');
}
{
  const { db } = fakeDb(1);
  const c = criadorFalso();
  const semCnpj = fatura({ cnpj_beneficiario: null });
  ok((await talvezCriarFatura(db, 'h4', 'f.pdf', bytesFake, semCnpj, true, c.fn)) === null, 'sem CNPJ → NÃO cria');
  const semNome = fatura({ emitente_nome: null });
  ok((await talvezCriarFatura(db, 'h5', 'f.pdf', bytesFake, semNome, true, c.fn)) === null, 'sem nome do emitente → NÃO cria');
  const semValor = fatura({ valor: null });
  ok((await talvezCriarFatura(db, 'h6', 'f.pdf', bytesFake, semValor, true, c.fn)) === null, 'sem valor → NÃO cria');
}
{
  const { db } = fakeDb(1);
  const c = criadorFalso();
  const nota = normalizarClasseSugerida({ classe: 'danfe', confianca: 99, cnpj_beneficiario: '04.849.745/0001-80', valor: 100, emitente_nome: 'X' })!;
  ok((await talvezCriarFatura(db, 'h7', 'f.pdf', bytesFake, nota, true, c.fn)) === null, 'nota fiscal comum NÃO entra por este caminho (só fatura/guia)');
}
{
  const { db } = fakeDb(0); // anexo saiu do estado sombra no meio
  const c = criadorFalso();
  ok((await talvezCriarFatura(db, 'h8', 'f.pdf', bytesFake, fatura(), true, c.fn)) === null, 'corrida (changes=0) → não confirma a criação');
}
{
  const { db } = fakeDb(1);
  const c = criadorFalso('ignorada'); // trava de conteúdo barrou lá dentro
  ok((await talvezCriarFatura(db, 'h9', 'f.pdf', bytesFake, fatura(), true, c.fn)) === null, 'criador recusou (sem prova Barbieri) → não marca nada');
}

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
