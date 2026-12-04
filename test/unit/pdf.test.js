'use strict';
/**
 * Geração do PDF do relatório em Node, com o mesmo jsPDF e as mesmas fontes
 * da extensão. Requer `npm install` (jspdf é devDependency).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

let jsPDF = null;
try {
  ({ jsPDF } = require('jspdf'));
} catch (_) {
  jsPDF = null;
}

require('../../src/shared/utils.js');
require('../../src/shared/audit-models.js');
require('../../src/shared/conduction.js');
const insights = require('../../src/shared/insights.js');
const fx = require('../fixtures/conversations.js');

const font = (f) => fs.readFileSync(path.join(__dirname, '../../vendor/fonts', f)).toString('base64');

test('PDF do relatório: capa, tabelas, gráficos e transcrição', { skip: !jsPDF && 'jspdf não instalado' }, async () => {
  const { buildPdf } = await import('../../src/report/pdf.js');
  const { auditModels } = globalThis.MeetScore;
  const start = Date.UTC(2026, 11, 4, 13, 0, 0);
  const entries = fx.toEntries(fx.V1_GOOD, start).map((e) => Object.assign(e, { at: Math.floor((e.startedAt - start) / 1000) }));
  const isConsultant = (n) => n === fx.CONSULTANT;
  const analysis = insights.buildHeuristicAnalysis(entries, {
    modelId: 'v1',
    meetingStartedAt: start,
    isConsultant,
    consultantName: fx.CONSULTANT,
    durationSec: 1600,
  });
  const blob = buildPdf(
    {
      meeting: { code: 'abc-defg-hij', title: 'Discovery — Maria Lima ✓ 🚀', startedAt: start, endedAt: start + 1600e3 },
      model: auditModels.getModel('v1'),
      analysis,
      consultant: fx.CONSULTANT,
      durationSec: 1600,
      participants: [fx.CONSULTANT, fx.LEAD],
      entries,
      isConsultant,
      notes: 'Cliente paga R$ 2 mil de aluguel.',
      shots: [],
      generatedAt: start + 1700e3,
    },
    { jsPDF, fonts: { regular: font('Inter-Regular.ttf'), semibold: font('Inter-SemiBold.ttf'), bold: font('Inter-Bold.ttf') } }
  );
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-');
  const raw = bytes.toString('latin1');
  const pages = (raw.match(/\/Type \/Page[^s]/g) || []).length;
  assert.ok(pages >= 5, `esperava 5+ páginas, veio ${pages}`);
  assert.match(raw, /\/FontName \/[A-Z+]*Inter/);
  assert.match(raw, /\/Title \(/);
});
