// Testes da classificação de categoria do FORNECEDOR (lib/ia-categoria-fornecedor.ts).
// Sem rede: injeta um fetch falso pra provar as travas — que é onde mora o risco.
import { classificarFornecedor } from '../src/lib/ia-categoria-fornecedor.ts';

let passou = 0;
let falhou = 0;
function ok(nome: string, condicao: boolean) {
  if (condicao) passou++;
  else {
    falhou++;
    console.error('FALHOU:', nome);
  }
}

const CATEGORIAS = ['manutenção', 'combustível', 'recapagem', 'estoque', 'outros'];

/** Finge a resposta da Anthropic com o input da ferramenta. */
function fetchFalso(input: unknown, status = 200): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ content: [{ type: 'tool_use', input }] }), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
}

const original = globalThis.fetch;
const forn = { nome: 'RECAPADORA X LTDA', cnpj: '11222333000181', descricoes: ['RECAPAGEM PNEU 295/80'] };

// 1) caminho feliz
globalThis.fetch = fetchFalso({ categoria: 'recapagem', confianca: 95, motivo: 'nome e serviço' });
let r = await classificarFornecedor('k', forn, CATEGORIAS);
ok('classifica quando a IA responde direito', r?.categoria === 'recapagem' && r?.confianca === 95);

// 2) a IA devolve categoria que NÃO existe no sistema → recusa
globalThis.fetch = fetchFalso({ categoria: 'pneus novos', confianca: 99, motivo: 'inventei' });
r = await classificarFornecedor('k', forn, CATEGORIAS);
ok('categoria fora da lista é RECUSADA (a IA não cria categoria)', r === null);

// 3) maiúsculas/espaços não quebram o casamento com a lista
globalThis.fetch = fetchFalso({ categoria: '  Recapagem ', confianca: 90, motivo: 'x' });
r = await classificarFornecedor('k', forn, CATEGORIAS);
ok('normaliza maiúscula/espaço antes de comparar', r?.categoria === 'recapagem');

// 4) resposta sem os campos → null (nunca devolve lixo)
globalThis.fetch = fetchFalso({ nada: true });
r = await classificarFornecedor('k', forn, CATEGORIAS);
ok('resposta sem categoria vira null', r === null);

// 5) IA fora do ar (erro HTTP) → null, sem lançar
globalThis.fetch = (async () => new Response('erro', { status: 500 })) as unknown as typeof fetch;
r = await classificarFornecedor('k', forn, CATEGORIAS);
ok('erro da IA vira null (não lança)', r === null);

// 6) rede caiu → null, sem lançar
globalThis.fetch = (async () => {
  throw new Error('sem rede');
}) as unknown as typeof fetch;
r = await classificarFornecedor('k', forn, CATEGORIAS);
ok('falha de rede vira null (não lança)', r === null);

globalThis.fetch = original;
console.log(`\ntesta-categoria-fornecedor: ${passou} passaram, ${falhou} falharam`);
if (falhou > 0) process.exit(1);
