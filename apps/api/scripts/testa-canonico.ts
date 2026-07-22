// Testes do motor de itens canônicos (lib/canonico.ts) — parte PURA.
//   node --experimental-strip-types scripts/testa-canonico.ts   (na pasta apps/api)
import { chaveCanonica, planejarCanonicos, type ItemParaCanonico } from '../src/lib/canonico.ts';

let passou = 0;
let falhou = 0;
function teste(nome: string, obtido: unknown, esperado: unknown) {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) passou++;
  else {
    falhou++;
    console.error(`FALHOU: ${nome}\n  esperado: ${JSON.stringify(esperado)}\n  obtido:   ${JSON.stringify(obtido)}`);
  }
}

function item(p: Partial<ItemParaCanonico>): ItemParaCanonico {
  return {
    id: p.id ?? 'i1',
    emitente_cnpj: p.emitente_cnpj ?? null,
    codigo: p.codigo ?? null,
    ncm: p.ncm ?? null,
    descricao_base: p.descricao_base ?? null,
    descricao: p.descricao ?? '',
    unidade: p.unidade ?? null,
  };
}

// ---- chaveCanonica ----
teste('chave junta ncm|nome|unidade',
  chaveCanonica(item({ ncm: '40111000', descricao_base: 'Pneu 295', unidade: 'UN' })),
  '40111000|PNEU 295|UN');
teste('unidade normaliza (LT -> L)',
  chaveCanonica(item({ ncm: '27101932', descricao_base: 'Oleo 15W40', unidade: 'LT' })),
  '27101932|OLEO 15W40|L');
teste('mesmo nome com unidade diferente = chaves diferentes',
  chaveCanonica(item({ ncm: '1', descricao_base: 'X', unidade: 'CX' })) !==
    chaveCanonica(item({ ncm: '1', descricao_base: 'X', unidade: 'UN' })),
  true);
teste('numero preservado (CHUMBO 150 != 250)',
  chaveCanonica(item({ ncm: '1', descricao_base: 'CHUMBO 150', unidade: 'UN' })) !==
    chaveCanonica(item({ ncm: '1', descricao_base: 'CHUMBO 250', unidade: 'UN' })),
  true);
teste('acento/caixa ignorados', chaveCanonica(item({ ncm: '1', descricao_base: 'Óleo', unidade: 'UN' })),
  chaveCanonica(item({ ncm: '1', descricao_base: 'OLEO', unidade: 'UN' })));
teste('sem ncm -> null', chaveCanonica(item({ ncm: null, descricao_base: 'X', unidade: 'UN' })), null);

// ---- planejarCanonicos ----
let n = 0;
const novoId = () => `c${++n}`;

// 2 fornecedores, mesmo produto (mesma chave) -> mesmo canônico
{
  n = 0;
  const itens = [
    item({ id: 'a', emitente_cnpj: '111', codigo: 'P1', ncm: '40111000', descricao_base: 'Pneu 295', unidade: 'UN' }),
    item({ id: 'b', emitente_cnpj: '222', codigo: 'X9', ncm: '40111000', descricao_base: 'Pneu 295', unidade: 'UN' }),
  ];
  const plano = planejarCanonicos(itens, new Map(), new Map(), novoId);
  teste('mesma chave, 2 forn -> 1 canônico novo', plano.novosCanonicos.length, 1);
  teste('os 2 itens no mesmo canônico', plano.updates.map((u) => u.canonicoId), ['c1', 'c1']);
}

// mesmo CNPJ+código com unidade trocada -> NÃO divide
{
  n = 0;
  const itens = [
    item({ id: 'a', emitente_cnpj: '111', codigo: 'P1', ncm: '27101932', descricao_base: 'Oleo', unidade: 'LITRO' }),
    item({ id: 'b', emitente_cnpj: '111', codigo: 'P1', ncm: '27101932', descricao_base: 'Oleo', unidade: 'UN' }),
  ];
  const plano = planejarCanonicos(itens, new Map(), new Map(), novoId);
  teste('mesmo CNPJ+código não divide por unidade', new Set(plano.updates.map((u) => u.canonicoId)).size, 1);
}

// chave já conhecida -> reusa, sem criar
{
  n = 0;
  const itens = [item({ id: 'a', emitente_cnpj: '333', codigo: 'Z', ncm: '1', descricao_base: 'Filtro', unidade: 'UN' })];
  const chaveMap = new Map([['1|FILTRO|UN', 'existente']]);
  const plano = planejarCanonicos(itens, chaveMap, new Map(), novoId);
  teste('chave conhecida reusa canônico existente', plano.updates[0].canonicoId, 'existente');
  teste('chave conhecida não cria canônico novo', plano.novosCanonicos.length, 0);
}

// CNPJ+código já atribuído (map) -> reusa mesmo com chave diferente
{
  n = 0;
  const itens = [item({ id: 'a', emitente_cnpj: '444', codigo: 'K', ncm: '9', descricao_base: 'Qualquer', unidade: 'UN' })];
  const ccMap = new Map([['444|K', 'jaTinha']]);
  const plano = planejarCanonicos(itens, new Map(), ccMap, novoId);
  teste('CNPJ+código já atribuído reusa', plano.updates[0].canonicoId, 'jaTinha');
}

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
