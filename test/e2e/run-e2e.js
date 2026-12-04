/**
 * Teste ponta a ponta: carrega a extensão de verdade no Chromium e serve uma
 * página que imita o DOM do Google Meet em https://meet.google.com/… (via
 * interceptação de rede).
 *
 * Cobre: painel fixo à direita (o Meet encolhe para não ficar coberto),
 * auto-ativação das legendas, aviso LGPD postado no chat, transcrição exata
 * com foto do participante (correções, janela deslizante, sobreposição,
 * re-render, pausa), exportações, anotações, captura de tela, condução V1/V2
 * com alerta em tempo real, legendas nativas ocultas, relatório (avaliação
 * automática e IA com a API da Anthropic simulada), PDF, pacote .zip, popup e
 * retomada após recarregar a aba.
 *
 * A captura de tela exige a permissão opcional "<all_urls>" (ou o gesto do
 * atalho/popup). Como um teste não consegue conceder a permissão pelo diálogo
 * do Chrome, o teste carrega uma cópia da extensão em que ela já vem concedida.
 *
 * Uso: node test/e2e/run-e2e.js [--screenshots]
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-meet.html'), 'utf8');
const SHOTS = process.argv.includes('--screenshots') ? path.join(ROOT, 'docs', 'screenshots') : null;
const URL_BASE = 'https://meet.google.com/abc-defg-hij';
const { DEFAULT_LGPD_MESSAGE } = require(path.join(ROOT, 'src/shared/storage.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 10000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await fn();
    if (last) return last;
    await sleep(100);
  }
  throw new Error(`Tempo esgotado esperando: ${label} (último valor: ${JSON.stringify(last)})`);
}

/** Cópia da extensão com a permissão de captura já concedida. */
function preparedExtension() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meetscore-ext-'));
  for (const item of ['manifest.json', 'icons', 'src', 'vendor']) {
    fs.cpSync(path.join(ROOT, item), path.join(dir, item), { recursive: true });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return dir;
}

const shadow = (page, fn, arg) =>
  page.evaluate(
    ([src, a]) => {
      const host = document.querySelector('meetscore-root');
      // eslint-disable-next-line no-new-func
      return host ? new Function('root', 'arg', src)(host.shadowRoot, a) : null;
    },
    [fn, arg]
  );

const statusText = (page) => shadow(page, "return root.querySelector('.status .label').textContent;");
const toastText = (page) => shadow(page, "return root.querySelector('.toast').textContent;");
const feedRows = (page) =>
  shadow(
    page,
    `return Array.from(root.querySelectorAll('.feed .entry')).map((e) => ({
      speaker: e.querySelector('.speaker').textContent,
      text: e.querySelector('.text').textContent,
      avatar: (e.querySelector('img.avatar') || {}).src || '',
    }));`
  );

const ms = (page, selector) => page.locator(`meetscore-root ${selector}`);

async function download(page, trigger) {
  const [dl] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const file = await dl.path();
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(file) };
}

/** Nomes dos arquivos de um .zip (diretório central). */
function zipNames(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'zip válido');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    names.push(buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'));
    p += 46 + nameLen + extra + comment;
  }
  return names;
}

const MONOLOGUE =
  'Deixa eu apresentar rapidamente a nossa empresa. Somos especialistas em transformação comercial há quinze ' +
  'anos, atendemos mais de trezentos clientes no Brasil e na América Latina, e o nosso método combina ' +
  'diagnóstico, treinamento prático e acompanhamento semanal dos indicadores de vendas para garantir ' +
  'resultado mensurável já no primeiro trimestre de projeto.';

const EXPECTED = [
  ['Carlos Vendedor', 'Bom dia Maria, tudo bem? Obrigado por reservar esse tempo hoje.', false],
  ['Maria Lima', 'Tudo ótimo, Carlos. Estou curiosa para conhecer a proposta.', false],
  ['Carlos Vendedor', `${MONOLOGUE} Então, sobre os prazos de implantação, trabalhamos com seis semanas.`, true],
  ['Maria Lima', 'Desculpa interromper, isso inclui treinamento?', false],
  ['Carlos Vendedor', 'Fechamos então na sexta-feira?', false],
  ['Maria Lima', 'Fechado!', false],
];

// ------------------------------------------------- resposta simulada da IA

const V1_IDS = ['1.1', '1.2', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
const AI_SCORES = { '2': 7, '9': 8 }; // demais: 9 → NF = 9×0,7 + 7×0,2 + 8×0,1 = 8,50

function aiAnalysisJson() {
  const ev = (timestamp, quote) => ({ timestamp, quote });
  const point = (text, timestamp) => ({ text, timestamp });
  const spin = (score, comment) => ({ score, comment, examples: [ev('00:00:01', 'Bom dia Maria, tudo bem?')] });
  const bant = (status, detail) => ({ status, detail, timestamp: '00:00:02' });
  return {
    stages: V1_IDS.map((id) => ({
      stage_id: id,
      score: AI_SCORES[id] || 9,
      justification: `Justificativa da IA para a etapa ${id}.`,
      evidence: [ev('00:00:01', 'Obrigado por reservar esse tempo hoje.')],
      review_timestamp: '00:00:01',
    })),
    alerts: [
      { code: 'ALERTA 01', triggered: false, timestamp: '', evidence: '', explanation: 'Ordem respeitada.' },
      { code: 'ALERTA 02', triggered: true, timestamp: '00:00:03', evidence: 'Deixa eu apresentar rapidamente', explanation: 'Monólogo longo na abertura.' },
      { code: 'ALERTA 03', triggered: false, timestamp: '', evidence: '', explanation: 'Sem promessa de contemplação.' },
    ],
    executive_summary: 'Resumo executivo gerado pela IA (simulada no teste).',
    positives: [point('Abertura cordial e agradecimento.', '00:00:01')],
    attention: [point('Monólogo institucional longo.', '00:00:03')],
    improvements: [point('Fazer perguntas de Implicação antes de apresentar a empresa.', '')],
    spin: {
      situation: spin(8, 'Boas perguntas de contexto.'),
      problem: spin(5, 'Poucas perguntas de problema.'),
      implication: spin(3, 'Implicação pouco explorada.'),
      need: spin(4, 'Necessidade pouco explorada.'),
      overall_comment: 'Aprofundar I e N.',
    },
    bant: {
      budget: bant('parcial', 'Orçamento citado de forma vaga.'),
      authority: bant('identificado', 'Maria decide.'),
      need: bant('identificado', 'Necessidade de treinamento.'),
      timeline: bant('identificado', 'Fechamento na sexta-feira.'),
    },
    language_habits: [{ expression: 'tipo', count: 2, example: 'tipo assim', correction: 'Elimine a muleta; faça uma pausa.' }],
    keywords: { consultant: ['implantação', 'treinamento'], lead: ['proposta'] },
    action_plan: [{ action: 'Enviar a proposta formal', owner: 'Carlos Vendedor', deadline: 'sexta-feira', timestamp: '00:00:05' }],
  };
}

function sse(model, text) {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify(Object.assign({ type }, data))}\n\n`;
  const chunks = [];
  for (let i = 0; i < text.length; i += 400) chunks.push(text.slice(i, i + 400));
  return (
    ev('message_start', {
      message: { id: 'msg_e2e', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 1 } },
    }) +
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
    chunks.map((c) => ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: c } })).join('') +
    ev('content_block_stop', { index: 0 }) +
    ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 900 } }) +
    ev('message_stop', {})
  );
}

// ---------------------------------------------------------------- cenários

async function scenarioMeeting(context, extId, sw) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL_BASE);
  await page.waitForSelector('meetscore-root', { state: 'attached' });

  // 1) Legendas desligadas → alerta → auto-ativação.
  await waitFor(async () => (await statusText(page)) === 'Legendas desligadas', 'alerta de CC');
  assert.ok(await ms(page, '.banner.warn').isVisible(), 'alerta de legendas visível');
  await waitFor(async () => (await statusText(page)) === 'Gravando', 'gravando após auto-CC');
  assert.equal(await page.evaluate(() => window.mock.isCaptionsOn()), true, 'CC ligado automaticamente');
  console.log('  ✓ alerta de CC exibido e legendas ativadas automaticamente');

  // 2) Painel fixo à direita: o Meet encolhe e nada fica embaixo do painel.
  const layout = await page.evaluate(() => ({
    body: document.body.getBoundingClientRect().width,
    leaveRight: document.getElementById('leave-btn').getBoundingClientRect().right,
  }));
  assert.equal(layout.body, 1280 - 360, 'Meet encolhido para a largura livre');
  assert.ok(layout.leaveRight <= 920, 'controles do Meet visíveis à esquerda do painel');
  const host = await page.evaluate(() => {
    const r = document.querySelector('meetscore-root').shadowRoot.querySelector('.panel').getBoundingClientRect();
    return { right: r.right, top: r.top, height: r.height };
  });
  assert.deepEqual(host, { right: 1280, top: 0, height: 800 }, 'painel ocupa a lateral direita inteira');
  console.log('  ✓ painel fixo à direita com o Meet redimensionado');

  // 3) Aviso LGPD no chat da reunião.
  assert.ok(await ms(page, '.banner.info').isVisible(), 'convite para avisar a sala');
  await ms(page, '.banner.info .btn-primary').click();
  await waitFor(async () => (await page.evaluate(() => window.mock.chatMessages())).length === 1, 'mensagem no chat');
  assert.deepEqual(await page.evaluate(() => window.mock.chatMessages()), [DEFAULT_LGPD_MESSAGE]);
  await waitFor(async () => !(await page.evaluate(() => window.mock.isChatOpen())), 'chat fechado após o envio');
  assert.equal(await ms(page, '.banner.info').isVisible(), false, 'convite some após enviar');
  console.log('  ✓ aviso de transparência (LGPD) postado no chat');

  // 4) Conversa.
  await page.evaluate(() =>
    window.mock.speak('Você', 'Bom dia Maria, tudo bem? Obrigado por reservar esse tempo hoje.', { typos: { 5: 'reserva', 6: 'ese' } })
  );
  await sleep(300);
  await page.evaluate(() => window.mock.speak('Maria Lima', 'Tudo ótimo, Carlos. Estou curiosa para conhecer a proposta.'));
  await sleep(300);
  const monologue = page.evaluate((t) => window.mock.speak('Você', t, { step: 70 }), MONOLOGUE);
  await sleep(1800);
  await ms(page, '.star-btn').click();
  await monologue;
  await sleep(200);
  await page.evaluate(() =>
    Promise.all([
      window.mock.speak('Você', 'Então, sobre os prazos de implantação, trabalhamos com seis semanas.'),
      (async () => {
        await new Promise((r) => setTimeout(r, 250));
        await window.mock.speak('Maria Lima', 'Desculpa interromper, isso inclui treinamento?');
      })(),
    ])
  );
  await sleep(300);
  await page.evaluate(() => window.mock.rerender());
  await sleep(500);
  await ms(page, '.icon-btn[aria-label="Pausar captura"]').click();
  await waitFor(async () => (await statusText(page)) === 'Pausado', 'pausado');
  await page.evaluate(() => window.mock.speak('Maria Lima', 'Isso não deve ser gravado.'));
  await ms(page, '.icon-btn[aria-label="Retomar captura"]').click();
  await waitFor(async () => (await statusText(page)) === 'Gravando', 'retomado');
  await sleep(200);
  await page.evaluate(() => window.mock.speak('Você', 'Fechamos então na sexta-feira?'));
  await sleep(200);
  await page.evaluate(() => window.mock.speak('Maria Lima', 'Fechado!'));
  await sleep(600);
  const rows = await feedRows(page);
  assert.deepEqual(
    rows.map((r) => [r.speaker, r.text]),
    EXPECTED.map(([s, t]) => [s, t]),
    'painel mostra a transcrição exata'
  );
  assert.ok(rows.every((r) => r.avatar.startsWith('data:image/svg+xml')), 'foto do participante ao lado de cada fala: ' + JSON.stringify(rows.map((r) => r.avatar.slice(0, 30))));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'painel-transcricao.png') });
  console.log('  ✓ conversa transcrita com nome e foto (correções, janela deslizante, sobreposição, re-render, pausa)');

  // 5) Exportação JSON (formato combinado, inalterado).
  const json = await download(page, () => ms(page, '.actions .btn').filter({ hasText: 'JSON' }).click());
  const data = JSON.parse(json.bytes.toString('utf8'));
  assert.match(json.name, /^MeetScore_abc-defg-hij_\d{4}-\d{2}-\d{2}_\d{2}h\d{2}\.json$/);
  assert.deepEqual(Object.keys(data), ['meeting_metadata', 'transcript']);
  assert.deepEqual(Object.keys(data.meeting_metadata), ['date', 'duration_seconds', 'participants']);
  assert.deepEqual(data.meeting_metadata.participants, ['Carlos Vendedor', 'Maria Lima']);
  assert.deepEqual(
    data.transcript.map((t) => [t.speaker, t.text, t.is_starred]),
    EXPECTED,
    'transcrição deve bater exatamente (sem duplicatas nem perdas)'
  );
  let prev = -1;
  for (const t of data.transcript) {
    assert.deepEqual(Object.keys(t), ['speaker', 'start_time', 'elapsed_seconds', 'text', 'is_starred']);
    const [h, m, s] = t.start_time.split(':').map(Number);
    assert.equal(h * 3600 + m * 60 + s, t.elapsed_seconds);
    assert.ok(t.elapsed_seconds >= prev, 'ordem cronológica');
    prev = t.elapsed_seconds;
  }
  console.log(`  ✓ JSON exportado (${json.name}) com ${data.transcript.length} falas exatas`);

  // 6) Anotações (salvas por reunião) entram no TXT/MD.
  await ms(page, '.tab[data-tab="notes"]').click();
  await ms(page, '.notes .btn').click();
  await page.keyboard.type('Cliente quer treinamento incluso');
  await waitFor(async () => /Salvo/.test(await shadow(page, "return root.querySelector('.saved').textContent;")), 'anotação salva');
  const storedNotes = await sw.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const key = Object.keys(all).find((k) => k.startsWith('ms_notes:'));
    return all[key].text;
  });
  assert.match(storedNotes, /^\[\d{2}:\d{2}:\d{2}\] Cliente quer treinamento incluso$/);
  const txt = await download(page, () => ms(page, '.actions .btn').filter({ hasText: 'TXT' }).click());
  const txtContent = txt.bytes.toString('utf8');
  assert.match(txtContent, /\[\d{2}:\d{2}:\d{2} \| \d{2}:\d{2}:\d{2}\] ★ Carlos Vendedor: Deixa eu apresentar/);
  assert.match(txtContent, /Anotações[\s\S]*Cliente quer treinamento incluso/);
  const md = await download(page, () => ms(page, '.actions .btn').filter({ hasText: 'MD' }).click());
  assert.match(md.bytes.toString('utf8'), /^# Transcrição — Demo comercial ACME/);
  await ms(page, '.actions .btn').filter({ hasText: 'Copiar' }).click();
  const clip = await waitFor(
    () => page.evaluate(() => navigator.clipboard.readText()).then((t) => (t.includes('Fechado!') ? t : null)),
    'área de transferência'
  );
  assert.match(clip, /Maria Lima: Fechado!/);
  console.log('  ✓ anotações salvas por reunião; TXT, MD e Copiar funcionando');

  // 7) Captura de tela.
  await ms(page, '.panel .icon-btn[aria-label^="Capturar tela"]').click();
  await waitFor(async () => /Captura 1 salva/.test(await toastText(page)), 'captura salva');
  assert.match(await shadow(page, "return root.querySelector('.stats').textContent;"), /1 captura/);
  console.log('  ✓ captura de tela salva');

  // 8) Recolher para a barra estreita e expandir.
  await ms(page, '.icon-btn[aria-label="Recolher painel"]').click();
  await waitFor(async () => (await page.evaluate(() => document.body.getBoundingClientRect().width)) === 1280 - 52, 'Meet ocupa quase tudo');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'painel-recolhido.png') });
  await ms(page, '.rail .icon-btn[aria-label="Expandir MeetScore"]').click();
  await waitFor(async () => (await page.evaluate(() => document.body.getBoundingClientRect().width)) === 920, 'painel expandido');
  console.log('  ✓ recolher/expandir o painel');

  // 9) Sair da chamada → encerrada e salva.
  await page.evaluate(() => window.mock.leave());
  await waitFor(async () => (await statusText(page)) === 'Encerrada', 'reunião encerrada', 8000);
  await sleep(400);

  // 10) Relatório: avaliação automática, PDF e pacote.
  const [report] = await Promise.all([context.waitForEvent('page'), ms(page, '.btn-primary.wide').click()]);
  report.on('pageerror', (e) => console.error('  erro no relatório:', e.message));
  await report.setViewportSize({ width: 1280, height: 900 });
  await report.waitForSelector('.hero', { timeout: 15000 });
  assert.match(await report.locator('.badge').filter({ hasText: 'estimativa' }).textContent(), /Avaliação automática/);
  assert.equal(await report.locator('.stages-table tbody tr').count(), 11, 'as 11 etapas da V1');
  assert.equal(await report.locator('.shot').count(), 1, 'galeria com a captura');
  assert.match(await report.locator('#notes').inputValue(), /Cliente quer treinamento incluso/);
  for (const n of ['0', '1', '2', '3', '4', '5', '6', '7', '8']) {
    assert.ok(await report.locator('.card h2 .num', { hasText: new RegExp(`^${n}$`) }).count(), `insight ${n}`);
  }
  const pdf = await download(report, () => report.click('#btnPdf'));
  assert.equal(pdf.bytes.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.match(pdf.name, /^MeetScore_Relatorio_abc-defg-hij_.*\.pdf$/);
  const zip = await download(report, () => report.click('#btnZip'));
  const names = zipNames(zip.bytes);
  for (const re of [/\.pdf$/, /\.txt$/, /\.md$/, /\d{2}h\d{2}\.json$/, /_analise\.json$/, /_anotacoes\.txt$/, /^capturas\/captura-01_\d{2}-\d{2}-\d{2}\.jpg$/]) {
    assert.ok(names.some((n) => re.test(n)), `pacote contém ${re}: ${names.join(', ')}`);
  }
  console.log(`  ✓ relatório com avaliação automática, PDF e pacote (${names.length} arquivos)`);

  // 11) Análise com IA (API da Anthropic simulada).
  let aiRequest = null;
  await context.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'POST, GET, OPTIONS',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    aiRequest = { url: req.url(), headers: await req.allHeaders(), body: JSON.parse(req.postData() || '{}') };
    return route.fulfill({
      status: 200,
      headers: Object.assign({ 'content-type': 'text/event-stream', 'request-id': 'req_e2e' }, cors),
      body: sse(aiRequest.body.model, JSON.stringify(aiAnalysisJson())),
    });
  });
  await sw.evaluate(() => chrome.storage.local.set({ ms_secrets: { anthropicApiKey: 'sk-ant-teste-e2e', effort: 'high' } }));
  await report.click('#btnAnalyze');
  await report.waitForSelector('.badge.ai', { timeout: 20000 });
  assert.ok(aiRequest, 'chamada à API feita');
  assert.match(aiRequest.url, /\/v1\/messages/);
  // O SDK envia a chave como "Authorization: Bearer" (versões antigas usavam "x-api-key").
  const sentKey = aiRequest.headers['x-api-key'] || String(aiRequest.headers.authorization || '').replace(/^Bearer /, '');
  assert.equal(sentKey, 'sk-ant-teste-e2e', 'chave da API enviada');
  assert.equal(aiRequest.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(aiRequest.body.stream, true);
  assert.equal(aiRequest.body.output_config.format.type, 'json_schema');
  assert.match(aiRequest.body.messages[0].content, /Bom dia Maria, tudo bem\? Obrigado por reservar esse tempo hoje\./);
  assert.match(aiRequest.body.system, /Discovery/);
  assert.equal(await report.locator('.gauge text').first().textContent(), '8,50', 'NF calculada localmente pelos pesos');
  assert.equal(await report.locator('.hero .class-pill').textContent(), 'V1 Consistente');
  assert.match(await report.locator('.summary').textContent(), /Resumo executivo gerado pela IA/);
  assert.ok(await report.locator('.alert.on').filter({ hasText: 'ALERTA 02' }).count(), 'alerta acionado pela IA');
  if (SHOTS) await report.screenshot({ path: path.join(SHOTS, 'relatorio.png') });
  const saved = await sw.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const key = Object.keys(all).find((k) => k.startsWith('ms_analysis:'));
    return { source: all[key].source, nf: all[key].audit.final_score, index: all.ms_meetings_index[0].score };
  });
  assert.deepEqual(saved, { source: 'ai', nf: 8.5, index: 8.5 });
  console.log('  ✓ auditoria com IA: chamada estruturada, NF 8,50 e classificação salvas');

  // 12) Popup: nota, relatório e exportação.
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForSelector('.item');
  const item = await popup.locator('.item').first().textContent();
  assert.match(item, /Demo comercial ACME/);
  assert.match(item, /6 falas/);
  assert.match(item, /NF 8,50/);
  if (SHOTS) await popup.screenshot({ path: path.join(SHOTS, 'popup.png') });
  const popupJson = await download(popup, () => popup.locator('.item .btn', { hasText: 'JSON' }).first().click());
  assert.deepEqual(
    JSON.parse(popupJson.bytes.toString('utf8')).transcript.map((t) => t.text),
    EXPECTED.map((e) => e[1])
  );
  await popup.close();
  await report.close();
  console.log('  ✓ popup com nota e exportação');

  // 13) Recarregar a aba (mesma sala) retoma a transcrição.
  await page.goto(URL_BASE);
  await waitFor(async () => ((await feedRows(page).catch(() => [])) || []).length === 6, 'transcrição retomada');
  await page.close();
  console.log('  ✓ transcrição retomada após recarregar a aba');
}

async function scenarioConduction(context, extId) {
  // Legendas nativas ocultas pelas Opções.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extId}/src/options/options.html`);
  await options.check('#hideNativeCaptions');
  await sleep(400);
  await options.close();

  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('https://meet.google.com/qrs-tuvw-xyz');
  await waitFor(async () => (await statusText(page)) === 'Gravando', 'gravando');
  await ms(page, '.banner.info .btn-ghost').click(); // "Agora não" para o aviso LGPD
  const hidden = await page.evaluate(() => ({
    cls: document.documentElement.classList.contains('ms-hide-captions'),
    right: document.querySelector('[data-ms-captions]').getBoundingClientRect().right,
    frameRight: document.querySelector('.captions').getBoundingClientRect().right,
  }));
  assert.ok(hidden.cls && hidden.right < 0 && hidden.frameRight < 0, `barra de legendas do Meet fora da tela: ${JSON.stringify(hidden)}`);

  const lines = [
    ['Você', 'Boa tarde, Maria! Tudo bem com você? Muito obrigado por reservar esse tempo. Temos uns 40 minutos. Vou te explicar como vai funcionar a nossa conversa.'],
    ['Maria Lima', 'Tudo ótimo, pode seguir.'],
    ['Você', 'Hoje você mora de aluguel? E qual é a maior dificuldade que te impede de comprar?'],
    ['Maria Lima', 'A entrada do financiamento.'],
    ['Você', 'Vamos para a simulação: um crédito de R$ 300 mil com parcela de R$ 1.900.'],
  ];
  for (const [who, text] of lines) {
    await page.evaluate(([w, t]) => window.mock.speak(w, t, { step: 25 }), [who, text]);
    await sleep(250);
  }
  assert.equal((await feedRows(page)).length, 5, 'captura continua com a barra nativa oculta');
  console.log('  ✓ barra de legendas do Meet oculta e captura nos bastidores');

  await waitFor(async () => /ALERTA 01/.test(await toastText(page)), 'alerta em tempo real', 15000);
  await ms(page, '.tab[data-tab="conduction"]').click();
  await waitFor(() => ms(page, '.alert-item[data-code="ALERTA 01"]').count(), 'alerta na aba Condução');
  const done = await shadow(page, "return Array.from(root.querySelectorAll('.stage.done')).map((s) => s.dataset.stage);");
  for (const id of ['1.1', '1.2', '9']) assert.ok(done.includes(id), `etapa ${id} detectada (${done})`);
  assert.ok(!done.includes('3'));
  await ms(page, '.stage[data-stage="3"]').click();
  await waitFor(async () => (await shadow(page, "return root.querySelector('.stage[data-stage=\"3\"]').className;")).includes('done'), 'etapa marcada manualmente');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'painel-conducao.png') });
  await ms(page, '.seg button[data-model="v2"]').click();
  await waitFor(() => ms(page, '.stage[data-stage="9"]').count().then((n) => n === 1), 'modelo V2');
  assert.equal(await ms(page, '.stage').count(), 10, 'V2 tem 10 etapas');
  console.log('  ✓ condução V1 com alerta em tempo real, marcação manual e troca para V2');
  await page.close();
}

async function scenarioStructuralDom(context) {
  const page = await context.newPage();
  await page.goto(`${URL_BASE.replace('abc-defg-hij', 'xyz-abcd-efg')}?variant=structural`);
  await waitFor(async () => (await statusText(page)) === 'Gravando', 'gravando (estrutural)');
  await page.evaluate(() => window.mock.speak('João Prado', 'Vamos validar o fallback estrutural agora.'));
  await sleep(250);
  await page.evaluate(() => window.mock.speak('Você', 'Perfeito, funcionando sem classes conhecidas.'));
  await sleep(600);
  assert.deepEqual(
    (await feedRows(page)).map((r) => [r.speaker, r.text]),
    [
      ['João Prado', 'Vamos validar o fallback estrutural agora.'],
      ['Carlos Vendedor', 'Perfeito, funcionando sem classes conhecidas.'],
    ]
  );
  await page.close();
  console.log('  ✓ DOM com classes desconhecidas capturado pela heurística estrutural');
}

(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const ext = preparedExtension();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meetscore-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    acceptDownloads: true,
    deviceScaleFactor: SHOTS ? 2 : 1,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const errors = [];
  context.on('weberror', (e) => errors.push(String(e.error())));
  try {
    await context.route('https://meet.google.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        // Como o Meet real: exige Trusted Types (a UI não pode usar innerHTML).
        headers: { 'Content-Security-Policy': "require-trusted-types-for 'script'" },
        body: MOCK,
      })
    );
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://meet.google.com' });
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const extId = new URL(sw.url()).host;
    console.log(`Extensão carregada (${extId})`);

    console.log('Cenário 1: reunião completa, relatório e IA');
    await scenarioMeeting(context, extId, sw);
    console.log('Cenário 2: condução ao vivo e legendas ocultas');
    await scenarioConduction(context, extId);
    console.log('Cenário 3: DOM com classes desconhecidas');
    await scenarioStructuralDom(context);

    assert.deepEqual(errors, [], 'sem erros de página');
    console.log('\nE2E OK');
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(ext, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('\nE2E FALHOU:', err);
  process.exit(1);
});
