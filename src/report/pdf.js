/**
 * MeetScore — relatório em PDF (jsPDF + fonte Inter embutida, gráficos vetoriais).
 *
 * buildPdf(data, { jsPDF, fonts }) → Blob
 *   data: { meeting, model, analysis, consultant, durationSec, participants,
 *           entries:[{speaker, at, startedAt, text, isStarred}], isConsultant,
 *           notes, shots:[{at, width, height, dataUrl}], generatedAt }
 *   fonts: { regular, semibold, bold } em base64 (TTF).
 */

const PAGE_W = 210;
const PAGE_H = 297;
const M = 16; // margem
const CW = PAGE_W - 2 * M; // largura útil
const BOTTOM = PAGE_H - 18;

const C = {
  navy: '#0f1b3d',
  text: '#172033',
  muted: '#5d6b82',
  border: '#e4e8f0',
  soft: '#f4f6fb',
  accent: '#1a56db',
  accentSoft: '#e8efff',
  ok: '#1e8e3e',
  warn: '#e37400',
  bad: '#d93025',
  blue: '#1a73e8',
};
const TALK_COLORS = ['#1a56db', '#0b8043', '#e37400', '#8e24aa', '#00838f', '#c2185b', '#5d6b82'];

const ALLOWED_EXTRA = new Set([
  0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2713,
  0x2715, 0x25cf, 0x2605, 0x2606,
]);

/** Mantém só os caracteres presentes na fonte embutida (evita quadradinhos). */
function clean(value) {
  let out = '';
  for (const ch of String(value == null ? '' : value)) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x20 && cp < 0x7f) || (cp >= 0xa0 && cp < 0x100) || ALLOWED_EXTRA.has(cp)) out += ch;
    else if (cp === 0x0a) out += '\n';
    else if (cp === 0x09) out += ' ';
    else if (cp === 0x2265) out += '>=';
    else if (cp === 0x2264) out += '<=';
    else {
      const base = ch.normalize('NFKD').replace(/[^\x20-\x7e\xa0-\xff]/g, '');
      out += base;
    }
  }
  return out;
}

const fmtScore = (n) => (Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '—');
const pct = (n) => `${Math.round(n * 100)}%`;

function hms(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((v) => String(v).padStart(2, '0')).join(':');
}

function scoreColor(score) {
  if (score >= 9) return C.ok;
  if (score >= 7) return C.blue;
  if (score >= 4) return C.warn;
  return C.bad;
}

export function buildPdf(data, opts) {
  const { jsPDF, fonts } = opts;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.addFileToVFS('Inter-Regular.ttf', fonts.regular);
  doc.addFont('Inter-Regular.ttf', 'Inter', 'normal');
  doc.addFileToVFS('Inter-Bold.ttf', fonts.bold);
  doc.addFont('Inter-Bold.ttf', 'Inter', 'bold');
  doc.addFileToVFS('Inter-SemiBold.ttf', fonts.semibold);
  doc.addFont('Inter-SemiBold.ttf', 'InterSemi', 'normal');

  const { meeting, model, analysis } = data;
  const audit = analysis.audit;
  const ins = analysis.insights;
  const title = clean(meeting.title || meeting.code);
  let y = M;

  // ------------------------------------------------------------ primitivas

  function font(weight, size, color) {
    if (weight === 'semibold') doc.setFont('InterSemi', 'normal');
    else doc.setFont('Inter', weight === 'bold' ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(color || C.text);
  }
  const lineH = (size) => size * 0.3528 * 1.38; // pt → mm com entrelinha

  function newPage() {
    doc.addPage();
    y = M + 8;
    // faixa superior das páginas internas
    font('semibold', 8, C.muted);
    doc.text(clean(`MeetScore · ${title}`), M, M);
    doc.setDrawColor(C.border);
    doc.setLineWidth(0.2);
    doc.line(M, M + 2.5, PAGE_W - M, M + 2.5);
  }

  function ensure(h) {
    if (y + h > BOTTOM) newPage();
  }

  function wrap(text, width, size) {
    doc.setFontSize(size);
    return doc.splitTextToSize(clean(text), width);
  }

  /** Parágrafo com quebra automática de página. */
  function para(text, o) {
    const p = Object.assign({ size: 10, weight: 'normal', color: C.text, x: M, width: CW, gap: 1.5 }, o || {});
    font(p.weight, p.size, p.color);
    const lines = wrap(text, p.width, p.size);
    const lh = lineH(p.size);
    for (const line of lines) {
      ensure(lh);
      font(p.weight, p.size, p.color);
      doc.text(line, p.x, y + lh * 0.75);
      y += lh;
    }
    y += p.gap;
  }

  function heading(num, text) {
    ensure(22);
    y += 3;
    if (num != null) {
      doc.setFillColor(C.accentSoft);
      doc.roundedRect(M, y, 7, 7, 1.5, 1.5, 'F');
      font('bold', 10, C.accent);
      doc.text(String(num), M + 3.5, y + 5, { align: 'center' });
    }
    font('bold', 13, C.text);
    doc.text(clean(text), M + (num != null ? 10 : 0), y + 5.4);
    y += 11;
  }

  function pill(text, x, yy, color, size) {
    const s = size || 9;
    font('bold', s, '#ffffff');
    const w = doc.getTextWidth(clean(text)) + 6;
    doc.setFillColor(color);
    doc.roundedRect(x, yy, w, lineH(s) + 2.2, 2.6, 2.6, 'F');
    doc.text(clean(text), x + 3, yy + lineH(s) * 0.75 + 1.1);
    return w;
  }

  function arcPoints(cx, cy, r, a0, a1, steps) {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      pts.push([cx + r * Math.cos(a), cy - r * Math.sin(a)]);
    }
    return pts;
  }

  function polyline(pts, color, width, cap) {
    if (pts.length < 2) return;
    doc.setDrawColor(color);
    doc.setLineWidth(width);
    doc.setLineCap(cap || 'butt');
    const deltas = [];
    for (let i = 1; i < pts.length; i++) deltas.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
    doc.lines(deltas, pts[0][0], pts[0][1], [1, 1], 'S', false);
    doc.setLineCap('butt');
    doc.setLineWidth(0.2);
  }

  /** Tabela simples com quebra de página e cabeçalho repetido. */
  function table(cols, rows, o) {
    const t = Object.assign({ size: 8.5, headSize: 7.5, pad: 2 }, o || {});
    const lh = lineH(t.size);
    const drawHead = () => {
      ensure(10);
      doc.setFillColor(C.soft);
      doc.rect(M, y, CW, 7, 'F');
      font('semibold', t.headSize, C.muted);
      let x = M;
      for (const c of cols) {
        doc.text(clean(c.title.toUpperCase()), x + t.pad, y + 4.7);
        x += c.w;
      }
      y += 7;
    };
    drawHead();
    for (const row of rows) {
      const cells = cols.map((c, i) => {
        const cell = row[i];
        const spec = typeof cell === 'object' && cell !== null && !Array.isArray(cell) ? cell : { text: cell };
        const lines = spec.chip != null ? [String(spec.chip)] : wrap(spec.text == null ? '' : String(spec.text), c.w - 2 * t.pad, t.size).slice(0, 45);
        const sub = spec.sub ? wrap(spec.sub, c.w - 2 * t.pad, t.size - 1).slice(0, 30) : [];
        return Object.assign({}, spec, { lines, sub });
      });
      const h = Math.max(...cells.map((c) => c.lines.length * lh + c.sub.length * lineH(t.size - 1))) + 2 * t.pad + 0.5;
      if (y + h > BOTTOM) {
        newPage();
        drawHead();
      }
      if (row.highlight) {
        doc.setFillColor(row.highlight);
        doc.rect(M, y, CW, h, 'F');
      }
      let x = M;
      cells.forEach((cell, i) => {
        const c = cols[i];
        let yy = y + t.pad;
        if (cell.chip != null) {
          doc.setFillColor(cell.color || C.accent);
          doc.roundedRect(x + t.pad, yy - 0.2, 9, lh + 1, 1.5, 1.5, 'F');
          font('bold', t.size, '#ffffff');
          doc.text(String(cell.chip), x + t.pad + 4.5, yy + lh * 0.72 + 0.3, { align: 'center' });
        } else {
          font(cell.weight || c.weight || 'normal', t.size, cell.color || c.color || C.text);
          for (const line of cell.lines) {
            doc.text(line, x + t.pad, yy + lh * 0.75);
            yy += lh;
          }
          if (cell.sub.length) {
            font('normal', t.size - 1, C.muted);
            for (const line of cell.sub) {
              doc.text(line, x + t.pad, yy + lineH(t.size - 1) * 0.75);
              yy += lineH(t.size - 1);
            }
          }
        }
        x += c.w;
      });
      y += h;
      doc.setDrawColor(C.border);
      doc.setLineWidth(0.2);
      doc.line(M, y, PAGE_W - M, y);
    }
    y += 3;
  }

  function bulletList(items, color, empty) {
    if (!items || !items.length) {
      para(empty || 'Nada identificado.', { color: C.muted, size: 9.5 });
      return;
    }
    for (const it of items) {
      const text = (it.at != null ? `[${hms(it.at)}] ` : '') + it.text;
      font('normal', 9.5, C.text);
      const lines = wrap(text, CW - 6, 9.5);
      const lh = lineH(9.5);
      ensure(lines.length * lh + 2);
      doc.setFillColor(color);
      doc.rect(M, y + 0.6, 1.1, lines.length * lh, 'F');
      font('normal', 9.5, C.text);
      for (const line of lines) {
        doc.text(line, M + 4, y + lh * 0.75);
        y += lh;
      }
      y += 2;
    }
    y += 1;
  }

  // -------------------------------------------------------------- capa

  doc.setFillColor(C.navy);
  doc.rect(0, 0, PAGE_W, 58, 'F');
  font('bold', 10, '#9db8ff');
  doc.text('MEETSCORE', M, 16);
  font('normal', 9, '#c9d4ee');
  doc.text(clean(`Relatório de auditoria da reunião · ${model.fullName}`), M, 22);
  font('bold', 20, '#ffffff');
  const titleLines = wrap(title, CW, 20).slice(0, 2);
  doc.text(titleLines, M, 32);
  font('normal', 9.5, '#c9d4ee');
  const metaLine = [
    new Date(meeting.startedAt).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' }),
    `Duração ${hms(data.durationSec)}`,
    data.consultant ? `Consultor: ${data.consultant}` : null,
    `Sala ${meeting.code}`,
  ]
    .filter(Boolean)
    .join('   ·   ');
  doc.text(clean(metaLine), M, 32 + titleLines.length * 8 + 2);
  font('normal', 8, '#9db8ff');
  doc.text(clean(`Participantes: ${data.participants.join(', ')}`).slice(0, 140), M, 52);
  y = 68;

  // Nota final (medidor) + classificação
  const gx = M + 30;
  const gy = y + 30;
  const gr = 24;
  polyline(arcPoints(gx, gy, gr, Math.PI, 0, 60), C.border, 6, 'round');
  const frac = Math.max(0, Math.min(1, (audit.final_score || 0) / 10));
  if (frac > 0) polyline(arcPoints(gx, gy, gr, Math.PI, Math.PI * (1 - frac), Math.max(2, Math.round(60 * frac))), audit.color, 6, 'round');
  font('bold', 22, C.text);
  doc.text(fmtScore(audit.final_score), gx, gy - 4, { align: 'center' });
  font('normal', 7.5, C.muted);
  doc.text('Nota final (0 a 10)', gx, gy + 2, { align: 'center' });

  const hx = M + 66;
  const hw = CW - 66;
  font('semibold', 8, C.muted);
  doc.text(clean(`MODELO DE DIAGNÓSTICO · ${model.code}`), hx, y + 4);
  pill(audit.classification, hx, y + 7, audit.color, 10.5);
  let hy = y + 19;
  font('bold', 9, C.text);
  doc.text('Diagnóstico', hx, hy);
  hy += 4;
  font('normal', 9, C.text);
  for (const line of wrap(audit.diagnosis, hw, 9)) {
    doc.text(line, hx, hy);
    hy += lineH(9);
  }
  hy += 2;
  font('bold', 9, C.text);
  doc.text('Ação de coaching', hx, hy);
  hy += 4;
  font('normal', 9, C.text);
  for (const line of wrap(audit.coaching_action, hw, 9)) {
    doc.text(line, hx, hy);
    hy += lineH(9);
  }
  font('normal', 7.5, C.muted);
  doc.text(clean(analysis.source === 'ai' ? 'Auditoria realizada por IA' : 'Estimativa automática por palavras-chave'), gx, gy + 12, { align: 'center' });
  y = Math.max(gy + 18, hy + 4);

  // KPIs
  const talk = (analysis.conduction && analysis.conduction.talk) || (analysis.metrics && analysis.metrics.talk) || {};
  const kpis = [
    [hms(data.durationSec), `Duração (esperado ~${model.expectedMinutes} min)`],
    [`${audit.stages.filter((s) => s.score >= 4).length}/${audit.stages.length}`, 'Etapas executadas (nota 4+)'],
    [talk.consultantPct != null ? `${talk.consultantPct}%` : '—', 'Tempo de fala do consultor'],
    [String(audit.alerts.filter((a) => a.triggered).length), 'Alertas críticos acionados'],
  ];
  const kw = (CW - 9) / 4;
  doc.setLineWidth(0.25);
  kpis.forEach(([v, l], i) => {
    const x = M + i * (kw + 3);
    doc.setFillColor(C.soft);
    doc.setDrawColor(C.border);
    doc.roundedRect(x, y, kw, 17, 2.5, 2.5, 'FD');
    font('bold', 13, C.text);
    doc.text(clean(v), x + 4, y + 8);
    font('normal', 7, C.muted);
    doc.text(wrap(l, kw - 8, 7).slice(0, 2), x + 4, y + 12.5);
  });
  y += 24;

  // Gráfico de barras das etapas
  heading(null, 'Notas por etapa');
  const labelW = 62;
  const barW = CW - labelW - 12;
  const rowH = 6.4;
  ensure(audit.stages.length * rowH + 8);
  [0, 2, 4, 6, 8, 10].forEach((v) => {
    const x = M + labelW + (barW * v) / 10;
    doc.setDrawColor('#eef1f6');
    doc.setLineWidth(0.2);
    doc.line(x, y - 1, x, y + audit.stages.length * rowH);
    font('normal', 6.5, C.muted);
    doc.text(String(v), x, y + audit.stages.length * rowH + 3.2, { align: 'center' });
  });
  audit.stages.forEach((s, i) => {
    const yy = y + i * rowH;
    font('normal', 8, C.text);
    const label = clean(`${s.id}. ${s.name}`);
    const fitted = doc.splitTextToSize(label, labelW - 3)[0];
    doc.text(fitted === label ? label : fitted.replace(/\s*\S*$/, '') + '…', M + labelW - 3, yy + 4, { align: 'right' });
    doc.setFillColor('#f1f4f9');
    doc.roundedRect(M + labelW, yy + 1, barW, 4, 1.2, 1.2, 'F');
    doc.setFillColor(scoreColor(s.score));
    doc.roundedRect(M + labelW, yy + 1, Math.max(1.2, (barW * s.score) / 10), 4, 1.2, 1.2, 'F');
    font('bold', 8, C.text);
    doc.text(String(s.score), M + labelW + (barW * s.score) / 10 + 2, yy + 4.2);
  });
  y += audit.stages.length * rowH + 8;

  // ------------------------------------------------------ auditoria (tabela)

  heading(null, `Auditoria das etapas — ${model.name}`);
  table(
    [
      { title: '#', w: 8, weight: 'bold' },
      { title: 'Etapa', w: 36, weight: 'semibold' },
      { title: 'Peso', w: 11 },
      { title: 'Nota', w: 12 },
      { title: 'Pond.', w: 12 },
      { title: 'Justificativa e evidências', w: 79 },
      { title: 'Revisar', w: 20 },
    ],
    audit.stages.map((s) => [
      s.id,
      s.name,
      pct(s.weight),
      { chip: s.score, color: scoreColor(s.score) },
      fmtScore(s.weighted),
      {
        text: s.justification,
        sub: (s.evidence || []).map((e) => `${e.at != null ? `[${hms(e.at)}] ` : ''}“${e.quote}”`).join('\n'),
      },
      { text: s.review_at != null ? hms(s.review_at) : '—', color: C.accent, weight: 'semibold' },
    ])
  );
  ensure(10);
  doc.setFillColor(C.accentSoft);
  doc.roundedRect(M, y, CW, 9, 2, 2, 'F');
  font('bold', 10, C.text);
  doc.text(clean(`Nota Final (soma de nota × peso): ${fmtScore(audit.final_score)}`), M + 3, y + 6);
  pill(audit.classification, PAGE_W - M - 3 - (doc.getTextWidth(clean(audit.classification)) + 6) * 1.05, y + 1.6, audit.color, 8.5);
  y += 14;

  // ---------------------------------------------------------------- alertas

  heading(null, 'Regras de ouro — alertas críticos');
  for (const al of audit.alerts) {
    const def = model.alerts.find((d) => d.code === al.code) || {};
    const body = al.triggered
      ? [`${al.at != null ? `[${hms(al.at)}] ` : ''}${al.message || def.trigger || ''}`, al.evidence ? `“${al.evidence}”` : '', def.tip ? `Como corrigir: ${def.tip}` : '']
          .filter(Boolean)
          .join('\n')
      : def.trigger || '';
    font('normal', 8.5, C.text);
    const lines = wrap(body, CW - 12, 8.5);
    const h = 8 + lines.length * lineH(8.5) + 2;
    ensure(h + 2);
    doc.setFillColor(al.triggered ? '#fdf1f0' : '#fafbfd');
    doc.setDrawColor(al.triggered ? '#f6c3bf' : C.border);
    doc.roundedRect(M, y, CW, h, 2, 2, 'FD');
    doc.setFillColor(al.triggered ? C.bad : C.ok);
    doc.circle(M + 4, y + 4.6, 1.2, 'F');
    font('bold', 9, C.text);
    doc.text(clean(`${al.code} — ${al.name}`), M + 7.5, y + 5.6);
    font('bold', 7.5, al.triggered ? C.bad : C.ok);
    doc.text(al.triggered ? 'ACIONADO' : 'Não acionado', PAGE_W - M - 3, y + 5.6, { align: 'right' });
    font('normal', 8.5, al.triggered ? C.text : C.muted);
    let yy = y + 8;
    for (const line of lines) {
      doc.text(line, M + 7.5, yy + lineH(8.5) * 0.75);
      yy += lineH(8.5);
    }
    y += h + 2.5;
  }

  // ------------------------------------------------- modelo de diagnóstico

  heading(null, `Modelo de Diagnóstico — ${model.code}`);
  table(
    [
      { title: 'Faixa', w: 22 },
      { title: 'Classificação', w: 40, weight: 'semibold' },
      { title: 'Diagnóstico', w: 62 },
      { title: 'Ação de coaching', w: 54 },
    ],
    model.bands.map((b, i) => {
      const row = [
        `${fmtScore(b.min)} a ${i === 0 ? '10,00' : fmtScore(model.bands[i - 1].min - 0.01)}`,
        { text: b.label, color: b.color, weight: 'bold' },
        b.diagnosis,
        b.action,
      ];
      if (b.label === audit.classification) row.highlight = '#fff7e0';
      return row;
    })
  );

  // --------------------------------------------------------------- insights

  newPage();
  heading(0, 'Resumo executivo');
  para(ins.executive_summary || '—', { size: 10.5 });
  heading(1, 'Pontos positivos');
  bulletList(ins.positives, C.ok);
  heading(2, 'Pontos de atenção');
  bulletList(ins.attention, C.warn);
  heading(3, 'Pontos de melhoria');
  bulletList(ins.improvements, '#7c4dff');

  heading(4, 'SPIN Selling');
  const spin = ins.spin || {};
  const keys = ['S', 'P', 'I', 'N'];
  ensure(42);
  const chartH = 30;
  const colW = 22;
  const baseY = y + chartH;
  keys.forEach((k, i) => {
    const it = spin[k] || { score: 0, label: k };
    const x = M + 4 + i * (colW + 6);
    const bh = Math.max(0.6, ((it.score || 0) / 10) * (chartH - 4));
    doc.setFillColor(scoreColor(it.score || 0));
    doc.roundedRect(x, baseY - bh, colW, bh, 1.2, 1.2, 'F');
    font('bold', 9, C.text);
    doc.text(String(it.score || 0), x + colW / 2, baseY - bh - 1.5, { align: 'center' });
    font('semibold', 7.5, C.text);
    doc.text(clean(`${it.label || k} (${k})`), x + colW / 2, baseY + 4, { align: 'center' });
  });
  const sx = M + 4 + keys.length * (colW + 6) + 2;
  let sy = y;
  for (const k of keys) {
    const it = spin[k];
    if (!it) continue;
    font('bold', 8.5, C.text);
    doc.text(clean(`${it.label} — ${it.score}/10`), sx, sy + 3);
    sy += 4.2;
    font('normal', 7.8, C.muted);
    for (const line of wrap(it.comment || '', PAGE_W - M - sx, 7.8).slice(0, 3)) {
      doc.text(line, sx, sy + 2.6);
      sy += lineH(7.8);
    }
    sy += 1.4;
  }
  y = Math.max(baseY + 8, sy + 2);
  if (spin.overall_comment) para(spin.overall_comment, { size: 9, color: C.muted });

  heading(5, 'BANT');
  const statusLabel = { identificado: 'Identificado', parcial: 'Parcial', nao_identificado: 'Não identificado' };
  const statusColor = { identificado: C.ok, parcial: C.warn, nao_identificado: C.bad };
  table(
    [
      { title: 'Critério', w: 42, weight: 'semibold' },
      { title: 'Status', w: 30 },
      { title: 'O que foi identificado', w: 106 },
    ],
    ['budget', 'authority', 'need', 'timeline']
      .map((k) => ins.bant && ins.bant[k])
      .filter(Boolean)
      .map((b) => {
        const ev = (b.evidence || [])[0];
        const at = b.at != null ? b.at : ev && ev.at;
        return [
          b.label,
          { text: statusLabel[b.status] || b.status, color: statusColor[b.status] || C.text, weight: 'bold' },
          { text: (at != null ? `[${hms(at)}] ` : '') + (b.detail || ''), sub: ev ? `“${ev.quote}”` : '' },
        ];
      })
  );

  heading(6, 'Vícios de linguagem (correção)');
  if (ins.language_habits && ins.language_habits.length) {
    table(
      [
        { title: 'Expressão', w: 30, weight: 'bold' },
        { title: 'Ocorr.', w: 16 },
        { title: 'Exemplo', w: 62 },
        { title: 'Como corrigir', w: 70 },
      ],
      ins.language_habits.map((h) => [
        h.expression,
        `${h.count}×`,
        { text: h.example ? `${h.example.at != null ? `[${hms(h.example.at)}] ` : ''}“${h.example.quote}”` : '—', color: C.muted },
        h.correction,
      ])
    );
  } else para('Nenhum vício de linguagem relevante identificado.', { color: C.muted, size: 9.5 });

  heading(7, 'Palavras-chave');
  const kwd = ins.keywords || {};
  const kwText = (terms, themes) => {
    const parts = [];
    if (themes && themes.length) parts.push(`Temas: ${themes.join(' · ')}`);
    if (terms && terms.length) parts.push(`Mais frequentes: ${terms.map((t) => `${t.term} (${t.count})`).join(' · ')}`);
    return parts.join('\n') || 'Sem dados suficientes.';
  };
  table(
    [
      { title: 'Quem', w: 40, weight: 'semibold' },
      { title: 'Palavras-chave', w: 138 },
    ],
    [
      [`Consultor${data.consultant ? `\n${data.consultant}` : ''}`, kwText(kwd.consultant, kwd.consultant_themes)],
      ['Lead / cliente', kwText(kwd.lead, kwd.lead_themes)],
    ]
  );

  heading(8, 'Plano de ação (acordos)');
  if (ins.action_plan && ins.action_plan.length) {
    table(
      [
        { title: 'Acordo / próximo passo', w: 98 },
        { title: 'Responsável', w: 34 },
        { title: 'Prazo', w: 28 },
        { title: 'Momento', w: 18 },
      ],
      ins.action_plan.map((p) => [p.action, p.owner || '—', p.deadline || '—', { text: p.at != null ? hms(p.at) : '—', color: C.accent }])
    );
  } else para('Nenhum acordo explícito identificado.', { color: C.muted, size: 9.5 });

  // ------------------------------------------------------- tempo de fala

  if (talk && talk.bySpeaker && Object.keys(talk.bySpeaker).length) {
    heading(null, 'Distribuição do tempo de fala');
    ensure(48);
    const items = Object.entries(talk.bySpeaker).sort((a, b) => b[1] - a[1]);
    const total = items.reduce((n, [, v]) => n + v, 0) || 1;
    const cx = M + 22;
    const cy = y + 20;
    let a0 = Math.PI / 2;
    polyline(arcPoints(cx, cy, 15, 0, Math.PI * 2, 90), '#eef1f6', 8);
    items.forEach(([, v], i) => {
      const sweep = (v / total) * Math.PI * 2;
      polyline(arcPoints(cx, cy, 15, a0, a0 - sweep, Math.max(2, Math.round(90 * (v / total)))), TALK_COLORS[i % TALK_COLORS.length], 8);
      a0 -= sweep;
    });
    font('bold', 11, C.text);
    doc.text(talk.consultantPct != null ? `${talk.consultantPct}%` : '—', cx, cy + 1, { align: 'center' });
    font('normal', 6.5, C.muted);
    doc.text('consultor', cx, cy + 4.5, { align: 'center' });
    let ly = y + 4;
    items.slice(0, 8).forEach(([name, v], i) => {
      doc.setFillColor(TALK_COLORS[i % TALK_COLORS.length]);
      doc.roundedRect(M + 50, ly, 3.2, 3.2, 0.8, 0.8, 'F');
      font('semibold', 9, C.text);
      doc.text(clean(name), M + 56, ly + 2.8);
      font('normal', 9, C.muted);
      doc.text(`${Math.round((v / total) * 100)}% · ${hms(v)}`, PAGE_W - M, ly + 2.8, { align: 'right' });
      ly += 5.5;
    });
    y = Math.max(cy + 22, ly + 4);
  }

  // ------------------------------------------------------------ anotações

  if (data.notes && data.notes.trim()) {
    heading(null, 'Anotações');
    para(data.notes.trim(), { size: 9.5 });
  }

  // -------------------------------------------------------------- capturas

  if (data.shots && data.shots.length) {
    newPage();
    heading(null, `Capturas de tela (${data.shots.length})`);
    const colWImg = (CW - 6) / 2;
    let col = 0;
    let rowMax = 0;
    for (let i = 0; i < data.shots.length; i++) {
      const s = data.shots[i];
      const ratio = s.width && s.height ? s.height / s.width : 9 / 16;
      const h = Math.min(colWImg * ratio, 90);
      const w = h / ratio;
      if (col === 0) ensure(h + 8);
      const x = M + col * (colWImg + 6);
      try {
        doc.addImage(s.dataUrl, 'JPEG', x, y, w, h, undefined, 'FAST');
      } catch (_) {
        doc.setFillColor(C.soft);
        doc.rect(x, y, w, h, 'F');
      }
      doc.setDrawColor(C.border);
      doc.rect(x, y, w, h, 'S');
      font('normal', 8, C.muted);
      doc.text(`Captura ${i + 1} · ${hms(s.at)}`, x, y + h + 4);
      rowMax = Math.max(rowMax, h + 8);
      col += 1;
      if (col === 2) {
        col = 0;
        y += rowMax;
        rowMax = 0;
      }
    }
    if (col) y += rowMax;
  }

  // ----------------------------------------------------------- transcrição

  newPage();
  heading(null, `Transcrição completa (${data.entries.length} falas)`);
  for (const e of data.entries) {
    const consultant = data.isConsultant(e.speaker);
    font('normal', 8.8, C.text);
    const lines = wrap(e.text, CW - 22, 8.8);
    const lh = lineH(8.8);
    ensure(4.5 + lines.length * lh + 1.5);
    font('semibold', 7.5, C.muted);
    doc.text(hms(e.at) + (e.isStarred ? ' ★' : ''), M, y + 3.4);
    font('bold', 8.8, consultant ? C.accent : '#0b8043');
    doc.text(clean(e.speaker), M + 22, y + 3.4);
    y += 4.6;
    font('normal', 8.8, C.text);
    for (const line of lines) {
      doc.text(line, M + 22, y + lh * 0.75);
      y += lh;
    }
    y += 1.6;
  }

  // ------------------------------------------------------------- rodapés

  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    font('normal', 7.5, C.muted);
    doc.text(clean(`Gerado pelo MeetScore em ${new Date(data.generatedAt).toLocaleString('pt-BR')}`), M, PAGE_H - 9);
    doc.text(`Página ${i} de ${total}`, PAGE_W - M, PAGE_H - 9, { align: 'right' });
  }

  doc.setProperties({ title: clean(`MeetScore — ${title}`), subject: 'Relatório de auditoria da reunião', creator: 'MeetScore' });
  return doc.output('blob');
}
