// CEP → UF pelas faixas oficiais dos Correios (Etapa C+, pedido do usuário):
// verificação DETERMINÍSTICA e grátis — quando a IA não afirma a UF do
// prestador mas o documento tem CEP, a faixa entrega a UF com certeza.
// Autocontido — não depende de nada do projeto.

// Faixas pelos 5 primeiros dígitos do CEP (início inclusivo, fim inclusivo).
// Fonte: tabela pública de abrangência dos Correios.
const FAIXAS: Array<[inicio: number, fim: number, uf: string]> = [
  [1000, 19999, 'SP'],
  [20000, 28999, 'RJ'],
  [29000, 29999, 'ES'],
  [30000, 39999, 'MG'],
  [40000, 48999, 'BA'],
  [49000, 49999, 'SE'],
  [50000, 56999, 'PE'],
  [57000, 57999, 'AL'],
  [58000, 58999, 'PB'],
  [59000, 59999, 'RN'],
  [60000, 63999, 'CE'],
  [64000, 64999, 'PI'],
  [65000, 65999, 'MA'],
  [66000, 68899, 'PA'],
  [68900, 68999, 'AP'],
  [69000, 69299, 'AM'],
  [69300, 69399, 'RR'],
  [69400, 69899, 'AM'],
  [69900, 69999, 'AC'],
  [70000, 72799, 'DF'],
  [72800, 72999, 'GO'],
  [73000, 73699, 'DF'],
  [73700, 76799, 'GO'],
  [76800, 76999, 'RO'],
  [77000, 77999, 'TO'],
  [78000, 78899, 'MT'],
  [79000, 79999, 'MS'],
  [80000, 87999, 'PR'],
  [88000, 89999, 'SC'],
  [90000, 99999, 'RS'],
];

/**
 * UF pela faixa do CEP. Aceita "89803-604", "89803604" etc.
 * Devolve null se não parecer um CEP válido.
 */
export function ufPorCep(cep: string | null | undefined): string | null {
  if (typeof cep !== 'string') return null;
  const digitos = cep.replace(/\D/g, '');
  if (digitos.length !== 8) return null;
  const prefixo = Number(digitos.slice(0, 5));
  if (!Number.isFinite(prefixo)) return null;
  for (const [inicio, fim, uf] of FAIXAS) {
    if (prefixo >= inicio && prefixo <= fim) return uf;
  }
  return null;
}
