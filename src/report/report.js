/**
 * MeetScore — página de relatório da reunião.
 *
 * Mostra a auditoria (nota por etapa, justificativa, evidências com tempo,
 * alertas, Nota Final e classificação pelo Modelo de Diagnóstico), os insights
 * 0–8, a distribuição de fala, as anotações, as capturas de tela e a
 * transcrição. Gera o PDF, o pacote .zip e prepara o envio por e-mail.
 *
 * Análise: "Analisar com IA" usa a chave da API configurada nas Opções;
 * "Avaliação automática" é uma estimativa local por palavras-chave (sem envio
 * de dados). A Nota Final é sempre calculada localmente pelos pesos do modelo.
 */
import { buildPdf } from './pdf.js';

const MS = globalThis.MeetScore;
const { utils, exporters, storage, auditModels, insights, zip, shotsDb } = MS;
const { formatDuration, formatClock, resolveSpeaker, normalizeSpaces } = utils;

// ------------------------------------------------------------------ helpers

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : String(c));
  }
  return node;
}

const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, ...children) {
  const node = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) node.setAttribute(k, v);
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

const fmtScore = (n) => (Number.isFinite(n) ? n.toFixed(2).replace('.', ',') : '—');
const fmtInt = (n) => (Number.isFinite(n) ? String(Math.round(n)) : '—');
const pct = (n) => `${Math.round(n * 100)}%`;

/** Cor da nota de uma etapa (mesmas faixas da rubrica). */
function scoreColor(score) {
  if (score >= 9) return '#1e8e3e';
  if (score >= 7) return '#1a73e8';
  if (score >= 4) return '#e37400';
  return '#d93025';
}

let toastTimer = null;
function toast(msg, ms) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms || 3200);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename, style: 'display:none' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// -------------------------------------------------------------------- estado

const state = {
  id: '',
  meeting: null,
  settings: null,
  secrets: null,
  notes: '',
  analysis: null,
  shots: [],
  shotUrls: new Map(),
  modelId: 'v1',
  consultant: '',
  entries: [],
  durationSec: 0,
  busy: false,
  abort: null,
  error: '',
};

function selfName() {
  return (state.meeting && state.meeting.selfName) || (state.settings && state.settings.selfName) || '';
}

function computeEntries(meeting) {
  const self = selfName();
  return (meeting.entries || [])
    .filter((e) => e && normalizeSpaces(e.text))
    .slice()
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((e) => ({
      ...e,
      speaker: resolveSpeaker(e.speaker, self),
      text: normalizeSpaces(e.text),
      at: Math.max(0, Math.floor((e.startedAt - meeting.startedAt) / 1000)),
    }));
}

function meetingEndMs(m) {
  if (m.endedAt) return m.endedAt;
  const last = m.entries && m.entries[m.entries.length - 1];
  return Math.max(m.updatedAt || 0, (last && (last.updatedAt || last.startedAt)) || 0) || m.startedAt;
}

function participants() {
  const seen = [];
  for (const e of state.entries) if (!seen.includes(e.speaker)) seen.push(e.speaker);
  return seen;
}

function isConsultant(name) {
  return !!state.consultant && name === state.consultant;
}

function currentModel() {
  return auditModels.getModel(state.modelId);
}

function exportMeeting() {
  return Object.assign({}, state.meeting, { notes: state.notes });
}

function exportOpts() {
  return { selfName: selfName(), now: meetingEndMs(state.meeting) };
}

// ---------------------------------------------------------------- análises

function heuristicAnalysis() {
  return insights.buildHeuristicAnalysis(state.entries, {
    modelId: state.modelId,
    meetingStartedAt: state.meeting.startedAt,
    isConsultant,
    consultantName: state.consultant,
    durationSec: state.durationSec,
    overrides: state.meeting.overrides || {},
  });
}

async function persistAnalysis(analysis) {
  analysis.created_at = Date.now();
  analysis.meeting_id = state.id;
  state.analysis = analysis;
  await storage.saveAnalysis(state.id, analysis);
}

async function runHeuristic(silent) {
  if (!state.entries.length) {
    toast('Ainda não há falas para avaliar.');
    return;
  }
  await persistAnalysis(heuristicAnalysis());
  state.error = '';
  render();
  if (!silent) toast('Avaliação automática atualizada.');
}

async function runAi() {
  if (state.busy) return;
  if (!state.entries.length) {
    toast('Ainda não há falas para avaliar.');
    return;
  }
  state.secrets = await storage.getSecrets();
  if (!state.secrets.anthropicApiKey) {
    toast('Configure a chave da API da Anthropic nas Opções.');
    chrome.runtime.openOptionsPage();
    return;
  }
  const local = heuristicAnalysis();
  const model = currentModel();
  const ctx = {
    apiKey: state.secrets.anthropicApiKey,
    effort: state.secrets.effort || 'high',
    model,
    title: state.meeting.title || state.meeting.code,
    date: new Date(state.meeting.startedAt).toLocaleString('pt-BR'),
    durationSec: state.durationSec,
    consultant: state.consultant,
    participants: participants(),
    entries: state.entries.map((e) => ({ speaker: e.speaker, at: e.at, text: e.text })),
    isConsultant,
    notes: state.notes,
    local: {
      language_habits: local.insights.language_habits,
      talk: local.conduction.talk,
      keywords: local.insights.keywords,
      metrics: local.metrics,
      conduction: local.conduction,
    },
  };
  state.busy = true;
  state.error = '';
  state.abort = new AbortController();
  state.progress = 0;
  render();
  let ai;
  try {
    ai = await import('./ai.js');
    const analysis = await ai.runAiAnalysis(ctx, {
      signal: state.abort.signal,
      onProgress: ({ chars }) => {
        state.progress = chars;
        const p = document.getElementById('aiProgressText');
        if (p) p.textContent = `Recebendo a análise… ${Math.round(chars / 100) / 10} mil caracteres`;
      },
    });
    // Insights locais que a IA não recalcula (contagens) entram como complemento.
    if (!analysis.insights.language_habits.length) analysis.insights.language_habits = local.insights.language_habits;
    await persistAnalysis(analysis);
    toast('Análise da IA concluída e salva.');
  } catch (err) {
    state.error = ai ? ai.describeError(err) : String((err && err.message) || err);
  } finally {
    state.busy = false;
    state.abort = null;
    render();
  }
}

async function changeModelOrConsultant(patch) {
  const prev = { modelId: state.modelId, consultant: state.consultant };
  if (state.analysis && state.analysis.source === 'ai') {
    const ok = confirm('A análise atual foi feita pela IA. Mudar o modelo ou o consultor refaz a avaliação automática e descarta a análise da IA. Continuar?');
    if (!ok) {
      render();
      return;
    }
  }
  Object.assign(state, patch);
  if (prev.modelId !== state.modelId || prev.consultant !== state.consultant) await runHeuristic(true);
}

// ------------------------------------------------------------------ gráficos

function gaugeSvg(score, color) {
  const cx = 110;
  const cy = 112;
  const r = 86;
  const frac = Math.max(0, Math.min(1, (score || 0) / 10));
  const arc = (from, to) => {
    const a0 = Math.PI * (1 - from);
    const a1 = Math.PI * (1 - to);
    const x0 = cx + r * Math.cos(a0);
    const y0 = cy - r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy - r * Math.sin(a1);
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  return svg(
    'svg',
    { class: 'gauge', viewBox: '0 0 220 150', role: 'img', 'aria-label': `Nota final ${fmtScore(score)} de 10` },
    svg('path', { d: arc(0, 1), fill: 'none', stroke: '#e4e8f0', 'stroke-width': 18, 'stroke-linecap': 'round' }),
    frac > 0 ? svg('path', { d: arc(0, Math.max(0.005, frac)), fill: 'none', stroke: color, 'stroke-width': 18, 'stroke-linecap': 'round' }) : null,
    svg('text', { x: cx, y: cy - 14, 'text-anchor': 'middle', 'font-size': 38, 'font-weight': 700, fill: '#172033' }, fmtScore(score)),
    svg('text', { x: cx, y: cy + 10, 'text-anchor': 'middle', 'font-size': 12, fill: '#5d6b82' }, 'Nota final (0 a 10)'),
    svg('text', { x: 24, y: 140, 'text-anchor': 'middle', 'font-size': 11, fill: '#5d6b82' }, '0'),
    svg('text', { x: 196, y: 140, 'text-anchor': 'middle', 'font-size': 11, fill: '#5d6b82' }, '10')
  );
}

function stageBarsSvg(stages) {
  const rowH = 30;
  const labelW = 230;
  const barW = 560;
  const width = labelW + barW + 60;
  const height = stages.length * rowH + 28;
  const x0 = labelW;
  const scale = (v) => (v / 10) * barW;
  const grid = [0, 2, 4, 6, 8, 10].map((v) =>
    svg(
      'g',
      null,
      svg('line', { x1: x0 + scale(v), x2: x0 + scale(v), y1: 4, y2: height - 22, stroke: '#eef1f6' }),
      svg('text', { x: x0 + scale(v), y: height - 6, 'text-anchor': 'middle', 'font-size': 11, fill: '#5d6b82' }, v)
    )
  );
  const rows = stages.map((s, i) => {
    const y = i * rowH + 6;
    const label = `${s.id}. ${s.name}`;
    return svg(
      'g',
      null,
      svg('title', null, `${label}: ${s.score}/10 (peso ${pct(s.weight)})`),
      svg('text', { x: labelW - 10, y: y + 15, 'text-anchor': 'end', 'font-size': 12, fill: '#172033' }, label.length > 36 ? label.slice(0, 35) + '…' : label),
      svg('rect', { x: x0, y: y + 3, width: barW, height: 16, rx: 5, fill: '#f1f4f9' }),
      svg('rect', { x: x0, y: y + 3, width: Math.max(2, scale(s.score)), height: 16, rx: 5, fill: scoreColor(s.score) }),
      svg('text', { x: x0 + scale(s.score) + 8, y: y + 15, 'font-size': 12, 'font-weight': 700, fill: '#172033' }, s.score)
    );
  });
  return svg('svg', { class: 'chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Notas por etapa' }, grid, rows);
}

const TALK_COLORS = ['#1a56db', '#0b8043', '#e37400', '#8e24aa', '#00838f', '#c2185b', '#5d6b82'];

function talkDonutSvg(talk) {
  const items = (talk && talk.bySpeaker ? Object.entries(talk.bySpeaker) : []).sort((a, b) => b[1] - a[1]);
  const total = items.reduce((n, [, v]) => n + v, 0);
  const size = 180;
  const r = 70;
  const c = size / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const arcs = items.map(([name, v], i) => {
    const len = total ? (v / total) * circ : 0;
    const node = svg('circle', {
      cx: c,
      cy: c,
      r,
      fill: 'none',
      stroke: TALK_COLORS[i % TALK_COLORS.length],
      'stroke-width': 26,
      'stroke-dasharray': `${len.toFixed(2)} ${(circ - len).toFixed(2)}`,
      'stroke-dashoffset': (-offset).toFixed(2),
      transform: `rotate(-90 ${c} ${c})`,
    });
    node.append(svg('title', null, `${name}: ${total ? Math.round((v / total) * 100) : 0}%`));
    offset += len;
    return node;
  });
  const chart = svg(
    'svg',
    { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': 'Distribuição do tempo de fala' },
    svg('circle', { cx: c, cy: c, r, fill: 'none', stroke: '#eef1f6', 'stroke-width': 26 }),
    arcs,
    svg('text', { x: c, y: c - 2, 'text-anchor': 'middle', 'font-size': 22, 'font-weight': 700, fill: '#172033' }, talk && talk.consultantPct != null ? `${talk.consultantPct}%` : '—'),
    svg('text', { x: c, y: c + 16, 'text-anchor': 'middle', 'font-size': 11, fill: '#5d6b82' }, 'consultor')
  );
  const legend = el(
    'ul',
    { class: 'points', style: 'flex:1' },
    items.map(([name, v], i) =>
      el(
        'li',
        { style: `border-left-color:${TALK_COLORS[i % TALK_COLORS.length]}` },
        el('b', null, name),
        ` — ${total ? Math.round((v / total) * 100) : 0}% (${formatDuration(Math.round(v))})`
      )
    )
  );
  return el('div', { style: 'display:flex;gap:24px;align-items:center;flex-wrap:wrap' }, chart, legend);
}

function spinBarsSvg(spin) {
  const keys = ['S', 'P', 'I', 'N'];
  const w = 420;
  const h = 170;
  const bw = 64;
  const gap = (w - keys.length * bw) / (keys.length + 1);
  return svg(
    'svg',
    { class: 'chart', viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': 'SPIN Selling' },
    [0, 5, 10].map((v) => svg('line', { x1: 0, x2: w, y1: 130 - v * 11, y2: 130 - v * 11, stroke: '#eef1f6' })),
    keys.map((k, i) => {
      const item = spin[k] || { score: 0, label: k };
      const x = gap + i * (bw + gap);
      const bh = Math.max(2, (item.score || 0) * 11);
      return svg(
        'g',
        null,
        svg('rect', { x, y: 130 - bh, width: bw, height: bh, rx: 6, fill: scoreColor(item.score || 0) }),
        svg('text', { x: x + bw / 2, y: 124 - bh, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: '#172033' }, item.score || 0),
        svg('text', { x: x + bw / 2, y: 150, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: '#172033' }, item.label || k),
        svg('text', { x: x + bw / 2, y: 165, 'text-anchor': 'middle', 'font-size': 11, fill: '#5d6b82' }, `(${k})`)
      );
    })
  );
}

// ------------------------------------------------------------------- render

function tsButton(at) {
  if (at == null || !Number.isFinite(at)) return null;
  return el('button', { class: 'ts', type: 'button', title: 'Ver na transcrição', onclick: () => jumpTo(at) }, formatDuration(at));
}

function jumpTo(at) {
  const lines = Array.from(document.querySelectorAll('.transcript .line'));
  if (!lines.length) return;
  let target = lines[0];
  for (const line of lines) {
    if (Number(line.dataset.at) <= at) target = line;
    else break;
  }
  const details = document.getElementById('transcriptDetails');
  if (details) details.open = true;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.add('flash');
  setTimeout(() => target.classList.remove('flash'), 2200);
}

function section(num, title, ...body) {
  return el('section', { class: 'card' }, el('h2', null, num != null ? el('span', { class: 'num' }, num) : null, title), body);
}

function pointsList(items, cls, empty) {
  if (!items || !items.length) return el('p', { class: 'muted' }, empty || 'Nada identificado.');
  return el('ul', { class: `points ${cls || ''}` }, items.map((p) => el('li', null, tsButton(p.at), p.text)));
}

function renderHeader() {
  const m = state.meeting;
  const model = currentModel();
  const a = state.analysis;
  const people = participants();
  const consultantOptions = people.includes(state.consultant) || !state.consultant ? people : [state.consultant].concat(people);
  const modelSel = el(
    'select',
    { id: 'modelSel', onchange: (e) => changeModelOrConsultant({ modelId: e.target.value }) },
    Object.values(auditModels.MODELS).map((mm) => el('option', { value: mm.id, selected: mm.id === state.modelId }, mm.name))
  );
  const consSel = el(
    'select',
    { id: 'consultantSel', onchange: (e) => changeModelOrConsultant({ consultant: e.target.value }) },
    el('option', { value: '', selected: !state.consultant }, '— Selecione —'),
    consultantOptions.map((p) => el('option', { value: p, selected: p === state.consultant }, p))
  );
  return el(
    'section',
    { class: 'card meeting-head' },
    el(
      'div',
      null,
      el('h1', null, m.title || m.code),
      el(
        'div',
        { class: 'meta' },
        el('span', null, 'Data: ', el('b', null, new Date(m.startedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))),
        el('span', null, 'Duração: ', el('b', null, formatDuration(state.durationSec))),
        el('span', null, 'Sala: ', el('b', null, m.code)),
        el('span', null, 'Falas: ', el('b', null, state.entries.length)),
        el('span', null, 'Participantes: ', el('b', null, people.join(', ') || '—'))
      ),
      el(
        'div',
        { class: 'meta' },
        !m.endedAt ? el('span', { class: 'badge live' }, 'Reunião em andamento') : null,
        a ? el('span', { class: `badge ${a.source === 'ai' ? 'ai' : ''}` }, a.source === 'ai' ? 'Auditoria por IA' : 'Avaliação automática (estimativa)') : null,
        a && a.created_at ? el('span', { class: 'small' }, `Avaliado em ${new Date(a.created_at).toLocaleString('pt-BR')}`) : null,
        m.noticeSent ? el('span', { class: 'badge' }, 'Aviso LGPD enviado no chat') : null
      )
    ),
    el(
      'div',
      { class: 'selectors' },
      el('label', null, 'Modelo de auditoria', modelSel),
      el('label', null, 'Consultor avaliado', consSel),
      el('span', { class: 'small muted', style: 'align-self:end' }, model.subtitle || '')
    )
  );
}

function renderBanners() {
  const out = [];
  if (state.busy) {
    out.push(
      el(
        'div',
        { class: 'banner info' },
        el('div', { class: 'progress' }, el('span')),
        el('div', { class: 'grow' }, el('b', null, 'Analisando a reunião com IA… '), el('span', { id: 'aiProgressText' }, 'Isso pode levar alguns minutos.')),
        el('button', { class: 'btn', type: 'button', onclick: () => state.abort && state.abort.abort() }, 'Cancelar')
      )
    );
  }
  if (state.error) {
    out.push(
      el(
        'div',
        { class: 'banner error' },
        el('div', { class: 'grow' }, el('b', null, 'Não foi possível concluir a análise com IA. '), state.error),
        el('button', { class: 'btn', type: 'button', onclick: () => chrome.runtime.openOptionsPage() }, 'Opções')
      )
    );
  }
  if (!state.busy && state.analysis && state.analysis.source !== 'ai') {
    const hasKey = state.secrets && state.secrets.anthropicApiKey;
    out.push(
      el(
        'div',
        { class: 'banner warn' },
        el(
          'div',
          { class: 'grow' },
          el('b', null, 'Estimativa automática. '),
          'As notas abaixo foram estimadas localmente por palavras-chave (máximo 8 por etapa). Para a auditoria completa com justificativas, use “Analisar com IA”.',
          hasKey ? null : ' É preciso cadastrar sua chave da API da Anthropic nas Opções.'
        ),
        el('button', { class: 'btn', type: 'button', onclick: hasKey ? runAi : () => chrome.runtime.openOptionsPage() }, hasKey ? 'Analisar com IA' : 'Cadastrar chave')
      )
    );
  }
  if (!state.entries.length) {
    out.push(el('div', { class: 'banner info' }, el('div', { class: 'grow' }, 'Esta reunião ainda não tem falas transcritas.')));
  }
  return out;
}

function renderHero() {
  const a = state.analysis;
  if (!a) return null;
  const model = currentModel();
  const audit = a.audit;
  const met = a.metrics || {};
  const talk = (a.conduction && a.conduction.talk) || met.talk || {};
  const doneCount = audit.stages.filter((s) => s.score >= 4).length;
  return el(
    'section',
    { class: 'card' },
    el(
      'div',
      { class: 'hero' },
      gaugeSvg(audit.final_score, audit.color),
      el(
        'div',
        null,
        el('div', { class: 'muted small' }, `${model.fullName} — Modelo de Diagnóstico`),
        el('div', { style: 'margin-top:6px' }, el('span', { class: 'class-pill', style: `background:${audit.color}` }, audit.classification)),
        el('p', null, el('b', null, 'Diagnóstico: '), audit.diagnosis),
        el('p', null, el('b', null, 'Ação de coaching: '), audit.coaching_action)
      )
    ),
    el(
      'div',
      { class: 'kpis' },
      kpi(formatDuration(state.durationSec), `Duração (esperado ~${model.expectedMinutes} min)`),
      kpi(`${doneCount}/${audit.stages.length}`, 'Etapas executadas (nota ≥ 4)'),
      kpi(talk.consultantPct != null ? `${talk.consultantPct}%` : '—', 'Tempo de fala do consultor'),
      kpi(`${audit.alerts.filter((x) => x.triggered).length}`, 'Alertas críticos acionados')
    )
  );
}

function kpi(v, l) {
  return el('div', { class: 'kpi' }, el('div', { class: 'v' }, v), el('div', { class: 'l' }, l));
}

const WHO_LABEL = { consultant: 'Conduzida pelo consultor', any: 'Consultor e cliente', lead: 'Fala do cliente' };

function renderAudit() {
  const a = state.analysis;
  if (!a) return null;
  const model = currentModel();
  const rows = a.audit.stages.map((s) => {
    const def = model.stages.find((x) => x.id === s.id) || {};
    return el(
      'tr',
      null,
      el('td', null, el('b', null, s.id)),
      el('td', null, el('div', null, el('b', null, s.name)), WHO_LABEL[def.who] ? el('div', { class: 'small muted' }, WHO_LABEL[def.who]) : null),
      el('td', null, pct(s.weight)),
      el('td', null, el('span', { class: 'score-chip', style: `background:${scoreColor(s.score)}` }, s.score)),
      el('td', null, fmtScore(s.weighted)),
      el(
        'td',
        null,
        el('div', null, s.justification),
        (s.evidence || []).map((ev) => el('div', { class: 'quote' }, tsButton(ev.at), `“${ev.quote}”`))
      ),
      el('td', null, tsButton(s.review_at) || el('span', { class: 'muted' }, '—'))
    );
  });
  const total = a.audit.stages.reduce((n, s) => n + s.weighted, 0);
  return section(
    null,
    `Auditoria das etapas — ${model.name}`,
    stageBarsSvg(a.audit.stages),
    el(
      'table',
      { class: 'stages-table' },
      el('thead', null, el('tr', null, ['#', 'Etapa', 'Peso', 'Nota', 'Ponderada', 'Justificativa e evidências', 'Revisar em'].map((h) => el('th', null, h)))),
      el('tbody', null, rows),
      el(
        'tfoot',
        null,
        el('tr', null, el('td', { colspan: 4 }, el('b', null, 'Nota Final (Σ nota × peso)')), el('td', null, el('b', null, fmtScore(total))), el('td', { colspan: 2 }, el('span', { class: 'class-pill', style: `background:${a.audit.color}` }, a.audit.classification)))
      )
    )
  );
}

function renderAlerts() {
  const a = state.analysis;
  if (!a) return null;
  const model = currentModel();
  return section(
    null,
    'Regras de ouro — alertas críticos',
    el(
      'div',
      { class: 'alerts' },
      a.audit.alerts.map((al) => {
        const def = model.alerts.find((d) => d.code === al.code) || {};
        return el(
          'div',
          { class: `alert ${al.triggered ? 'on' : ''}` },
          el('div', { class: 'alert-head' }, el('span', { class: 'dot' }), `${al.code} — ${al.name}`, el('span', { class: 'badge', style: 'margin-left:auto' }, al.triggered ? 'ACIONADO' : 'Não acionado')),
          al.triggered
            ? [
                el('div', { style: 'margin-top:6px' }, tsButton(al.at), al.message || def.trigger),
                al.evidence ? el('div', { class: 'quote' }, `“${al.evidence}”`) : null,
                def.impact ? el('div', { class: 'small', style: 'margin-top:6px' }, el('b', null, 'Impacto: '), def.impact) : null,
                def.tip ? el('div', { class: 'small' }, el('b', null, 'Como corrigir: '), def.tip) : null,
              ]
            : el('div', { class: 'small muted', style: 'margin-top:4px' }, def.trigger)
        );
      })
    )
  );
}

function renderDiagnosisModel() {
  const a = state.analysis;
  const model = currentModel();
  const current = a ? a.audit.classification : '';
  return section(
    null,
    `Modelo de Diagnóstico — ${model.code}`,
    el(
      'table',
      { class: 'simple' },
      el('thead', null, el('tr', null, ['Faixa de nota', 'Classificação', 'Diagnóstico', 'Ação de coaching'].map((h) => el('th', null, h)))),
      el(
        'tbody',
        null,
        model.bands.map((b, i) => {
          const max = i === 0 ? '10,00' : fmtScore(model.bands[i - 1].min - 0.01);
          const on = b.label === current;
          return el(
            'tr',
            { style: on ? `background:${b.color}14` : '' },
            el('td', null, `${fmtScore(b.min)} a ${max}`),
            el('td', null, el('span', { class: 'class-pill', style: `background:${b.color};font-size:12px;${on ? '' : 'opacity:.55'}` }, b.label)),
            el('td', null, b.diagnosis),
            el('td', null, b.action)
          );
        })
      )
    )
  );
}

function renderInsights() {
  const a = state.analysis;
  if (!a) return [];
  const ins = a.insights;
  const spin = ins.spin || {};
  const bant = ins.bant || {};
  const kw = ins.keywords || {};
  const bantKeys = ['budget', 'authority', 'need', 'timeline'];
  const statusLabel = { identificado: 'Identificado', parcial: 'Parcial', nao_identificado: 'Não identificado' };
  return [
    section(0, 'Resumo executivo', el('p', { class: 'summary' }, ins.executive_summary || '—')),
    el(
      'div',
      { class: 'grid3' },
      section(1, 'Pontos positivos', pointsList(ins.positives, 'good')),
      section(2, 'Pontos de atenção', pointsList(ins.attention, 'attention')),
      section(3, 'Pontos de melhoria', pointsList(ins.improvements, 'improve'))
    ),
    section(
      4,
      'SPIN Selling',
      el(
        'div',
        { class: 'grid2' },
        spinBarsSvg(spin),
        el(
          'div',
          null,
          ['S', 'P', 'I', 'N'].map((k) => {
            const it = spin[k];
            if (!it) return null;
            return el(
              'div',
              { style: 'margin-bottom:10px' },
              el('b', null, `${it.label} (${k}) — ${it.score}/10`),
              el('div', { class: 'small' }, it.comment),
              (it.examples || []).slice(0, 2).map((ex) => el('div', { class: 'quote small' }, tsButton(ex.at), `“${ex.quote}”`))
            );
          })
        )
      ),
      spin.overall_comment ? el('p', { class: 'muted', style: 'margin:12px 0 0' }, spin.overall_comment) : null
    ),
    section(
      5,
      'BANT',
      el(
        'div',
        { class: 'bant' },
        bantKeys.map((k) => {
          const b = bant[k];
          if (!b) return null;
          const evid = (b.evidence || [])[0];
          return el(
            'div',
            { class: 'item' },
            el('b', null, b.label),
            el('div', null, el('span', { class: `status ${b.status}` }, statusLabel[b.status] || b.status)),
            el('div', { class: 'small' }, tsButton(b.at != null ? b.at : evid && evid.at), b.detail),
            evid ? el('div', { class: 'quote small' }, `“${evid.quote}”`) : null
          );
        })
      )
    ),
    section(
      6,
      'Vícios de linguagem (correção)',
      ins.language_habits && ins.language_habits.length
        ? el(
            'table',
            { class: 'simple' },
            el('thead', null, el('tr', null, ['Expressão', 'Ocorrências', 'Exemplo', 'Como corrigir'].map((h) => el('th', null, h)))),
            el(
              'tbody',
              null,
              ins.language_habits.map((h) =>
                el(
                  'tr',
                  null,
                  el('td', null, el('b', null, h.expression)),
                  el('td', null, `${h.count}×`, h.per_minute != null ? el('div', { class: 'small muted' }, `${String(h.per_minute).replace('.', ',')}/min`) : null),
                  el('td', { class: 'quote' }, h.example ? [tsButton(h.example.at), `“${h.example.quote}”`] : '—'),
                  el('td', null, h.correction)
                )
              )
            )
          )
        : el('p', { class: 'muted' }, 'Nenhum vício de linguagem relevante identificado.')
    ),
    section(
      7,
      'Palavras-chave',
      el(
        'div',
        { class: 'grid2' },
        el(
          'div',
          null,
          el('h3', { style: 'margin-bottom:8px' }, `Consultor${state.consultant ? ` — ${state.consultant}` : ''}`),
          keywordChips(kw.consultant, kw.consultant_themes)
        ),
        el('div', null, el('h3', { style: 'margin-bottom:8px' }, 'Lead / cliente'), keywordChips(kw.lead, kw.lead_themes))
      )
    ),
    section(
      8,
      'Plano de ação (acordos)',
      ins.action_plan && ins.action_plan.length
        ? el(
            'table',
            { class: 'simple' },
            el('thead', null, el('tr', null, ['Acordo / próximo passo', 'Responsável', 'Prazo', 'Momento'].map((h) => el('th', null, h)))),
            el(
              'tbody',
              null,
              ins.action_plan.map((p) => el('tr', null, el('td', null, p.action), el('td', null, p.owner || '—'), el('td', null, p.deadline || '—'), el('td', null, tsButton(p.at) || '—')))
            )
          )
        : el('p', { class: 'muted' }, 'Nenhum acordo explícito identificado.')
    ),
  ];
}

function keywordChips(terms, themes) {
  const out = [];
  if (themes && themes.length) {
    out.push(el('div', { class: 'small muted', style: 'margin-bottom:4px' }, 'Temas'));
    out.push(el('div', { class: 'chips', style: 'margin-bottom:10px' }, themes.map((t) => el('span', { class: 'chip' }, t))));
  }
  if (terms && terms.length) {
    if (themes && themes.length) out.push(el('div', { class: 'small muted', style: 'margin-bottom:4px' }, 'Mais frequentes'));
    out.push(el('div', { class: 'chips' }, terms.map((t) => el('span', { class: 'chip' }, t.term, el('b', null, t.count)))));
  }
  return out.length ? out : el('p', { class: 'muted' }, 'Sem dados suficientes.');
}

function renderTalk() {
  const a = state.analysis;
  const talk = a && ((a.conduction && a.conduction.talk) || (a.metrics && a.metrics.talk));
  if (!talk || !talk.bySpeaker) return null;
  return section(null, 'Distribuição do tempo de fala', talkDonutSvg(talk));
}

let notesTimer = null;
function renderNotes() {
  const ta = el('textarea', {
    id: 'notes',
    placeholder: 'Anotações da reunião (salvas automaticamente e incluídas no PDF e no pacote).',
    oninput: (e) => {
      state.notes = e.target.value;
      const st = document.getElementById('notesStatus');
      if (st) st.textContent = 'Salvando…';
      clearTimeout(notesTimer);
      notesTimer = setTimeout(async () => {
        await storage.saveNotes(state.id, state.notes);
        const st2 = document.getElementById('notesStatus');
        if (st2) st2.textContent = 'Salvo';
      }, 600);
    },
  });
  ta.value = state.notes;
  return section(null, 'Anotações', ta, el('div', { id: 'notesStatus', class: 'small muted', style: 'margin-top:6px' }, ''));
}

function shotUrl(shot) {
  if (!state.shotUrls.has(shot.id)) state.shotUrls.set(shot.id, URL.createObjectURL(shot.blob));
  return state.shotUrls.get(shot.id);
}

function renderShots() {
  if (!state.shots.length) {
    return section(null, 'Capturas de tela', el('p', { class: 'muted' }, 'Nenhuma captura. Durante a reunião, use o botão de câmera do painel ou o atalho Alt+Shift+S.'));
  }
  return section(
    null,
    `Capturas de tela (${state.shots.length})`,
    el(
      'div',
      { class: 'shots' },
      state.shots.map((shot, i) =>
        el(
          'figure',
          { class: 'shot', style: 'margin:0' },
          el('img', { src: shotUrl(shot), alt: `Captura ${i + 1}`, onclick: () => window.open(shotUrl(shot), '_blank') }),
          el(
            'figcaption',
            { class: 'cap' },
            el('span', null, tsButton(shot.at), `Captura ${i + 1}`),
            el(
              'button',
              {
                type: 'button',
                onclick: async () => {
                  if (!confirm('Excluir esta captura?')) return;
                  await shotsDb.remove(shot.id);
                  state.shots = state.shots.filter((s) => s.id !== shot.id);
                  render();
                },
              },
              'Excluir'
            )
          )
        )
      )
    )
  );
}

function renderTranscript() {
  const lines = state.entries.map((e) =>
    el(
      'div',
      { class: `line ${e.isStarred ? 'star' : ''}`, 'data-at': e.at },
      el('span', { class: 'muted small' }, formatDuration(e.at), e.isStarred ? ' ★' : ''),
      el('div', null, el('span', { class: `who ${isConsultant(e.speaker) ? 'c' : 'l'}` }, e.speaker), el('span', { class: 'muted small' }, ` · ${formatClock(e.startedAt)}`), el('div', null, e.text))
    )
  );
  const details = el('details', { id: 'transcriptDetails', open: true }, el('summary', null, `Transcrição completa (${state.entries.length} falas)`), el('div', { class: 'transcript', style: 'margin-top:12px' }, lines));
  return el('section', { class: 'card' }, details);
}

function render() {
  const app = document.getElementById('app');
  const scroll = window.scrollY;
  const openDetails = document.getElementById('transcriptDetails');
  const wasOpen = openDetails ? openDetails.open : true;
  app.replaceChildren(
    ...[
      renderHeader(),
      ...renderBanners(),
      renderHero(),
      renderAudit(),
      renderAlerts(),
      renderDiagnosisModel(),
      ...renderInsights(),
      renderTalk(),
      renderNotes(),
      renderShots(),
      renderTranscript(),
    ].filter(Boolean)
  );
  const d = document.getElementById('transcriptDetails');
  if (d) d.open = wasOpen;
  window.scrollTo(0, scroll);
  document.getElementById('btnAnalyze').disabled = state.busy || !state.entries.length;
  document.getElementById('btnHeuristic').disabled = state.busy || !state.entries.length;
  document.title = `MeetScore — ${state.meeting.title || state.meeting.code}`;
}

// --------------------------------------------------------- PDF, ZIP, e-mail

let fontCache = null;
async function loadFonts() {
  if (fontCache) return fontCache;
  const read = async (file) => {
    const buf = await (await fetch(chrome.runtime.getURL(`vendor/fonts/${file}`))).arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const [regular, semibold, bold] = await Promise.all([read('Inter-Regular.ttf'), read('Inter-SemiBold.ttf'), read('Inter-Bold.ttf')]);
  fontCache = { regular, semibold, bold };
  return fontCache;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function baseName() {
  return exporters.fileName(state.meeting, 'x').replace(/\.x$/, '');
}

async function makePdf() {
  if (!state.analysis) await runHeuristic(true);
  const fonts = await loadFonts();
  const shots = [];
  for (const s of state.shots) shots.push({ at: s.at, width: s.width, height: s.height, dataUrl: await blobToDataUrl(s.blob) });
  const blob = buildPdf(
    {
      meeting: state.meeting,
      model: currentModel(),
      analysis: state.analysis,
      consultant: state.consultant,
      durationSec: state.durationSec,
      participants: participants(),
      entries: state.entries,
      isConsultant,
      notes: state.notes,
      shots,
      generatedAt: Date.now(),
    },
    { jsPDF: window.jspdf.jsPDF, fonts }
  );
  return { blob, filename: `${baseName().replace(/^MeetScore_/, 'MeetScore_Relatorio_')}.pdf` };
}

async function buildPackageFiles() {
  const pdf = await makePdf();
  const meeting = exportMeeting();
  const opts = exportOpts();
  const files = [{ name: pdf.filename, data: new Uint8Array(await pdf.blob.arrayBuffer()), mime: 'application/pdf' }];
  for (const fmt of ['txt', 'md', 'json']) {
    const r = exporters.render(meeting, fmt, opts);
    files.push({ name: r.filename, data: r.content, mime: r.mime });
  }
  files.push({
    name: `${baseName()}_analise.json`,
    data: JSON.stringify(state.analysis, null, 2) + '\n',
    mime: 'application/json',
  });
  if (state.notes.trim()) files.push({ name: `${baseName()}_anotacoes.txt`, data: state.notes.trim() + '\n', mime: 'text/plain' });
  state.shots.forEach((s, i) => {
    const ts = formatDuration(s.at).replace(/:/g, '-');
    files.push({ name: `capturas/captura-${String(i + 1).padStart(2, '0')}_${ts}.jpg`, blob: s.blob, mime: s.type || 'image/jpeg' });
  });
  for (const f of files) if (f.blob && !f.data) f.data = new Uint8Array(await f.blob.arrayBuffer());
  return files;
}

async function makeZip() {
  const files = await buildPackageFiles();
  const now = new Date();
  const bytes = zip.createZip(files.map((f) => ({ name: f.name, data: f.data, date: now })));
  return { blob: new Blob([bytes], { type: 'application/zip' }), filename: `${baseName()}_pacote.zip`, files };
}

async function withBusyButton(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try {
    return await fn();
  } catch (err) {
    console.error(err);
    toast(`Erro: ${(err && err.message) || err}`, 6000);
    return null;
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

function emailSummary(zipName) {
  const a = state.analysis;
  const m = state.meeting;
  const lines = [
    `Relatório MeetScore — ${m.title || m.code}`,
    `Data: ${new Date(m.startedAt).toLocaleString('pt-BR')} · Duração: ${formatDuration(state.durationSec)}`,
    state.consultant ? `Consultor: ${state.consultant}` : '',
  ];
  if (a) {
    lines.push(
      `Modelo: ${currentModel().fullName}`,
      `Nota Final: ${fmtScore(a.audit.final_score)} — ${a.audit.classification}`,
      `Avaliação: ${a.source === 'ai' ? 'auditoria por IA' : 'estimativa automática'}`,
      '',
      'Resumo executivo:',
      a.insights.executive_summary || '—'
    );
    if (a.insights.action_plan && a.insights.action_plan.length) {
      lines.push('', 'Plano de ação:');
      for (const p of a.insights.action_plan.slice(0, 6)) lines.push(`• ${p.action}${p.owner ? ` (${p.owner})` : ''}${p.deadline ? ` — ${p.deadline}` : ''}`);
    }
  }
  if (zipName) lines.push('', `Anexe o pacote completo baixado agora: ${zipName} (relatório PDF, transcrição TXT/MD/JSON, análise e capturas).`);
  return lines.filter((l) => l !== null).join('\n');
}

function emailSubject() {
  const a = state.analysis;
  return `MeetScore — ${state.meeting.title || state.meeting.code}${a ? ` — NF ${fmtScore(a.audit.final_score)}` : ''}`;
}

function setupEmailDialog() {
  const dialog = document.getElementById('emailDialog');
  const to = document.getElementById('emailTo');
  const status = document.getElementById('emailStatus');
  const shareBtn = document.getElementById('shareFiles');

  document.getElementById('btnEmail').addEventListener('click', () => {
    to.value = (state.settings && state.settings.reportEmail) || '';
    status.textContent = '';
    shareBtn.disabled = !(navigator.canShare && navigator.share);
    dialog.showModal();
  });

  to.addEventListener('change', async () => {
    const value = to.value.trim();
    if (value !== (state.settings.reportEmail || '')) {
      state.settings = await storage.saveSettings({ reportEmail: value });
    }
  });

  shareBtn.addEventListener('click', () =>
    withBusyButton(shareBtn, 'Preparando…', async () => {
      const pkg = await buildPackageFiles();
      const files = pkg
        .filter((f) => !f.name.endsWith('.md'))
        .map((f) => new File([f.data], f.name.replace(/^capturas\//, ''), { type: f.mime }));
      const data = { files, title: emailSubject(), text: emailSummary('') };
      if (!navigator.canShare(data)) {
        status.textContent = 'Este navegador não permite compartilhar esses arquivos. Use as outras opções.';
        return;
      }
      try {
        await navigator.share(data);
        status.textContent = 'Compartilhado.';
      } catch (err) {
        if (err && err.name !== 'AbortError') status.textContent = `Não foi possível compartilhar: ${err.message}`;
      }
    })
  );

  const sendVia = (kind) => async () => {
    const btn = document.getElementById(kind === 'gmail' ? 'openGmail' : 'openMailto');
    await withBusyButton(btn, 'Gerando pacote…', async () => {
      const z = await makeZip();
      downloadBlob(z.blob, z.filename);
      const recipients = to.value.trim();
      let body = emailSummary(z.filename);
      if (kind === 'gmail') {
        const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipients)}&su=${encodeURIComponent(emailSubject())}&body=${encodeURIComponent(body)}`;
        window.open(url, '_blank', 'noopener');
      } else {
        if (body.length > 1500) body = body.slice(0, 1500) + '…';
        const a = el('a', { href: `mailto:${encodeURIComponent(recipients).replace(/%40/g, '@').replace(/%2C/gi, ',')}?subject=${encodeURIComponent(emailSubject())}&body=${encodeURIComponent(body)}` });
        a.click();
      }
      status.textContent = `Pacote ${z.filename} baixado. Anexe-o à mensagem que abriu.`;
    });
  };
  document.getElementById('openGmail').addEventListener('click', sendVia('gmail'));
  document.getElementById('openMailto').addEventListener('click', sendVia('mailto'));
}

// ----------------------------------------------------------------- iniciar

async function init() {
  const params = new URLSearchParams(location.search);
  state.id = params.get('id') || '';
  state.settings = await storage.getSettings();
  state.secrets = await storage.getSecrets();
  if (!state.id) {
    const list = await storage.listMeetings();
    if (list[0]) state.id = list[0].id;
  }
  const meeting = state.id ? await storage.loadMeeting(state.id) : null;
  if (!meeting) {
    document.getElementById('app').replaceChildren(
      el('section', { class: 'card center' }, el('h2', null, 'Reunião não encontrada'), el('p', { class: 'muted' }, 'Ela pode ter sido excluída do histórico. Abra o relatório pelo popup do MeetScore.'))
    );
    for (const b of document.querySelectorAll('.toolbar .btn')) b.disabled = true;
    return;
  }
  state.meeting = meeting;
  state.entries = computeEntries(meeting);
  state.durationSec = Math.max(0, Math.floor((meetingEndMs(meeting) - meeting.startedAt) / 1000));
  state.notes = (await storage.loadNotes(state.id)) || '';
  state.analysis = await storage.loadAnalysis(state.id);
  try {
    state.shots = await shotsDb.listByMeeting(state.id);
  } catch (err) {
    console.warn('[MeetScore] capturas indisponíveis', err);
    state.shots = [];
  }
  state.modelId = (state.analysis && state.analysis.model_id) || meeting.modelId || state.settings.defaultModel || 'v1';
  const people = participants();
  const self = resolveSpeaker('Você', selfName());
  state.consultant =
    (state.analysis && state.analysis.consultant) ||
    meeting.consultantName ||
    state.settings.consultantName ||
    (people.includes(self) ? self : people.find((p) => utils.isSelfLabel(p)) || '');

  // Primeira abertura: estimativa automática para já haver nota e gráficos.
  if (!state.analysis && state.entries.length) await persistAnalysis(heuristicAnalysis());
  render();

  document.getElementById('btnAnalyze').addEventListener('click', runAi);
  document.getElementById('btnHeuristic').addEventListener('click', () => runHeuristic(false));
  const pdfBtn = document.getElementById('btnPdf');
  pdfBtn.addEventListener('click', () =>
    withBusyButton(pdfBtn, 'Gerando PDF…', async () => {
      const r = await makePdf();
      downloadBlob(r.blob, r.filename);
      toast(`PDF gerado: ${r.filename}`);
    })
  );
  const zipBtn = document.getElementById('btnZip');
  zipBtn.addEventListener('click', () =>
    withBusyButton(zipBtn, 'Gerando pacote…', async () => {
      const z = await makeZip();
      downloadBlob(z.blob, z.filename);
      toast(`Pacote gerado: ${z.filename}`);
    })
  );
  setupEmailDialog();

  // Atualiza quando a reunião (ainda ao vivo) ou as anotações mudarem em outra aba.
  chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== 'local') return;
    const mk = `ms_meeting:${state.id}`;
    const nk = storage.NOTES_PREFIX + state.id;
    if (changes[nk] && changes[nk].newValue && document.activeElement && document.activeElement.id !== 'notes') {
      state.notes = changes[nk].newValue.text || '';
      const ta = document.getElementById('notes');
      if (ta) ta.value = state.notes;
    }
    if (changes[mk] && changes[mk].newValue && !state.busy) {
      state.meeting = changes[mk].newValue;
      state.entries = computeEntries(state.meeting);
      state.durationSec = Math.max(0, Math.floor((meetingEndMs(state.meeting) - state.meeting.startedAt) / 1000));
      if (document.activeElement && document.activeElement.id === 'notes') return;
      render();
    }
  });

  window.MeetScoreReport = { state, makePdf, makeZip, runHeuristic, emailSummary };
}

init().catch((err) => {
  console.error(err);
  document.getElementById('app').replaceChildren(el('section', { class: 'card' }, el('h2', null, 'Erro ao abrir o relatório'), el('pre', null, String((err && err.stack) || err))));
});
