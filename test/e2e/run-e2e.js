/**
 * Teste ponta a ponta: carrega a extensão de verdade no Chromium e serve uma
 * página que imita o DOM do Google Meet em https://meet.google.com/… (via
 * interceptação de rede), simulando uma conversa com correções, janela
 * deslizante, falas sobrepostas, re-renderização, pausa e saída da chamada.
 *
 * Uso: node test/e2e/run-e2e.js [--screenshots]
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const EXT = path.resolve(__dirname, '..', '..');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-meet.html'), 'utf8');
const SHOTS = process.argv.includes('--screenshots') ? path.join(EXT, 'docs', 'screenshots') : null;
const URL_BASE = 'https://meet.google.com/abc-defg-hij';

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

const statusText = (page) =>
  page.evaluate(() => {
    const host = document.querySelector('meetscore-root');
    return host ? host.shadowRoot.querySelector('.status span:last-child').textContent : null;
  });

const feedTexts = (page) =>
  page.evaluate(() =>
    Array.from(document.querySelector('meetscore-root').shadowRoot.querySelectorAll('.entry')).map(
      (e) => e.querySelector('.line').textContent
    )
  );

async function download(page, label) {
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('meetscore-root .actions .btn', { hasText: label }).click(),
  ]);
  const file = await dl.path();
  return { name: dl.suggestedFilename(), content: fs.readFileSync(file, 'utf8') };
}

const MONOLOGUE =
  'Deixa eu apresentar rapidamente a nossa empresa. Somos especialistas em transformação comercial há quinze ' +
  'anos, atendemos mais de trezentos clientes no Brasil e na América Latina, e o nosso método combina ' +
  'diagnóstico, treinamento prático e acompanhamento semanal dos indicadores de vendas para garantir ' +
  'resultado mensurável já no primeiro trimestre de projeto.';

async function scenarioCurrentDom(context, extId) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(URL_BASE);
  await page.waitForSelector('meetscore-root', { state: 'attached' });

  // 1) Alerta de legendas desligadas e auto-ativação.
  await waitFor(async () => (await statusText(page)) === 'Legendas desligadas', 'alerta de CC');
  const alertVisible = await page.locator('meetscore-root .alert').isVisible();
  assert.ok(alertVisible, 'alerta de legendas deve aparecer');
  if (SHOTS) await page.locator('meetscore-root .panel').screenshot({ path: path.join(SHOTS, 'alerta-legendas.png') });
  await waitFor(async () => (await statusText(page)) === 'Gravando transcrição', 'gravando após auto-CC');
  assert.equal(await page.evaluate(() => window.mock.isCaptionsOn()), true, 'CC ligado automaticamente');
  console.log('  ✓ alerta de CC exibido e legendas ativadas automaticamente');

  // 2) Conversa.
  await page.evaluate(() =>
    window.mock.speak('Você', 'Bom dia Maria, tudo bem? Obrigado por reservar esse tempo hoje.', {
      typos: { 5: 'reserva', 6: 'ese' },
    })
  );
  await sleep(300);
  await page.evaluate(() =>
    window.mock.speak('Maria Lima', 'Tudo ótimo, Carlos. Estou curiosa para conhecer a proposta.')
  );
  await sleep(300);

  // Monólogo longo (janela deslizante de 30 palavras) + estrela no meio.
  const monologue = page.evaluate((t) => window.mock.speak('Você', t, { step: 70 }), MONOLOGUE);
  await sleep(1800);
  await page.locator('meetscore-root .star-btn').click();
  await monologue;
  await sleep(200);

  // Falas sobrepostas.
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

  // Re-renderização da lista de legendas pelo Meet.
  await page.evaluate(() => window.mock.rerender());
  await sleep(500);
  if (SHOTS) await page.locator('meetscore-root .panel').screenshot({ path: path.join(SHOTS, 'widget.png') });

  // Pausa: nada falado aqui pode entrar.
  await page.locator('meetscore-root .header .icon-btn').first().click();
  await waitFor(async () => (await statusText(page)) === 'Pausado', 'pausado');
  await page.evaluate(() => window.mock.speak('Maria Lima', 'Isso não deve ser gravado.'));
  await page.locator('meetscore-root .header .icon-btn').first().click();
  await waitFor(async () => (await statusText(page)) === 'Gravando transcrição', 'retomado');
  await sleep(200);
  await page.evaluate(() => window.mock.speak('Você', 'Fechamos então na sexta-feira?'));
  await sleep(200);
  await page.evaluate(() => window.mock.speak('Maria Lima', 'Fechado!'));
  await sleep(500);
  console.log('  ✓ conversa simulada (correções, janela deslizante, sobreposição, re-render, pausa)');

  // 3) Exportação JSON.
  const json = await download(page, 'JSON');
  const data = JSON.parse(json.content);
  assert.match(json.name, /^MeetScore_abc-defg-hij_\d{4}-\d{2}-\d{2}_\d{2}h\d{2}\.json$/);
  assert.deepEqual(Object.keys(data), ['meeting_metadata', 'transcript']);
  assert.deepEqual(Object.keys(data.meeting_metadata), ['date', 'duration_seconds', 'participants']);
  assert.deepEqual(data.meeting_metadata.participants, ['Carlos Vendedor', 'Maria Lima']);
  assert.ok(data.meeting_metadata.duration_seconds > 5, 'duração calculada');
  const expected = [
    ['Carlos Vendedor', 'Bom dia Maria, tudo bem? Obrigado por reservar esse tempo hoje.', false],
    ['Maria Lima', 'Tudo ótimo, Carlos. Estou curiosa para conhecer a proposta.', false],
    [
      'Carlos Vendedor',
      `${MONOLOGUE} Então, sobre os prazos de implantação, trabalhamos com seis semanas.`,
      true,
    ],
    ['Maria Lima', 'Desculpa interromper, isso inclui treinamento?', false],
    ['Carlos Vendedor', 'Fechamos então na sexta-feira?', false],
    ['Maria Lima', 'Fechado!', false],
  ];
  assert.deepEqual(
    data.transcript.map((t) => [t.speaker, t.text, t.is_starred]),
    expected,
    'transcrição deve bater exatamente (sem duplicatas nem perdas)'
  );
  let prev = -1;
  for (const t of data.transcript) {
    assert.deepEqual(Object.keys(t), ['speaker', 'start_time', 'elapsed_seconds', 'text', 'is_starred']);
    assert.match(t.start_time, /^\d{2}:\d{2}:\d{2}$/);
    const [h, m, s] = t.start_time.split(':').map(Number);
    assert.equal(h * 3600 + m * 60 + s, t.elapsed_seconds);
    assert.ok(t.elapsed_seconds >= prev, 'ordem cronológica');
    prev = t.elapsed_seconds;
  }
  console.log(`  ✓ JSON exportado (${json.name}) com ${data.transcript.length} falas exatas`);

  // 4) TXT, MD e copiar.
  const txt = await download(page, 'TXT');
  assert.match(txt.content, /\[\d{2}:\d{2}:\d{2} \| \d{2}:\d{2}:\d{2}\] ★ Carlos Vendedor: Deixa eu apresentar/);
  const md = await download(page, 'MD');
  assert.match(md.content, /^# Transcrição — Demo comercial ACME/);
  assert.match(md.content, /## ⭐ Momentos-chave/);
  await page.locator('meetscore-root .actions .btn', { hasText: 'Copiar' }).click();
  const clip = await waitFor(
    () => page.evaluate(() => navigator.clipboard.readText()).then((t) => (t.includes('Fechado!') ? t : null)),
    'área de transferência'
  );
  // Reunião ao vivo: a linha "Duração" avança entre um clique e outro.
  const noDuration = (t) => t.replace(/^Duração: .*$/m, '');
  assert.equal(noDuration(clip), noDuration(txt.content));
  console.log('  ✓ TXT, MD e Copiar funcionando');

  // 5) Minimizar / expandir.
  await page.locator('meetscore-root .header .icon-btn[aria-label="Minimizar"]').click();
  assert.ok(await page.locator('meetscore-root .pill').isVisible(), 'pílula visível');
  if (SHOTS) await page.locator('meetscore-root .pill').screenshot({ path: path.join(SHOTS, 'minimizado.png') });
  await page.locator('meetscore-root .pill').click();
  assert.ok(await page.locator('meetscore-root .panel').isVisible(), 'painel expandido');

  // 6) Arrastar.
  const box = await page.locator('meetscore-root .header .brand').boundingBox();
  await page.mouse.move(box.x + 10, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x - 300, box.y + 200, { steps: 8 });
  await page.mouse.up();
  const moved = await page.locator('meetscore-root .header .brand').boundingBox();
  assert.ok(Math.abs(moved.x - (box.x - 310)) < 3 && Math.abs(moved.y - (box.y + 195)) < 3, `widget arrastado: ${JSON.stringify({ box, moved })}`);
  console.log('  ✓ minimizar/expandir e arrastar');

  // 7) Sair da chamada → encerrada e salva.
  await page.evaluate(() => window.mock.leave());
  await waitFor(async () => (await statusText(page)) === 'Reunião encerrada', 'reunião encerrada', 8000);
  await sleep(400);

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 420, height: 560 });
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForSelector('.item');
  const items = await popup.locator('.item').allTextContents();
  assert.equal(items.length, 1);
  assert.match(items[0], /Demo comercial ACME/);
  assert.match(items[0], /6 falas/);
  assert.match(items[0], /★ 1/);
  if (SHOTS) await popup.screenshot({ path: path.join(SHOTS, 'popup.png') });
  const [popupDl] = await Promise.all([
    popup.waitForEvent('download'),
    popup.locator('.item .btn', { hasText: 'JSON' }).click(),
  ]);
  const popupJson = JSON.parse(fs.readFileSync(await popupDl.path(), 'utf8'));
  assert.deepEqual(
    popupJson.transcript.map((t) => t.text),
    expected.map((e) => e[1])
  );
  await popup.close();
  console.log('  ✓ reunião salva e exportável pelo popup');

  // 8) Recarregar a aba (mesma sala) retoma a transcrição.
  await page.goto(URL_BASE);
  await waitFor(async () => (await feedTexts(page).catch(() => [])).length === 6, 'transcrição retomada');
  await page.close();
  console.log('  ✓ transcrição retomada após recarregar a aba');
}

async function scenarioStructuralDom(context) {
  const page = await context.newPage();
  await page.goto(`${URL_BASE.replace('abc-defg-hij', 'xyz-abcd-efg')}?variant=structural`);
  await waitFor(async () => (await statusText(page)) === 'Gravando transcrição', 'gravando (estrutural)');
  await page.evaluate(() => window.mock.speak('João Prado', 'Vamos validar o fallback estrutural agora.'));
  await sleep(250);
  await page.evaluate(() => window.mock.speak('Você', 'Perfeito, funcionando sem classes conhecidas.'));
  await sleep(600);
  const lines = await feedTexts(page);
  assert.deepEqual(lines, [
    lines[0].replace(/^(\[\d{2}:\d{2}:\d{2}\]).*/, '$1') + 'João Prado:Vamos validar o fallback estrutural agora.',
    lines[1].replace(/^(\[\d{2}:\d{2}:\d{2}\]).*/, '$1') + 'Carlos Vendedor:Perfeito, funcionando sem classes conhecidas.',
  ]);
  await page.close();
  console.log('  ✓ DOM com classes desconhecidas capturado pela heurística estrutural');
}

(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meetscore-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    deviceScaleFactor: SHOTS ? 2 : 1,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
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

    console.log('Cenário 1: DOM atual do Meet');
    await scenarioCurrentDom(context, extId);
    console.log('Cenário 2: DOM com classes desconhecidas');
    await scenarioStructuralDom(context);

    assert.deepEqual(errors, [], 'sem erros de página');
    console.log('\nE2E OK');
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('\nE2E FALHOU:', err);
  process.exit(1);
});
