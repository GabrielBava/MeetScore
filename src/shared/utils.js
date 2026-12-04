/**
 * MeetScore — utilitários compartilhados (content script, popup e testes Node).
 *
 * Todos os módulos de `src/shared` são scripts "clássicos" (sem bundler): no
 * navegador eles se registram em `globalThis.MeetScore`; no Node exportam via
 * `module.exports`, o que permite testá-los com `node --test` sem build.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});

  /** Rótulos que o Google Meet usa para o próprio usuário nas legendas. */
  const SELF_LABELS = new Set(['você', 'voce', 'you', 'vous', 'tú', 'tu', 'du', 'voi', 'jij', 'ty']);

  const pad2 = (n) => String(n).padStart(2, '0');

  /** 75 -> "00:01:15" (tempo decorrido; horas podem passar de 24). */
  function formatDuration(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${pad2(h)}:${pad2(m)}:${pad2(s % 60)}`;
  }

  /** Epoch ms -> "14:32:08" no fuso horário local. */
  function formatClock(ms) {
    const d = new Date(ms);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  /** Epoch ms -> "2026-12-04" (data local). */
  function formatDate(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  /** Epoch ms -> ISO-8601 com o offset local, ex.: "2026-12-04T14:30:00-03:00". */
  function toLocalISO(ms) {
    const d = new Date(ms);
    const offsetMin = -d.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMin);
    return (
      `${formatDate(ms)}T${formatClock(ms)}` +
      `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
    );
  }

  /** Colapsa espaços (inclui NBSP e quebras de linha) e apara as pontas. */
  function normalizeSpaces(text) {
    return String(text == null ? '' : text)
      .replace(/[\s ​]+/g, ' ')
      .trim();
  }

  /**
   * Chave de comparação de uma palavra: minúscula, sem acentos e sem
   * pontuação. "Amanhã," e "amanha" geram a mesma chave — o Meet corrige
   * pontuação e capitalização enquanto a pessoa fala.
   */
  function wordKey(word) {
    return String(word)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '');
  }

  function tokenize(text) {
    const clean = normalizeSpaces(text);
    return clean ? clean.split(' ') : [];
  }

  let idCounter = 0;
  /** Id curto e único dentro da sessão (não precisa ser criptográfico). */
  function uid(prefix) {
    idCounter += 1;
    return `${prefix || 'id'}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
  }

  function isSelfLabel(name) {
    return SELF_LABELS.has(normalizeSpaces(name).toLowerCase());
  }

  /** Substitui "Você"/"You" pelo nome configurado do usuário, quando houver. */
  function resolveSpeaker(rawName, selfName) {
    const name = normalizeSpaces(rawName) || 'Participante';
    const self = normalizeSpaces(selfName);
    return self && isSelfLabel(name) ? self : name;
  }

  /** Cor estável por participante (matiz derivado do nome). */
  function speakerHue(name) {
    let h = 0;
    const s = String(name);
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }

  /** "abc-defg-hij" a partir de /abc-defg-hij?authuser=0 (null fora de uma sala). */
  function meetingCodeFromPath(pathname) {
    const m = /^\/([a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4})(?:$|[/?#])/i.exec(String(pathname || ''));
    if (m) return m[1].toLowerCase();
    const lookup = /^\/lookup\/([^/?#]+)/i.exec(String(pathname || ''));
    return lookup ? `lookup-${lookup[1].toLowerCase()}` : null;
  }

  const utils = {
    SELF_LABELS,
    pad2,
    formatDuration,
    formatClock,
    formatDate,
    toLocalISO,
    normalizeSpaces,
    wordKey,
    tokenize,
    uid,
    isSelfLabel,
    resolveSpeaker,
    speakerHue,
    meetingCodeFromPath,
  };

  MS.utils = utils;
  if (typeof module === 'object' && module.exports) module.exports = utils;
})(typeof globalThis !== 'undefined' ? globalThis : this);
