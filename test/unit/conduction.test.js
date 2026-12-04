const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeConduction } = require('../../src/shared/conduction.js');
const models = require('../../src/shared/audit-models.js');
const { CONSULTANT, V1_GOOD, V1_BAD, V2_STALL, toEntries } = require('../fixtures/conversations.js');

const T0 = Date.UTC(2026, 11, 4, 17, 0, 0);
const isConsultant = (name) => name === CONSULTANT;

test('modelos: pesos somam 1 e classificação segue as faixas das planilhas', () => {
  for (const model of Object.values(models.MODELS)) {
    const sum = model.stages.reduce((n, s) => n + s.weight, 0);
    assert.equal(Math.round(sum * 1000) / 1000, 1, model.id);
    assert.ok(model.stages.every((s) => s.rubric.length === 4));
  }
  const v1 = models.getModel('v1');
  const all8 = Object.fromEntries(v1.stages.map((s) => [s.id, 8]));
  assert.equal(models.computeFinalScore(v1, all8), 8);
  assert.equal(models.classify(v1, 8).label, 'V1 Consistente');
  assert.equal(models.classify(v1, 9).label, 'V1 Padrão Ouro');
  assert.equal(models.classify(v1, 7.49).label, 'V1 Mecânica / Apressada');
  assert.equal(models.classify(v1, 4.99).label, 'V1 Desestruturada');
  assert.equal(models.classify(models.getModel('v2'), 7.5).label, 'Fechamento Consistente');
});

test('V1 bem conduzida: todas as etapas detectadas na ordem, sem alertas', () => {
  const r = analyzeConduction(toEntries(V1_GOOD, T0), 'v1', { meetingStartedAt: T0, isConsultant, final: true });
  const missing = r.stages.filter((s) => !s.done).map((s) => s.id);
  assert.deepEqual(missing, []);
  assert.equal(r.doneCount, 11);
  assert.deepEqual(r.alerts, []);
  assert.ok(r.stages.every((s) => !s.outOfOrder), 'nenhuma etapa fora de ordem');
  const ace = r.stages.find((s) => s.id === '1.2');
  assert.deepEqual(Object.values(ace.parts).map((p) => p.count > 0), [true, true, true]);
  assert.equal(r.stages.find((s) => s.id === '9').detectedAt, 1320);
  assert.ok(r.talk.consultantPct > 50 && r.talk.consultantPct < 90);
  assert.ok(r.spin.S.count && r.spin.P.count && r.spin.I.count && r.spin.N.count);
});

test('V1 com simulação antecipada e promessa: ALERTA 01 e ALERTA 03', () => {
  const r = analyzeConduction(toEntries(V1_BAD, T0), 'v1', { meetingStartedAt: T0, isConsultant });
  const codes = r.alerts.map((a) => a.code);
  assert.ok(codes.includes('ALERTA 01'), codes.join());
  assert.ok(codes.includes('ALERTA 03'), codes.join());
  const promise = r.alerts.find((a) => a.code === 'ALERTA 03');
  assert.equal(promise.at, 120);
  assert.match(promise.evidence, /contemplada no primeiro m[eê]s/i);
});

test('V2: "vou pensar" isolado e agendado não dispara o ALERTA 02; sem a resposta, dispara', () => {
  const ok = analyzeConduction(toEntries(V2_STALL, T0), 'v2', { meetingStartedAt: T0, isConsultant });
  assert.ok(!ok.alerts.some((a) => a.code === 'ALERTA 02'));
  assert.ok(ok.stages.find((s) => s.id === '7').done, 'contorno de objeção detectado');
  assert.ok(ok.stages.find((s) => s.id === '2').done, 'recapitulação detectada');

  const open = analyzeConduction(toEntries(V2_STALL.slice(0, 5), T0), 'v2', { meetingStartedAt: T0, isConsultant });
  const a2 = open.alerts.find((a) => a.code === 'ALERTA 02');
  assert.ok(a2);
  assert.equal(a2.at, 400);
});

test('marcação manual sobrepõe a detecção e etapa seguinte sugerida avança', () => {
  const entries = toEntries(V1_GOOD.slice(0, 4), T0);
  const r = analyzeConduction(entries, 'v1', { meetingStartedAt: T0, isConsultant });
  assert.equal(r.currentId, '1.2');
  assert.equal(r.nextId, '2');
  const m = analyzeConduction(entries, 'v1', { meetingStartedAt: T0, isConsultant, overrides: { 2: true, '1.1': false } });
  assert.equal(m.stages.find((s) => s.id === '2').done, true);
  assert.equal(m.stages.find((s) => s.id === '2').manual, true);
  assert.equal(m.stages.find((s) => s.id === '1.1').done, false);
  assert.equal(m.nextId, '3');
});

test('sem consultor identificado, todas as falas contam para a detecção', () => {
  const r = analyzeConduction(toEntries(V1_GOOD, T0), 'v1', { meetingStartedAt: T0, isConsultant: () => false });
  assert.equal(r.consultantKnown, false);
  assert.equal(r.talk.consultantPct, null);
  assert.ok(r.doneCount >= 10);
});
