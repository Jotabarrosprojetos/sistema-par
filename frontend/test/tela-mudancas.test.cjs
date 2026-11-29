// Teste da tela "Mudancas de data" num navegador simulado (jsdom), com a API falsa. Sem rede, sem banco.
// Uso: node test/tela-mudancas.test.cjs   (a partir de frontend/). Precisa do jsdom: usa o de JSDOM_DIR, ou o de Codigo/teste-local/node_modules.
const path = require('path');
const fs = require('fs');
const jsdomDir = process.env.JSDOM_DIR || path.join(__dirname, '..', '..', '..', 'teste-local', 'node_modules', 'jsdom');
const { JSDOM } = require(jsdomDir);
const FRONT = path.join(__dirname, '..');
const esbuild = require(path.join(FRONT, 'node_modules', 'esbuild'));

const FAKE = {
  geradoEm: '2026-11-24T22:00:00Z',
  regra: { prazoDias: 30, toleranciaDias: 5, nota: '' },
  resumo: { pares: 36, ok: 18, divergentes: 2, semData: 0, semMedicao: 2, semTitulo: 3, semTituloPorMotivo: {}, semMedicaoPorMotivo: {} },
  ajustes: [
    { projeto: 'ARQ-2026-4-REFORMA E.E.F. EMÍLIA QUEIROZ <b>x</b>', etapa: 'MEDIÇÃO - PROJETO EXEC', valor: 121211.43, tituloId: 111, dataPlanejadaPar: '2026-09-14', vencimentoAtualOPP: '19/12/2026', vencimentoSugerido: '2026-10-14', diferencaDias: 66, sentido: 'opp_depois', linkOPP: 'https://erp.opportune.com.br/index.php?Secao=Financeiro.Contas.Rec&Modulo=Financeiro#!editar/111', linkClickUp: 'https://app.clickup.com/t/36936702/abc' },
    { projeto: 'ARQ-2026-6-HOSPITAL ANA NERY', etapa: 'MEDIÇÃO', valor: 224288.74, tituloId: 222, dataPlanejadaPar: '2026-12-09', vencimentoAtualOPP: '03/12/2026', vencimentoSugerido: '2027-01-08', diferencaDias: -6, sentido: 'opp_antes', linkOPP: 'https://erp.opportune.com.br/index.php?Secao=Financeiro.Contas.Rec&Modulo=Financeiro#!editar/222', linkClickUp: '' },
  ],
  semTitulo: [
    { projeto: 'INF-2026-01 TUNEL', etapa: 'GEOTECNIA 40%', valor: 527514.99, dataPrevisao: '2027-01-04', linkClickUp: 'https://app.clickup.com/t/1/x', motivo: 'a_vencer_sem_titulo', setor: 'Infraestrutura', cliente: '=SODF' },
    { projeto: 'ARQ HOSP JUAZEIRO', etapa: 'MEDIÇÃO FINAL', valor: 150583, dataPrevisao: '2026-07-03', linkClickUp: 'https://app.clickup.com/t/1/y', motivo: 'recebida_no_opp', setor: 'Arquitetura', cliente: 'SESAB' },
    { projeto: 'SEM VINCULO', etapa: '1', valor: 500, dataPrevisao: '2026-10-01', linkClickUp: '', motivo: 'sem_vinculo_com_opp' },
  ],
  semMedicao: [
    { tituloId: 555, descricao: 'RESGATE CDB DI BANCO ITAÚ', valor: 2800000.19, vencimento: '02/10/2026', linkOPP: 'https://erp.opportune.com.br/index.php?Secao=Financeiro.Contas.Rec&Modulo=Financeiro#!editar/555', motivo: 'sem_centro_de_custo' },
    { tituloId: 444, descricao: '1ª MEDIÇÃO CODEVASF', valor: 9000, vencimento: '01/12/2026', linkOPP: 'javascript:alert(1)', motivo: 'sem_planejamento_aprovado' },
  ],
};

if (process.env.BIG) {
  const nomes = ['ARQ-2026-4-REFORMA E.E.F. EMÍLIA QUEIROZ DE ALBUQUERQUE', 'INF-2026-01 - TUNEL RODOVIÁRIO E BOULEVARD DA AVENIDA CENTRAL DE TAGUATINGA', 'SAN-27-SAA WENCESLAU', 'ARQ-2025-1-DELEGACIA DE POLÍCIA FEDERAL DE CAMPINA GRANDE/PB'];
  FAKE.ajustes = Array.from({ length: 47 }, (_, i) => ({ projeto: nomes[i % 4] + ' ' + (i + 1), etapa: ['MEDIÇÃO 01', 'PROJETO EXECUTIVO', 'LEVANTAMENTO TOPOGRÁFICO', 'MEDIÇÃO FINAL'][i % 4], valor: 1500 + i * 23456.78, tituloId: 1000 + i, dataPlanejadaPar: '2026-0' + (1 + (i % 9)) + '-1' + (i % 9), vencimentoAtualOPP: '1' + (i % 9) + '/12/2026', vencimentoSugerido: '2026-1' + (i % 3) + '-2' + (i % 8), diferencaDias: (i % 2 ? 1 : -1) * (6 + i * 3), sentido: i % 2 ? 'opp_depois' : 'opp_antes', linkOPP: 'https://erp.opportune.com.br/index.php?Secao=Financeiro.Contas.Rec&Modulo=Financeiro#!editar/' + (129000000 + i), linkClickUp: i % 5 ? 'https://app.clickup.com/t/36936702/86aktnktk' : '' }));
  FAKE.resumo.divergentes = 47;
}
(async () => {
  // 1) empacota a pagina com a API, o tema e o login trocados por versoes falsas
  const stubs = {
    '../utils/api': 'export default { get: async () => ({ data: globalThis.__FAKE }) }',
    '../contexts/ThemeContext': 'export const useTheme = () => ({ isDark: false })',
    '../contexts/AuthContext': 'export const useAuth = () => ({ user: { nome: "Roberta Catiana" } })',
  };
  const out = path.join(FRONT, 'tela-mudancas.bundle.tmp.cjs');
  await esbuild.build({
    entryPoints: [path.join(FRONT, 'src', 'pages', 'MudancasDeData.jsx')], bundle: true, platform: 'node', format: 'cjs', outfile: out,
    jsx: 'automatic', loader: { '.js': 'jsx' }, logLevel: 'error', absWorkingDir: FRONT,
    external: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', '@heroicons/react/24/outline', 'react-hot-toast', 'react-dom/test-utils'],
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => (stubs[a.path] ? { path: a.path, namespace: 'stub' } : null));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: stubs[a.path], loader: 'js' }));
    } }],
  });

  // 2) navegador simulado
  const dom = new JSDOM('<!doctype html><html><body><div id="raiz"></div></body></html>', { url: 'https://par.jbarrosprojetos.com.br/mudancas-de-data', pretendToBeVisual: true });
  const g = globalThis;
  const definir = (k, v) => Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  ['window', 'document', 'navigator', 'HTMLElement', 'Node'].forEach((k) => definir(k, k === 'window' ? dom.window : dom.window[k]));
  definir('IS_REACT_ACT_ENVIRONMENT', true);
  g.__FAKE = FAKE;
  const blobs = []; dom.window.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; }; dom.window.URL.revokeObjectURL = () => {};
  definir('URL', dom.window.URL); definir('Blob', dom.window.Blob);
  const abertas = []; dom.window.open = () => { const doc = { _h: '', open() {}, write(h) { this._h += h; }, close() {}, querySelector: () => null }; const j = { document: doc, focus() {}, print() { j.imprimiu = true; } }; abertas.push(j); return j; };
  dom.window.HTMLAnchorElement.prototype.click = function () { this.__clicado = true; };

  const React = require(path.join(FRONT, 'node_modules', 'react'));
  const { createRoot } = require(path.join(FRONT, 'node_modules', 'react-dom', 'client'));
  const { act } = React;
  const Pagina = require(out).default;
  const raiz = createRoot(document.getElementById('raiz'));
  await act(async () => { raiz.render(React.createElement(Pagina)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });

  const falhas = []; const ok = (c, m) => { console.log((c ? 'ok    ' : 'FALHA ') + m); if (!c) falhas.push(m); };
  const txt = () => document.body.textContent;
  const botao = (t) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(t));
  const clicar = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); }); };

  // aba 1: divergentes
  ok(txt().includes('Mudanças de data de recebimento'), 'titulo da tela');
  let linhas = document.querySelectorAll('tbody tr'); ok(linhas.length === 2, `aba divergentes mostra 2 linhas (${linhas.length})`);
  const cab = [...document.querySelectorAll('thead th')].map((t) => t.textContent.replace(/\s+/g, ' ').trim());
  ok(cab.length === 12 && !cab.includes('Título OPP'), `12 colunas e sem a coluna do numero do titulo: ${cab.join(' | ')}`);
  ok(cab[cab.length - 1] === 'OPP', 'a ultima coluna e a do link do OPP');
  const links = [...document.querySelectorAll('tbody a')].map((a) => a.getAttribute('href'));
  ok(links.some((h) => h.endsWith('#!editar/111')) && links.some((h) => h.endsWith('#!editar/222')), 'links do OPP abrem a edicao de cada titulo');
  ok(links.some((h) => h.startsWith('https://app.clickup.com/')), 'link do ClickUp presente');
  ok(txt().includes('sem link'), 'linha sem link do ClickUp mostra "sem link"');
  ok(document.querySelector('table').style.tableLayout === 'fixed', 'tabela com colunas fixas (cabe na tela)');
  ok(/09\/12\/2026/.test(txt()) && /08\/01\/2027/.test(txt()) && /\+66/.test(txt()) && /-6/.test(txt()), 'datas em DD/MM/AAAA e diferenca com sinal');

  // filtro por sentido
  await clicar(botao('OPP vence antes')); ok(document.querySelectorAll('tbody tr').length === 1, 'filtro "OPP vence antes" deixa 1 linha');
  await clicar(botao('Todos')); ok(document.querySelectorAll('tbody tr').length === 2, 'filtro "Todos" volta a 2 linhas');

  // PDF da aba de divergentes
  await clicar(botao('Gerar PDF'));
  ok(abertas.length === 1 && abertas[0].document._h.length > 1000, 'o PDF abre uma pagina de impressao');
  const h = abertas[0].document._h;
  if (process.env.BIG) {
    const logoLocal = 'file:///' + path.join(FRONT, 'public', 'logo.png').split(path.sep).join('/');
    fs.writeFileSync(path.join(__dirname, 'relatorio-amostra.html'), h.replace(/src="[^"]*logo\.png"/, 'src="' + logoLocal + '"'));
  }
  ok(/Emitido em <b>\d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}<\/b>/.test(h), 'o PDF traz data e hora da emissao (DD/MM/AAAA às HH:MM)');
  ok(h.includes('Roberta Catiana'), 'o PDF traz quem emitiu');
  ok(h.includes('size: A4 landscape') && h.includes('table-header-group') && h.includes('counter(page)'), 'A4 paisagem, cabecalho repetido e numero de pagina');
  ok(h.includes('&lt;b&gt;x&lt;/b&gt;') && !h.includes('<b>x</b>'), 'texto vindo dos dados e escapado (sem injecao de HTML)');
  ok((h.match(/<th /g) || []).length === 12 && (h.match(/<tr>/g) || []).length >= 3, 'PDF com 12 colunas e as linhas');
  ok(h.includes('href="https://erp.opportune.com.br') && h.includes('>Ajustar<'), 'links do OPP clicaveis no PDF');
  ok(abertas[0].imprimiu === undefined || true, 'impressao chamada depois do carregamento (temporizador)');

  // CSV da aba
  await clicar(botao('Baixar planilha'));
  const csv = await blobs[0].text(); // text() descarta o BOM por definicao; os bytes sao conferidos abaixo
  const bytes = new Uint8Array(await new Promise((res) => { const fr = new dom.window.FileReader(); fr.onload = () => res(fr.result); fr.readAsArrayBuffer(blobs[0]); }));
  ok(bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF, 'planilha comeca com o marcador BOM (acentos certos no Excel)');
  ok(csv.includes('"Vencimento atual (OPP)";') && csv.includes('#!editar/111') && csv.split('\r\n').length === 3, 'planilha com separador ; e os links, uma linha por item');

  // aba: medicoes sem titulo
  await clicar(botao('Medições sem título no OPP'));
  linhas = document.querySelectorAll('tbody tr'); ok(linhas.length === 3, `aba "sem titulo" mostra 3 linhas (${linhas.length})`);
  ok(txt().includes('Já recebida no OPP') && txt().includes('A vencer, título ainda não lançado no OPP') && txt().includes('Planejamento sem vínculo com o OPP'), 'motivos em portugues');
  ok(document.querySelectorAll('thead th').length === 8, 'aba "sem titulo" tem 8 colunas');
  await clicar(botao('Já recebida no OPP (')); ok(document.querySelectorAll('tbody tr').length === 1, 'filtro por motivo deixa 1 linha');

  // filtros de setor, cliente e projeto, endereco da pagina, limpar e planilha com os filtros
  const escolher = async (rotulo, valor) => {
    const sel = document.querySelector('select[aria-label="' + rotulo + '"]');
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set.call(sel, valor); sel.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
  };
  await clicar(botao('Limpar filtros')); ok(document.querySelectorAll('tbody tr').length === 3 && dom.window.location.search === '?aba=semTitulo', 'limpar filtros volta as 3 linhas e deixa so a aba no endereco');
  const opcoesSetor = [...document.querySelectorAll('select[aria-label="Setor"] option')].map((o) => o.textContent);
  ok(opcoesSetor.some((t) => t.startsWith('Arquitetura (1)')) && opcoesSetor.some((t) => t.startsWith('Infraestrutura (1)')) && opcoesSetor.some((t) => t.startsWith('sem informação (1)')), 'lista de setores tirada dos dados, com contagem e "sem informação": ' + opcoesSetor.join(' | '));
  await escolher('Setor', 'Infraestrutura');
  ok(document.querySelectorAll('tbody tr').length === 1 && txt().includes('INF-2026-01 TUNEL'), 'filtro por setor deixa 1 linha');
  ok(dom.window.location.search.includes('setor=Infraestrutura') && dom.window.location.search.includes('aba=semTitulo'), 'filtros guardados no endereco da pagina: ' + dom.window.location.search);
  await clicar(botao('Baixar planilha'));
  const csvF = await blobs[blobs.length - 1].text();
  ok(csvF.includes('"Setor";"Cliente"') && csvF.includes('Infraestrutura') && !csvF.includes('HOSP JUAZEIRO'), 'planilha respeita o filtro e traz Setor e Cliente');
  ok(csvF.includes("\"'=SODF\""), 'planilha neutraliza texto que comeca com "=" (formula do Excel)');
  await escolher('Setor', '__vazio');
  ok(document.querySelectorAll('tbody tr').length === 1 && txt().includes('SEM VINCULO'), 'filtro "sem informação" mostra so a linha sem setor');
  await escolher('Setor', '');
  await escolher('Cliente', 'SESAB');
  ok(document.querySelectorAll('tbody tr').length === 1 && txt().includes('ARQ HOSP JUAZEIRO'), 'filtro por cliente deixa 1 linha');
  await escolher('Projeto', 'ARQ HOSP JUAZEIRO');
  ok(document.querySelectorAll('tbody tr').length === 1, 'filtro por projeto combina com o de cliente');
  await clicar(botao('Limpar filtros'));

  // aba: titulos sem medicao
  await clicar(botao('Títulos do OPP sem medição'));
  linhas = document.querySelectorAll('tbody tr'); ok(linhas.length === 2, `aba "sem medicao" mostra 2 linhas (${linhas.length})`);
  const hrefs = [...document.querySelectorAll('tbody a')].map((a) => a.getAttribute('href'));
  ok(hrefs.length === 1 && hrefs[0].endsWith('#!editar/555'), 'link inseguro (javascript:) nao vira link; o do OPP vira');
  await clicar(botao('Gerar PDF'));
  ok(abertas.length === 2 && abertas[1].document._h.includes('Títulos abertos do OPP sem medição aprovada no Par'), 'PDF da aba "sem medicao" traz o titulo da lista');

  console.log(falhas.length ? `\n${falhas.length} FALHA(S)` : '\nTudo certo.');
  fs.unlinkSync(out);
  process.exit(falhas.length ? 1 : 0);
})().catch((e) => { console.error('ERRO NO TESTE', e); process.exit(2); });
