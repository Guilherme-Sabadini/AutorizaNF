// Testes do util de CNPJ (lib/cnpj.ts) — mesmo padrão do testa-parser.ts:
//   node --experimental-strip-types scripts/testa-cnpj.ts   (na pasta apps/api)
import { normalizarCnpj, cnpjValido, normalizarCnpjValido } from '../src/lib/cnpj.ts';

let passou = 0;
let falhou = 0;

function teste(nome: string, obtido: unknown, esperado: unknown) {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) {
    passou++;
  } else {
    falhou++;
    console.error(`FALHOU: ${nome}\n  esperado: ${JSON.stringify(esperado)}\n  obtido:   ${JSON.stringify(obtido)}`);
  }
}

// ---- normalizarCnpj (formato, sem DV) ----
teste('pontuado vira canônico', normalizarCnpj('11.222.333/0001-81'), '11222333000181');
teste('já canônico passa direto', normalizarCnpj('11222333000181'), '11222333000181');
teste('com espaços', normalizarCnpj(' 11.222.333/0001-81 '), '11222333000181');
teste('curto demais é null', normalizarCnpj('123'), null);
teste('longo demais é null', normalizarCnpj('112223330001811'), null);
teste('não-string é null', normalizarCnpj(12345678000195 as unknown), null);
teste('null é null', normalizarCnpj(null), null);
teste('letra minúscula vira maiúscula (alfanumérico)', normalizarCnpj('12abc34501de35'), '12ABC34501DE35');
teste('DV com letra é inválido (DV é sempre dígito)', normalizarCnpj('12ABC34501DEXX'), null);

// ---- cnpjValido (dígito verificador) ----
teste('CNPJ numérico válido', cnpjValido('11222333000181'), true);
teste('CNPJ numérico com DV errado', cnpjValido('11222333000180'), false);
teste('todos os dígitos iguais é inválido', cnpjValido('00000000000000'), false);
// Exemplo oficial do SERPRO pro CNPJ alfanumérico (vigente desde 07/2026)
teste('CNPJ alfanumérico válido', cnpjValido('12ABC34501DE35'), true);
teste('CNPJ alfanumérico com DV errado', cnpjValido('12ABC34501DE34'), false);

// ---- normalizarCnpjValido (atalho dos formulários) ----
teste('pontuado + DV ok', normalizarCnpjValido('11.222.333/0001-81'), '11222333000181');
teste('pontuado + DV errado é null', normalizarCnpjValido('11.222.333/0001-80'), null);
teste('formato errado é null', normalizarCnpjValido('não é cnpj'), null);
teste('alfanumérico pontuado + DV ok', normalizarCnpjValido('12.ABC.345/01DE-35'), '12ABC34501DE35');

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
