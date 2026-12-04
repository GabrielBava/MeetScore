/**
 * MeetScore — CSS do widget. Vive dentro do Shadow DOM: nada daqui vaza para o
 * Meet e nada do Meet afeta o widget.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});

  MS.overlayStyles = `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483000;
  top: 16px;
  left: 16px;
  color-scheme: dark;
  --bg: #1f2023;
  --surface: #2a2b2f;
  --surface-2: #34353a;
  --border: rgba(255, 255, 255, 0.09);
  --text: #e8eaed;
  --muted: #9aa0a6;
  --accent: #8ab4f8;
  --rec: #f28b82;
  --rec-strong: #ea4335;
  --warn: #fdd663;
  --star: #fbbc04;
  --radius: 14px;
  font-family: "Google Sans Text", "Google Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px;
  line-height: 1.45;
}
:host([hidden]) { display: none !important; }
*, *::before, *::after { box-sizing: border-box; }
button { font: inherit; color: inherit; }
svg { display: block; flex: none; }

.panel {
  width: 380px;
  max-width: calc(100vw - 24px);
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.3);
  /* clip (e não hidden): impede que o foco role o painel na horizontal. */
  overflow: clip;
}
.panel[hidden], .pill[hidden] { display: none; }

/* ---------- cabeçalho (alça de arrasto) ---------- */
.header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 6px 10px 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.header.dragging, .pill.dragging { cursor: grabbing; }
.brand { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; letter-spacing: 0.1px; flex: none; }
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  padding: 3px 9px 3px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}
.status span:last-child { overflow: hidden; text-overflow: ellipsis; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); flex: none; }
[data-phase="recording"] .status { color: var(--rec); background: rgba(242, 139, 130, 0.12); }
[data-phase="recording"] .dot { background: var(--rec-strong); animation: pulse 1.6s ease-out infinite; }
[data-phase="paused"] .status { color: var(--warn); background: rgba(253, 214, 99, 0.1); }
[data-phase="paused"] .dot { background: var(--warn); }
[data-phase="captions-off"] .status { color: var(--warn); background: rgba(253, 214, 99, 0.1); }
[data-phase="captions-off"] .dot { background: var(--warn); animation: blink 1.2s step-end infinite; }
@keyframes pulse {
  0% { box-shadow: 0 0 0 0 rgba(234, 67, 53, 0.7); }
  70% { box-shadow: 0 0 0 7px rgba(234, 67, 53, 0); }
  100% { box-shadow: 0 0 0 0 rgba(234, 67, 53, 0); }
}
@keyframes blink { 50% { opacity: 0.25; } }
.spacer { flex: 1; min-width: 0; }
.header-actions { display: flex; gap: 2px; flex: none; }
.icon-btn {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.icon-btn:hover { background: rgba(255, 255, 255, 0.08); color: var(--text); }
.icon-btn:focus-visible, .btn:focus-visible, .star-btn:focus-visible, .entry-star:focus-visible, .pill:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.icon-btn[aria-pressed="true"] { color: var(--warn); }

/* ---------- alerta de legendas ---------- */
.alert {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  margin: 10px 12px 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(253, 214, 99, 0.08);
  border: 1px solid rgba(253, 214, 99, 0.28);
  color: #fce8b2;
  font-size: 12.5px;
}
.alert[hidden] { display: none; }
.alert svg { color: var(--warn); margin-top: 1px; }
.alert-body { display: flex; flex-direction: column; gap: 8px; }
.alert-title { font-weight: 600; color: var(--warn); }
.alert .btn { align-self: flex-start; }

/* ---------- configurações ---------- */
.settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.settings[hidden] { display: none; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.field input[type="text"] {
  font: inherit;
  font-size: 13px;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 9px;
  outline: none;
}
.field input[type="text"]:focus { border-color: var(--accent); }
.check { display: flex; gap: 8px; align-items: center; font-size: 12.5px; color: var(--text); cursor: pointer; }
.check input { accent-color: var(--accent); margin: 0; }
.danger { color: var(--rec); }

/* ---------- feed ---------- */
.feed-wrap { position: relative; }
.feed {
  height: min(46vh, 420px);
  min-height: 140px;
  overflow-y: auto;
  padding: 8px 6px 8px 12px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 100%;
  min-height: 120px;
  padding: 0 24px;
  text-align: center;
  color: var(--muted);
  font-size: 12.5px;
}
.empty[hidden] { display: none; }
.entry {
  position: relative;
  padding: 7px 34px 7px 9px;
  margin: 0 0 2px;
  border-radius: 8px;
  border-left: 2px solid transparent;
  word-wrap: break-word;
}
.entry:hover { background: rgba(255, 255, 255, 0.04); }
.entry.starred { background: rgba(251, 188, 4, 0.08); border-left-color: var(--star); }
.time {
  font-family: "Roboto Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--muted);
  margin-right: 4px;
}
.speaker { font-weight: 600; color: hsl(var(--hue, 210), 75%, 74%); margin-right: 3px; }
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
  color: #0b1f3f;
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  cursor: pointer;
}
.jump[hidden] { display: none; }

/* ---------- rodapé ---------- */
.footer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.stats { display: flex; gap: 6px; flex-wrap: wrap; font-size: 11.5px; color: var(--muted); }
.stats .sep { opacity: 0.5; }
.stats .clock { font-family: "Roboto Mono", ui-monospace, Menlo, monospace; color: var(--text); }
.star-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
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
.star-btn:active { transform: translateY(1px); }
.star-btn:disabled { opacity: 0.45; cursor: default; filter: none; transform: none; }
.actions { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.btn:hover { background: #3d3e44; }
.btn:disabled { opacity: 0.45; cursor: default; }
.btn svg { color: var(--muted); }
.btn-primary { background: var(--accent); color: #0b1f3f; border-color: transparent; }
.btn-primary:hover { background: #a1c2fa; }
.btn-primary svg { color: inherit; }

/* ---------- modo minimizado ---------- */
.pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px 8px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--bg);
  color: var(--text);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  cursor: grab;
  user-select: none;
  touch-action: none;
  font-size: 12.5px;
}
.pill .clock { font-family: "Roboto Mono", ui-monospace, Menlo, monospace; color: var(--muted); }
.pill svg { color: var(--muted); }

/* ---------- toast ---------- */
.toast {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 8px);
  transform: translate(-50%, 4px);
  max-width: 320px;
  padding: 8px 14px;
  border-radius: 10px;
  background: #e8eaed;
  color: #202124;
  font-size: 12.5px;
  font-weight: 500;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.18s, transform 0.18s;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.toast.show { opacity: 1; transform: translate(-50%, 0); }
.toast.below { bottom: auto; top: calc(100% + 8px); }

@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; transition: none !important; }
}
`;
})(typeof globalThis !== 'undefined' ? globalThis : this);
