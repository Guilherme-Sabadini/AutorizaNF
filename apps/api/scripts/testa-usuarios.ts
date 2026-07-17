// Testes de usuários/RBAC: hash de senha (lib/senha) + matriz de permissões
// (lib/usuarios). Rodar: node --experimental-strip-types scripts/testa-usuarios.ts
import {
  normalizarLogin,
  ehPapelValido,
  ehSomenteLeitura,
  podeEscreverOperacional,
  podeEscreverConfig,
  podeGerenciarUsuarios,
  ehEstoque,
} from '../src/lib/usuarios.ts';
import {
  gerarHashSenha,
  verificarSenha,
  queimarTempoSenha,
  compararEmTempoConstante,
} from '../src/lib/senha.ts';

let passou = 0;
let falhou = 0;

function teste(nome: string, obtido: unknown, esperado: unknown) {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) {
    passou++;
  } else {
    falhou++;
    console.error(
      `FALHOU: ${nome}\n  esperado: ${JSON.stringify(esperado)}\n  obtido:   ${JSON.stringify(obtido)}`
    );
  }
}

// ---- normalizarLogin ----
teste('login com maiúsculas/espaços', normalizarLogin('  Joao.Silva '), 'joao.silva');
teste('login válido com hífen', normalizarLogin('op-1'), 'op-1');
teste('login curto demais é null', normalizarLogin('ab'), null);
teste('login com espaço no meio é null', normalizarLogin('joao silva'), null);
teste('login com acento é null', normalizarLogin('joão'), null);
teste('login não-string é null', normalizarLogin(123 as unknown), null);

// ---- ehPapelValido ----
teste('papel operador é válido', ehPapelValido('operador'), true);
teste('papel principal é válido', ehPapelValido('admin_principal'), true);
teste('papel inventado é inválido', ehPapelValido('root'), false);
teste('papel vazio é inválido', ehPapelValido(''), false);

// ---- Matriz de permissões (o coração do RBAC) ----
teste('visualizador: só leitura', ehSomenteLeitura('visualizador'), true);
teste('operador: não é só leitura', ehSomenteLeitura('operador'), false);
teste('visualizador NÃO escreve operacional', podeEscreverOperacional('visualizador'), false);
teste('operador escreve operacional', podeEscreverOperacional('operador'), true);
teste('administrador escreve operacional', podeEscreverOperacional('administrador'), true);
teste('operador NÃO escreve config', podeEscreverConfig('operador'), false);
teste('administrador escreve config', podeEscreverConfig('administrador'), true);
teste('principal escreve config', podeEscreverConfig('admin_principal'), true);
teste('visualizador NÃO gerencia usuários', podeGerenciarUsuarios('visualizador'), false);
teste('operador NÃO gerencia usuários', podeGerenciarUsuarios('operador'), false);
teste('administrador NÃO gerencia usuários', podeGerenciarUsuarios('administrador'), false);
teste('principal gerencia usuários', podeGerenciarUsuarios('admin_principal'), true);

// ---- Papel 'estoque' (acesso lateral, restrito à área de estoque) ----
teste('estoque é papel válido', ehPapelValido('estoque'), true);
teste('ehEstoque só p/ estoque', ehEstoque('estoque'), true);
teste('ehEstoque falso p/ operador', ehEstoque('operador'), false);
teste('estoque NÃO é só leitura (autoriza notas)', ehSomenteLeitura('estoque'), false);
teste('estoque NÃO escreve operacional', podeEscreverOperacional('estoque'), false);
teste('estoque NÃO escreve config', podeEscreverConfig('estoque'), false);
teste('estoque NÃO gerencia usuários', podeGerenciarUsuarios('estoque'), false);

// ---- compararEmTempoConstante ----
teste('compara iguais', compararEmTempoConstante('abc', 'abc'), true);
teste('compara diferentes', compararEmTempoConstante('abc', 'abd'), false);
teste('compara tamanhos diferentes', compararEmTempoConstante('abc', 'abcd'), false);

async function main() {
  // ---- Hash de senha (PBKDF2) ----
  const { hash, salt, iteracoes } = await gerarHashSenha('senha-super-secreta');
  teste('roundtrip: senha certa confere', await verificarSenha('senha-super-secreta', hash, salt, iteracoes), true);
  teste('senha errada não confere', await verificarSenha('senha-errada', hash, salt, iteracoes), false);
  teste('hash não contém a senha', hash.includes('senha'), false);
  teste('hash tem 64 hex (256 bits)', /^[0-9a-f]{64}$/.test(hash), true);
  teste('salt tem 32 hex (16 bytes)', /^[0-9a-f]{32}$/.test(salt), true);
  teste('iterações guardadas', iteracoes >= 100000, true);

  const outro = await gerarHashSenha('senha-super-secreta');
  teste('sal aleatório: mesmo texto, hash diferente', outro.hash === hash, false);

  teste('hash nulo não confere', await verificarSenha('x', null, null, null), false);
  teste('salt nulo não confere', await verificarSenha('x', hash, null, iteracoes), false);

  await queimarTempoSenha('qualquer-coisa');
  teste('queimarTempoSenha não lança', true, true);

  console.log(`\n${passou} passou / ${falhou} falhou`);
  if (falhou > 0) process.exit(1);
}

void main();
