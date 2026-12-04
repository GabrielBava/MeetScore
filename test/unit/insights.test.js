const test = require('node:test');
const assert = require('node:assert/strict');
const insights = require('../../src/shared/insights.js');
const { createZip, crc32 } = require('../../src/shared/zip.js');
const { CONSULTANT, V1_GOOD, V1_BAD, toEntries } = require('../fixtures/conversations.js');

const T0 = Date.UTC(2026, 11, 4, 17, 0, 0);
const opts = (extra) =>
  Object.assign({ modelId: 'v1', meetingStartedAt: T0, isConsultant: (n) => n === CONSULTANT, consultantName: CONSULTANT, durationSec: 1560 }, extra);

test('avaliação sem IA: V1 bem conduzida fica entre 6 e 8 e segue o formato da IA', () => {
  const a = insights.buildHeuristicAnalysis(toEntries(V1_GOOD, T0), opts());
  assert.equal(a.source, 'heuristic');
  assert.equal(a.audit.stages.length, 11);
  assert.ok(a.audit.final_score >= 6 && a.audit.final_score <= 8, String(a.audit.final_score));
  assert.ok(a.audit.stages.every((s) => s.score >= 0 && s.score <= 8));
  assert.ok(a.audit.alerts.every((al) => !al.triggered));
  for (const key of ['executive_summary', 'positives', 'attention', 'improvements', 'spin', 'bant', 'language_habits', 'keywords', 'action_plan']) {
    assert.ok(key in a.insights, key);
  }
  assert.equal(a.insights.bant.budget.status, 'identificado');
  assert.equal(a.insights.bant.authority.status, 'parcial');
  assert.ok(a.insights.action_plan.some((p) => /agendar a pr[oó]xima reuni[aã]o/i.test(p.action)));
  assert.match(a.insights.executive_summary, /Carlos Vendedor/);
});

test('avaliação sem IA: alertas penalizam e limitam as etapas', () => {
  const a = insights.buildHeuristicAnalysis(toEntries(V1_BAD, T0), opts({ durationSec: 180 }));
  const triggered = a.audit.alerts.filter((x) => x.triggered).map((x) => x.code);
  assert.deepEqual(triggered.sort(), ['ALERTA 01', 'ALERTA 03']);
  assert.ok(a.audit.stages.find((s) => s.id === '7').score <= 2);
  assert.ok(a.audit.final_score < 5);
  assert.equal(a.audit.classification, 'V1 Desestruturada');
});

test('vícios de linguagem contam só a fala do consultor e trazem correção', () => {
  const habits = insights.languageHabits(toEntries(V1_BAD, T0), opts({ durationSec: 180 }));
  const ne = habits.find((h) => h.expression === 'né');
  assert.equal(ne.count, 3);
  assert.ok(habits.find((h) => h.expression === 'gerundismo'));
  assert.ok(habits.find((h) => h.expression === 'diminutivos'));
  assert.ok(!habits.find((h) => h.expression === 'hum / ahn / éh'), "o 'Hum' é do lead");
  assert.ok(habits.every((h) => h.correction));
});

test('palavras-chave separadas por lado', () => {
  const kw = insights.keywords(toEntries(V1_GOOD, T0), opts());
  assert.ok(kw.consultant.some((k) => k.term === 'lance'));
  assert.ok(kw.lead.length >= 0);
  assert.ok(!kw.consultant.some((k) => k.term === 'voce'));
});

test('zip: CRC32 e estrutura com nomes UTF-8', () => {
  assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686);
  const zip = createZip([
    { name: 'transcrição.txt', data: 'olá' },
    { name: 'capturas/a.bin', data: new Uint8Array([1, 2, 3]) },
  ]);
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  const end = zip.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 2);
});
