/**
 * MeetScore — CSS do painel lateral. Vive dentro do Shadow DOM: nada daqui vaza
 * para o Meet e nada do Meet afeta o painel.
 *
 * `MS.pageStyles` é a exceção: regras aplicadas à PÁGINA do Meet para abrir
 * espaço ao painel (o Meet encolhe em vez de ficar coberto) e, opcionalmente,
 * esconder a barra de legendas nativa sem desligá-la.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});

  MS.pageStyles = `
html.ms-docked { overflow: hidden !important; }
html.ms-docked > body {
  width: calc(100vw - var(--ms-dock-w, 0px)) !important;
  min-width: 0 !important;
  height: 100vh !important;
  overflow: hidden !important;
  /* Cria um bloco de contenção: até os elementos "position: fixed" do Meet
     passam a caber na área à esquerda do painel. */
  transform: translateZ(0) !important;
}
html.ms-hide-captions [data-ms-captions],
html.ms-hide-captions [data-ms-captions-frame] {
  position: fixed !important;
  top: 0 !important;
  left: -10000px !important;
  width: 640px !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
`;

  MS.overlayStyles = `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483000;
  top: 0;
  right: 0;
  bottom: 0;
  width: var(--w, 360px);
  color-scheme: dark;
  --bg: #1b1c1f;
  --surface: #232428;
  --surface-2: #2e2f34;
  --surface-3: #393a40;
  --border: rgba(255, 255, 255, 0.08);
  --text: #e8eaed;
  --muted: #9aa0a6;
  --accent: #8ab4f8;
  --accent-ink: #0b1f3f;
  --ok: #81c995;
  --rec: #f28b82;
  --rec-strong: #ea4335;
  --warn: #fdd663;
  --star: #fbbc04;
  font-family: "Google Sans Text", "Google Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px;
  line-height: 1.45;
}
:host([hidden]) { display: none !important; }
*, *::before, *::after { box-sizing: border-box; }
button, input, textarea, select { font: inherit; color: inherit; }
svg { display: block; flex: none; }
[hidden] { display: none !important; }

.panel, .rail {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--text);
  border-left: 1px solid var(--border);
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.35);
  overflow: clip;
}

/* ---------- cabeçalho ---------- */
.header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 10px 4px 10px 10px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  flex: none;
}
.brand { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; flex: none; }
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  padding: 3px 8px 3px 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}
.status .label { overflow: hidden; text-overflow: ellipsis; }
/* Gravando: só o ponto e o relógio. Nos demais estados: só o rótulo. */
[data-phase="recording"] .status .label { display: none; }
.panel:not([data-phase="recording"]) .status .clock { display: none; }
.status .clock { flex: none; font-family: "Roboto Mono", ui-monospace, Menlo, monospace; font-size: 11px; color: var(--text); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex: none; }
[data-phase="recording"] .status { color: var(--rec); background: rgba(242, 139, 130, 0.12); }
[data-phase="recording"] .dot { background: var(--rec-strong); animation: pulse 1.6s ease-out infinite; }
[data-phase="paused"] .status, [data-phase="captions-off"] .status { color: var(--warn); background: rgba(253, 214, 99, 0.1); }
[data-phase="paused"] .dot { background: var(--warn); }
[data-phase="captions-off"] .dot { background: var(--warn); animation: blink 1.2s step-end infinite; }
@keyframes pulse {
  0% { box-shadow: 0 0 0 0 rgba(234, 67, 53, 0.7); }
  70% { box-shadow: 0 0 0 7px rgba(234, 67, 53, 0); }
  100% { box-shadow: 0 0 0 0 rgba(234, 67, 53, 0); }
}
@keyframes blink { 50% { opacity: 0.25; } }
.spacer { flex: 1; min-width: 0; }
.header-actions { display: flex; gap: 1px; flex: none; }
.icon-btn {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.icon-btn:hover { background: rgba(255, 255, 255, 0.08); color: var(--text); }
.icon-btn:disabled { opacity: 0.4; cursor: default; background: transparent; }
.icon-btn[aria-pressed="true"] { color: var(--warn); }
.icon-btn.done { color: var(--ok); }
.icon-btn .badge {
  position: absolute;
  top: 2px;
  right: 1px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 9.5px;
  font-weight: 700;
  line-height: 14px;
  text-align: center;
}
:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

/* ---------- avisos ---------- */
.banners { display: flex; flex-direction: column; gap: 8px; padding: 0 12px; flex: none; }
.banners:not(:empty) { padding-top: 10px; }
.banner {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  border: 1px solid var(--border);
  background: var(--surface);
}
.banner.warn { background: rgba(253, 214, 99, 0.08); border-color: rgba(253, 214, 99, 0.28); color: #fce8b2; }
.banner.warn > svg { color: var(--warn); }
.banner.info > svg { color: var(--accent); }
.banner-body { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.banner-title { font-weight: 600; }
.banner.warn .banner-title { color: var(--warn); }
.banner-actions { display: flex; gap: 6px; flex-wrap: wrap; }

/* ---------- configurações ---------- */
.settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  flex: none;
}
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.input, .field input[type="text"] {
  font-size: 13px;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 9px;
  outline: none;
}
.input:focus, .field input[type="text"]:focus { border-color: var(--accent); }
.check { display: flex; gap: 8px; align-items: center; font-size: 12.5px; color: var(--text); cursor: pointer; }
.check input { accent-color: var(--accent); margin: 0; }
.row { display: flex; gap: 6px; flex-wrap: wrap; }
.danger { color: var(--rec); }

/* ---------- abas ---------- */
.tabs { display: flex; gap: 2px; padding: 8px 10px 0; border-bottom: 1px solid var(--border); flex: none; }
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px 9px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.tab:hover { color: var(--text); }
.tab[aria-selected="true"] { color: var(--accent); border-bottom-color: var(--accent); }
.tab .count {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--muted);
  font-size: 10.5px;
  line-height: 17px;
  text-align: center;
}
.tab .count.alert { background: var(--rec-strong); color: #fff; }
.views { position: relative; flex: 1; min-height: 0; }
.view { position: absolute; inset: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.18) transparent; }

/* ---------- transcrição ---------- */
.feed { padding: 8px 6px 12px 10px; }
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 220px;
  padding: 0 28px;
  text-align: center;
  color: var(--muted);
  font-size: 12.5px;
}
.entry {
  position: relative;
  display: flex;
  gap: 9px;
  padding: 7px 34px 7px 7px;
  margin: 0 0 2px;
  border-radius: 8px;
  border-left: 2px solid transparent;
  word-wrap: break-word;
}
.entry:hover { background: rgba(255, 255, 255, 0.04); }
.entry.starred { background: rgba(251, 188, 4, 0.08); border-left-color: var(--star); }
.avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  flex: none;
  object-fit: cover;
  background: hsl(var(--hue, 210), 45%, 32%);
  color: hsl(var(--hue, 210), 80%, 88%);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  margin-top: 1px;
}
.entry-body { min-width: 0; flex: 1; }
.meta { display: flex; gap: 6px; align-items: baseline; }
.time { font-family: "Roboto Mono", ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--muted); }
.speaker { font-weight: 600; color: hsl(var(--hue, 210), 75%, 74%); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.text { color: var(--text); }
.entry.live .text::after {
  content: "";
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-left: 5px;
  border-radius: 50%;
  background: var(--accent);
  vertical-align: middle;
  animation: blink 1s step-end infinite;
}
.entry-star {
  position: absolute;
  top: 5px;
  right: 4px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  opacity: 0;
}
.entry:hover .entry-star, .entry-star:focus-visible { opacity: 1; }
.entry-star:hover { background: rgba(255, 255, 255, 0.08); color: var(--star); }
.entry.starred .entry-star { opacity: 1; color: var(--star); }
.jump {
  position: absolute;
  left: 50%;
  bottom: 10px;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 12px 5px 9px;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  cursor: pointer;
}

/* ---------- condução ---------- */
.cond { display: flex; flex-direction: column; gap: 12px; padding: 12px; }
.seg { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 3px; border-radius: 10px; background: var(--surface); }
.seg button {
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.seg button[aria-pressed="true"] { background: var(--surface-3); color: var(--text); }
.progress-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
.progress-head strong { color: var(--text); }
.bar { height: 6px; border-radius: 3px; background: var(--surface-2); overflow: hidden; }
.bar > span { display: block; height: 100%; background: linear-gradient(90deg, #4f8ef7, #81c995); border-radius: 3px; transition: width 0.3s; }
.card { padding: 10px 12px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); }
.card-label { font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.6px; color: var(--muted); font-weight: 600; }
.card-title { font-weight: 600; margin-top: 2px; }
.card-tip { font-size: 12px; color: #c4c7c5; margin-top: 6px; }
.alerts { display: flex; flex-direction: column; gap: 8px; }
.alert-item { padding: 9px 11px; border-radius: 10px; border: 1px solid rgba(242, 139, 130, 0.35); background: rgba(234, 67, 53, 0.1); font-size: 12px; }
.alert-item.warning { border-color: rgba(253, 214, 99, 0.3); background: rgba(253, 214, 99, 0.07); }
.alert-head { display: flex; gap: 6px; align-items: center; font-weight: 600; color: var(--rec); }
.alert-item.warning .alert-head { color: var(--warn); }
.alert-msg { margin-top: 4px; color: var(--text); }
.alert-quote { margin-top: 4px; color: var(--muted); font-style: italic; }
.alert-tip { margin-top: 6px; color: #c4c7c5; }
.stages { display: flex; flex-direction: column; gap: 2px; }
.stage {
  display: grid;
  grid-template-columns: 22px 30px 1fr auto;
  align-items: center;
  gap: 6px;
  padding: 6px 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: var(--text);
}
.stage:hover { background: rgba(255, 255, 255, 0.05); }
.stage .mark { color: var(--muted); }
.stage.done .mark { color: var(--ok); }
.stage.manual .mark { color: var(--accent); }
.stage.current { background: rgba(138, 180, 248, 0.1); }
.stage.next { box-shadow: inset 0 0 0 1px rgba(138, 180, 248, 0.35); }
.stage .num { font-family: "Roboto Mono", ui-monospace, Menlo, monospace; font-size: 11px; color: var(--muted); }
.stage .name { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stage.done .name { color: #d2e3fc; }
.stage .when { font-family: "Roboto Mono", ui-monospace, Menlo, monospace; font-size: 11px; color: var(--muted); }
.stage .ooo { color: var(--warn); font-size: 10.5px; margin-left: 4px; }
.talk-labels { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); margin-top: 6px; }
.talk-bar { display: flex; height: 8px; border-radius: 4px; overflow: hidden; background: var(--surface-2); }
.talk-bar .c { background: #4f8ef7; }
.talk-bar .l { background: #81c995; }
.chips { display: flex; gap: 6px; flex-wrap: wrap; }
.chip { padding: 3px 9px; border-radius: 999px; background: var(--surface-2); font-size: 11.5px; color: var(--muted); }
.chip strong { color: var(--text); }
.hint { font-size: 11.5px; color: var(--muted); }
.section-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; color: var(--muted); font-weight: 600; margin-bottom: 6px; }

/* ---------- notas ---------- */
.notes { display: flex; flex-direction: column; gap: 8px; padding: 12px; height: 100%; }
.notes textarea {
  flex: 1;
  min-height: 160px;
  resize: none;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  line-height: 1.5;
  outline: none;
}
.notes textarea:focus { border-color: var(--accent); }
.notes-bar { display: flex; align-items: center; gap: 8px; }
.saved { margin-left: auto; font-size: 11.5px; color: var(--muted); }

/* ---------- rodapé ---------- */
.footer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
  background: var(--surface);
  flex: none;
}
.stats { display: flex; gap: 6px; flex-wrap: wrap; font-size: 11.5px; color: var(--muted); }
.stats .sep { opacity: 0.5; }
.star-row { display: flex; gap: 6px; }
.star-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 1;
  padding: 9px 12px;
  border: 0;
  border-radius: 10px;
  background: var(--star);
  color: #241a00;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
}
.star-btn:hover { filter: brightness(1.07); }
.star-btn:disabled { opacity: 0.45; cursor: default; filter: none; }
.actions { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.btn:hover { background: var(--surface-3); }
.btn:disabled { opacity: 0.45; cursor: default; }
.btn svg { color: var(--muted); }
.btn-primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; font-weight: 600; }
.btn-primary:hover { background: #a1c2fa; }
.btn-primary svg { color: inherit; }
.btn-ghost { background: transparent; }
.btn.square { padding: 7px 10px; }
.btn.wide { width: 100%; }

/* ---------- trilho (recolhido) ---------- */
.rail { align-items: center; gap: 6px; padding: 10px 0; }
.rail .dot { margin: 6px 0; }
.rail .clock-v { writing-mode: vertical-rl; transform: rotate(180deg); font-family: "Roboto Mono", ui-monospace, Menlo, monospace; font-size: 11px; color: var(--muted); }
.rail .alert-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--rec-strong); }
.rail .star-mini { color: var(--star); }

/* ---------- toast ---------- */
.toast {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 150px;
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 9px 12px;
  border-radius: 10px;
  background: #e8eaed;
  color: #202124;
  font-size: 12.5px;
  font-weight: 500;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
  opacity: 0;
  pointer-events: none;
  transform: translateY(4px);
  transition: opacity 0.18s, transform 0.18s;
  z-index: 5;
}
.toast.show { opacity: 1; transform: none; pointer-events: auto; }
.toast .msg { flex: 1; min-width: 0; }
.toast button { border: 0; background: transparent; color: #1a73e8; font-weight: 600; cursor: pointer; padding: 2px 4px; white-space: nowrap; }
:host(.rail-mode) .toast { left: auto; right: 60px; width: 300px; bottom: 16px; }

@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; transition: none !important; }
}
`;
})(typeof globalThis !== 'undefined' ? globalThis : this);
