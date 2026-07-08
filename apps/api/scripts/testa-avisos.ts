// Testes da similaridade de nomes da Central de Avisos (lib/avisos.ts):
//   node --experimental-strip-types scripts/testa-avisos.ts   (na pasta apps/api)
import { nomeCanonico, nomesParecidos } from '../src/lib/avisos.ts';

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

// ---- nomeCanonico: tira sufixo societário, acento e pontuação ----
teste('tira LTDA', nomeCanonico('Thermo Dalla Serviços LTDA'), 'THERMO DALLA SERVICOS');
teste('tira S/A', nomeCanonico('Posto Molas S/A'), 'POSTO MOLAS');
teste('tira ME', nomeCanonico('Oficina do João ME'), 'OFICINA DO JOAO');

// ---- nomesParecidos: PEGA (parecidos de verdade) ----
teste('igual ignorando sufixo', nomesParecidos('Thermo Dalla LTDA', 'Thermo Dalla'), true);
teste('typo de uma letra', nomesParecidos('THERMO DALLA TESTE', 'THERMO DALA TESTE'), true);
teste('espaço a mais/menos', nomesParecidos('THERMODALLA TESTE', 'THERMO DALLA TESTE'), true);
teste('caixa/acento diferentes', nomesParecidos('metaóra tecnologia', 'METAORA TECNOLOGIA LTDA'), true);

// ---- nomesParecidos: NÃO pega (empresas diferentes) ----
teste('só palavra genérica em comum', nomesParecidos('AUTO PECAS SILVA', 'AUTO PECAS SOUZA'), false);
teste('nomes distintos', nomesParecidos('THERMO DALLA', 'POSTO MOLAS'), false);
teste('sufixos diferentes bem distintos', nomesParecidos('THERMO DALLA COMERCIO', 'THERMO DALLA TESTE'), false);
teste('curto demais', nomesParecidos('ABC', 'ABD'), false);
teste('null', nomesParecidos(null, 'THERMO DALLA'), false);

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
