// Testes do DANFSe desenhado a partir do XML da NFS-e
// (lib/danfse-dados.ts + lib/danfse-pdf.ts). Rodar na apps/api:
//   node --experimental-strip-types scripts/testa-danfse.ts
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { montarDanfseNfse } from '../src/lib/danfse-dados.ts';
import { gerarPdfDanfse } from '../src/lib/danfse-pdf.ts';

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

// Fixture com a forma REAL do XML de produção (conferida num XML baixado do
// R2 em 06/08/2026), incluindo as armadilhas que ele tem:
//   1. a raiz é <NFSe> direto, SEM <nfseProc> em volta;
//   2. o <trib> fica DENTRO de <valores> do DPS, não solto no infDPS;
//   3. o endereço do tomador vem partido — xLgr/nro/xBairro em <end> e
//      cMun/CEP no <endNac> ANINHADO dentro dele;
//   4. o endereço do prestador traz só o código IBGE do município (sem xMun),
//      e o nome da cidade está no <xLocEmi> lá em cima.
// Dinheiro no XML fiscal é sempre decimal em REAIS ("80.00") — vira centavos.
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">
 <infNFSe Id="NFS42186123456789012345678901234567890123456789012">
  <xLocEmi>ALTO GARCAS</xLocEmi><xLocPrestacao>ALTO GARCAS</xLocPrestacao>
  <xLocIncid>ALTO GARCAS</xLocIncid>
  <nNFSe>2528</nNFSe><nDFSe>77</nDFSe><dhProc>2026-07-30T09:12:00-03:00</dhProc>
  <xTribNac>MANUTENCAO E CONSERVACAO DE VEICULOS</xTribNac>
  <emit><CNPJ>11222333000181</CNPJ><IM>98765</IM>
   <xNome>OFICINA DO JOAO LTDA</xNome><xFant>Oficina do Joao</xFant>
   <enderNac><xLgr>ROD BR 364 KM 60</xLgr><nro>SN</nro><xBairro>ZONA RURAL</xBairro>
    <cMun>5100409</cMun><UF>MT</UF><CEP>78770000</CEP></enderNac>
   <fone>6699785419</fone><email>fiscal@oficina.com.br</email></emit>
  <valores><vBC>1000.00</vBC><pAliqAplic>5.00</pAliqAplic><vISSQN>50.00</vISSQN>
   <vLiq>950.00</vLiq><vTotalRet>50.00</vTotalRet></valores>
  <xOutInf>Servico prestado no veiculo RYY1B48</xOutInf>
  <DPS versao="1.01"><infDPS Id="DPS5100409">
   <dhEmi>2026-07-29T16:40:00-03:00</dhEmi><serie>1</serie><nDPS>444</nDPS><dCompet>2026-07-01</dCompet>
   <prest><CNPJ>11222333000181</CNPJ><IM>98765</IM>
    <regTrib><opSimpNac>1</opSimpNac><regEspTrib>0</regEspTrib></regTrib></prest>
   <toma><CNPJ>07063949000180</CNPJ><xNome>BARBIERI TRANSPORTES S/A</xNome>
    <end><endNac><cMun>4204202</cMun><CEP>89809000</CEP></endNac>
     <xLgr>Av Getulio Vargas</xLgr><nro>2000</nro><xBairro>Efapi</xBairro></end></toma>
   <serv><cServ><cTribNac>140101</cTribNac><cNBS>120013110</cNBS>
     <xDescServ>MANUTENCAO PREVENTIVA - troca de oleo e filtros</xDescServ></cServ></serv>
   <valores><vServPrest><vServ>1000.00</vServ></vServPrest>
    <trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun>
     <tribFed><piscofins><CST>00</CST><vPis>5.61</vPis><vCofins>25.84</vCofins></piscofins></tribFed>
     <totTrib><vTotTrib><vTotTribFed>80.00</vTotTribFed><vTotTribEst>0.00</vTotTribEst>
      <vTotTribMun>50.00</vTotTribMun></vTotTrib></totTrib></trib></valores>
  </infDPS></DPS>
 </infNFSe></NFSe>`;

const d = montarDanfseNfse(XML);
if (!d) {
  console.error('FALHOU: montarDanfseNfse devolveu null para um XML de NFS-e válido');
  process.exit(1);
}

// --- identificação (a faixa de cima do documento) ---
teste('número da NFS-e', d.numero, '2528');
teste('chave só com dígitos', d.chave, '42186123456789012345678901234567890123456789012');
teste('competência', d.competencia, '2026-07-01');
teste('emissão da NFS-e vem do dhProc', d.emissaoNfse, '2026-07-30T09:12:00-03:00');
teste('número da DPS', d.numeroDps, '444');
teste('série da DPS', d.serieDps, '1');
teste('emissão da DPS vem do dhEmi', d.emissaoDps, '2026-07-29T16:40:00-03:00');
teste('município emissor (vira PREFEITURA MUNICIPAL DE ...)', d.municipioEmissor, 'ALTO GARCAS');

// --- prestador (o emit do infNFSe) ---
teste('prestador nome', d.prestador.nome, 'OFICINA DO JOAO LTDA');
teste('prestador CNPJ', d.prestador.documento, '11222333000181');
teste('prestador inscrição municipal', d.prestador.inscricaoMunicipal, '98765');
teste('prestador telefone', d.prestador.telefone, '6699785419');
teste('prestador endereço montado', d.prestador.endereco, 'ROD BR 364 KM 60, SN, ZONA RURAL');
// sem xMun no endereço: o nome da cidade vem do xLocEmi (nunca o código IBGE)
teste('prestador município/UF', [d.prestador.municipio, d.prestador.uf], ['ALTO GARCAS', 'MT']);
teste('prestador CEP', d.prestador.cep, '78770000');
teste('Simples Nacional traduzido do código', d.simplesNacional, 'Não optante');

// --- tomador (o toma do DPS — na prática a Barbieri) ---
teste('tomador nome', d.tomador.nome, 'BARBIERI TRANSPORTES S/A');
teste('tomador CNPJ', d.tomador.documento, '07063949000180');
teste('tomador endereço (endNac dentro de end)', d.tomador.endereco, 'Av Getulio Vargas, 2000, Efapi');
teste('tomador CEP veio do endNac aninhado', d.tomador.cep, '89809000');

// --- serviço ---
teste(
  'código de tributação nacional junta código e descrição',
  d.servico.codigoTribNacional,
  '140101 - MANUTENCAO E CONSERVACAO DE VEICULOS'
);
teste('descrição do serviço', d.servico.descricao, 'MANUTENCAO PREVENTIVA - troca de oleo e filtros');
teste('local da prestação', d.servico.localPrestacao, 'ALTO GARCAS');

// --- ISSQN (dinheiro SEMPRE em centavos) ---
teste('tributação do ISSQN traduzida', d.issqn.tributacao, 'Operação Tributável');
teste('regime especial traduzido', d.issqn.regimeEspecial, 'Nenhum');
teste('retenção do ISSQN traduzida', d.issqn.retencao, 'Não Retido');
teste('município de incidência', d.issqn.municipioIncidencia, 'ALTO GARCAS');
teste('valor do serviço em centavos', d.issqn.valorServico, 100000);
teste('base de cálculo', d.issqn.bc, 100000);
teste('alíquota formatada', d.issqn.aliquota, '5,00%');
teste('ISSQN apurado', d.issqn.apurado, 5000);

// --- tributação federal ---
teste('CST de PIS/COFINS traduzido', d.federal.descricaoContribSociais, '0 - PIS/COFINS/CSLL Não Retidos');
teste('PIS', d.federal.pis, 561);
teste('COFINS', d.federal.cofins, 2584);

// --- totais ---
teste('valor líquido (o que se paga)', d.total.valorLiquido, 95000);
teste('total das retenções federais', d.total.totalRetencoesFederais, 5000);
// O oficial imprime "-" aqui mesmo tendo PIS e COFINS acima: NÃO é a soma.
teste('PIS/COFINS de débito próprio não é a soma', d.total.pisCofinsProprio, null);
teste('totais aproximados dos tributos', d.totaisTributos, {
  federais: 8000,
  estaduais: 0,
  municipais: 5000,
});

// --- informações complementares ---
teste('informação complementar', d.informacoes.infCont, 'Servico prestado no veiculo RYY1B48');
teste('NBS', d.informacoes.nbs, '120013110');

// --- o que NÃO é NFS-e não vira DANFSe ---
teste('XML vazio devolve null', montarDanfseNfse(''), null);
teste('XML quebrado devolve null', montarDanfseNfse('<nfseProc><NFSe>'), null);
teste(
  'XML de NF-e devolve null (é DANFE, não DANFSe)',
  montarDanfseNfse('<nfeProc><NFe><infNFe Id="NFe42"><ide><mod>55</mod></ide></infNFe></NFe></nfeProc>'),
  null
);

// --- padrão MUNICIPAL (ABRASF): tags totalmente diferentes ---
const XML_ABRASF = `<?xml version="1.0" encoding="UTF-8"?>
<CompNfse xmlns="http://www.abrasf.org.br/nfse.xsd"><Nfse versao="2.03"><InfNfse>
  <Numero>1351</Numero><DataEmissao>2026-07-31</DataEmissao>
  <ValoresNfse><BaseCalculo>120.00</BaseCalculo><Aliquota>2.71</Aliquota>
   <ValorIss>3.25</ValorIss><ValorLiquidoNfse>116.75</ValorLiquidoNfse></ValoresNfse>
  <PrestadorServico><IdentificacaoPrestador><CpfCnpj><Cnpj>99888777000166</Cnpj></CpfCnpj>
    <InscricaoMunicipal>555</InscricaoMunicipal></IdentificacaoPrestador>
   <RazaoSocial>E DEOTI SERVICOS</RazaoSocial>
   <Endereco><Endereco>RUA CENTRAL</Endereco><Numero>10</Numero><Bairro>CENTRO</Bairro>
    <CodigoMunicipio>4314902</CodigoMunicipio><Uf>RS</Uf><Cep>97670000</Cep></Endereco>
   <Contato><Telefone>5532212345</Telefone><Email>e@deoti.com</Email></Contato></PrestadorServico>
  <ChaveAcessoNacional>43111111111111111111111111111111111111111111111111</ChaveAcessoNacional>
  <DeclaracaoPrestacaoServico><InfDeclaracaoPrestacaoServico><Competencia>2026-07-01</Competencia>
   <Servico><ItemListaServico>1401</ItemListaServico><Discriminacao>INSPECAO TECNICA</Discriminacao>
    <Valores><ValorServicos>120.00</ValorServicos><ValorPis>1.00</ValorPis><IssRetido>2</IssRetido></Valores></Servico>
   <Tomador><IdentificacaoTomador><CpfCnpj><Cnpj>07063949000180</Cnpj></CpfCnpj></IdentificacaoTomador>
    <RazaoSocial>BARBIERI TRANSPORTES S/A</RazaoSocial></Tomador>
  </InfDeclaracaoPrestacaoServico></DeclaracaoPrestacaoServico>
</InfNfse></Nfse></CompNfse>`;

const a = montarDanfseNfse(XML_ABRASF);
teste('ABRASF é reconhecido', a?.numero, '1351');
teste('ABRASF: CNPJ vem de CpfCnpj > Cnpj', a?.prestador.documento, '99888777000166');
teste('ABRASF: endereço monta da tag Endereco interna', a?.prestador.endereco, 'RUA CENTRAL, 10, CENTRO');
teste('ABRASF: telefone do bloco Contato', a?.prestador.telefone, '5532212345');
teste('ABRASF: valor do serviço em centavos', a?.issqn.valorServico, 12000);
teste('ABRASF: líquido', a?.total.valorLiquido, 11675);
teste('ABRASF: tomador', a?.tomador.nome, 'BARBIERI TRANSPORTES S/A');
teste('ABRASF: descrição', a?.servico.descricao, 'INSPECAO TECNICA');

// --- o PDF sai de pé ---
const bytes = await gerarPdfDanfse(d);
teste('PDF começa com %PDF', new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
teste('PDF tem tamanho plausível', bytes.length > 5000, true);

// Descrição gigante não pode derrubar o desenho (a quebra de linha é nossa).
const XML_LONGO = XML.replace(
  'MANUTENCAO PREVENTIVA - troca de oleo e filtros',
  'SERVICO '.repeat(400).trim()
);
const bytesLongo = await gerarPdfDanfse(montarDanfseNfse(XML_LONGO)!);
teste('descrição gigante ainda gera PDF', new TextDecoder().decode(bytesLongo.slice(0, 5)), '%PDF-');

// Nota mínima (sem tomador, sem valores) não pode explodir.
const XML_MINIMO = `<nfseProc><NFSe><infNFSe Id="NFS1"><nNFSe>9</nNFSe>
  <emit><CNPJ>11222333000181</CNPJ><xNome>FULANO ME</xNome></emit></infNFSe></NFSe></nfseProc>`;
const dMinimo = montarDanfseNfse(XML_MINIMO);
teste('XML mínimo ainda é reconhecido', dMinimo?.numero, '9');
teste('tomador ausente vira campos nulos', dMinimo?.tomador.nome, null);
const bytesMinimo = await gerarPdfDanfse(dMinimo!);
teste('XML mínimo ainda gera PDF', new TextDecoder().decode(bytesMinimo.slice(0, 5)), '%PDF-');

// Sem chave não dá pra montar o QR — e isso não pode quebrar o desenho.
const semChave = { ...d, chave: null };
const bytesSemQr = await gerarPdfDanfse(semChave);
teste('sem chave ainda gera PDF (só não desenha o QR)', new TextDecoder().decode(bytesSemQr.slice(0, 5)), '%PDF-');

// Deixa um exemplar na pasta temporária pra inspeção visual (não polui o repo).
const caminho = join(tmpdir(), 'danfse-exemplo.pdf');
writeFileSync(caminho, bytes);
console.log(`(PDF de exemplo em ${caminho})`);

console.log(`\ntesta-danfse: ${passou} passaram, ${falhou} falharam`);
if (falhou > 0) process.exit(1);
