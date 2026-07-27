// Testes do motor de itens canônicos (lib/canonico.ts) — parte PURA.
//   node --experimental-strip-types scripts/testa-canonico.ts   (na pasta apps/api)
import { chaveCanonica, chaveGtin, planejarCanonicos, type ItemParaCanonico } from '../src/lib/canonico.ts';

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
    gtin: p.gtin ?? null,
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

// ---- Escada de identidade com GTIN (reforma Fase 1) ----
teste('chaveGtin com prefixo g:', chaveGtin({ gtin: '7894900011517' }), 'g:7894900011517');
teste('chaveGtin sem gtin -> null', chaveGtin({ gtin: null }), null);

// mesmo GTIN em 2 fornecedores, com NCM e nome DIFERENTES -> mesmo canônico
// (o degrau ouro junta o que a chave automática nunca juntaria)
{
  n = 0;
  const itens = [
    item({ id: 'a', emitente_cnpj: '111', codigo: 'FL500', ncm: '84212300', descricao_base: 'Filtro Lubrificante', unidade: 'UN', gtin: '7894900011517' }),
    item({ id: 'b', emitente_cnpj: '222', codigo: 'ZZ9', ncm: '84212399', descricao_base: 'FILTRO OLEO LUBR MOTOR', unidade: 'PC', gtin: '7894900011517' }),
  ];
  const plano = planejarCanonicos(itens, new Map(), new Map(), novoId);
  teste('mesmo GTIN, nomes/NCM diferentes -> 1 canônico', plano.novosCanonicos.length, 1);
  teste('os 2 itens no canônico do GTIN', plano.updates.map((u) => u.canonicoId), ['c1', 'c1']);
  teste('chave g: registrada', plano.novasChaves.some((k) => k.chave === 'g:7894900011517'), true);
}

// GTIN já conhecido no banco -> reusa direto (degrau 1 vence tudo)
{
  n = 0;
  const chaveMap = new Map([['g:7894900011517', 'canonGtin']]);
  const itens = [item({ id: 'a', emitente_cnpj: '333', codigo: 'X', ncm: '1', descricao_base: 'Outro nome', unidade: 'UN', gtin: '7894900011517' })];
  const plano = planejarCanonicos(itens, chaveMap, new Map(), novoId);
  teste('GTIN conhecido reusa canônico', plano.updates[0].canonicoId, 'canonGtin');
  teste('GTIN conhecido não cria canônico', plano.novosCanonicos.length, 0);
}

// item casado por CNPJ+código GANHA o carimbo g: pro futuro
{
  n = 0;
  const ccMap = new Map([['444|K', 'jaTinha']]);
  const itens = [item({ id: 'a', emitente_cnpj: '444', codigo: 'K', ncm: '9', descricao_base: 'Qualquer', unidade: 'UN', gtin: '40170725' })];
  const plano = planejarCanonicos(itens, new Map(), ccMap, novoId);
  teste('cc reusado e carimbado com g:', plano.novasChaves, [{ chave: 'g:40170725', id: 'jaTinha' }]);
}

// sem GTIN nada muda: comportamento antigo preservado
{
  n = 0;
  const itens = [item({ id: 'a', emitente_cnpj: '555', codigo: 'W', ncm: '2', descricao_base: 'Peca comum', unidade: 'UN' })];
  const plano = planejarCanonicos(itens, new Map(), new Map(), novoId);
  teste('sem gtin: cria canônico com só a chave automática', plano.novasChaves.map((k) => k.chave), ['2|PECA COMUM|UN']);
}

// unidade CJ agora casa com JG (conjunto = jogo) na chave automática
teste('CJ e JG caem na mesma chave',
  chaveCanonica(item({ ncm: '1', descricao_base: 'Junta motor', unidade: 'CJ' })),
  chaveCanonica(item({ ncm: '1', descricao_base: 'Junta motor', unidade: 'JG' })));

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
