/**
 * MeetScore — exportação da transcrição (JSON estruturado, TXT e Markdown).
 *
 * Entrada comum ("meeting snapshot"):
 *   { code, title, startedAt, endedAt, updatedAt,
 *     entries: [{ speaker, startedAt, text, isStarred }] }
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const utils = MS.utils || (typeof require === 'function' ? require('./utils.js') : null);
  const { formatDuration, formatClock, formatDate, toLocalISO, resolveSpeaker, normalizeSpaces } = utils;

  /** Fim efetivo da reunião para cálculo de duração. */
  function meetingEnd(meeting, now) {
    if (meeting.endedAt) return meeting.endedAt;
    if (meeting.live) return now || Date.now();
    const lastEntry = meeting.entries && meeting.entries[meeting.entries.length - 1];
    return Math.max(meeting.updatedAt || 0, (lastEntry && lastEntry.updatedAt) || 0) || now || Date.now();
  }

  /** Entradas ordenadas, com falante resolvido e tempos calculados. */
  function normalizedEntries(meeting, selfName) {
    const start = meeting.startedAt;
    return (meeting.entries || [])
      .filter((e) => e && normalizeSpaces(e.text))
      .slice()
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((e) => {
        const elapsed = Math.max(0, Math.floor((e.startedAt - start) / 1000));
        return {
          speaker: resolveSpeaker(e.speaker, selfName),
          elapsed,
          startTime: formatDuration(elapsed),
          clock: formatClock(e.startedAt),
          text: normalizeSpaces(e.text),
          isStarred: !!e.isStarred,
        };
      });
  }

  function participantsOf(entries) {
    const seen = new Set();
    for (const e of entries) seen.add(e.speaker);
    return Array.from(seen);
  }

  /**
   * JSON exatamente no formato combinado para o motor de avaliação (Fase 2).
   * `start_time` é o tempo DECORRIDO desde o início da reunião (HH:MM:SS),
   * coerente com `elapsed_seconds`; o horário de relógio de cada fala é
   * `meeting_metadata.date` + `elapsed_seconds`.
   */
  function toStructuredJSON(meeting, opts) {
    const o = opts || {};
    const entries = normalizedEntries(meeting, o.selfName);
    const end = meetingEnd(meeting, o.now);
    return {
      meeting_metadata: {
        date: toLocalISO(meeting.startedAt),
        duration_seconds: Math.max(0, Math.round((end - meeting.startedAt) / 1000)),
        participants: participantsOf(entries),
      },
      transcript: entries.map((e) => ({
        speaker: e.speaker,
        start_time: e.startTime,
        elapsed_seconds: e.elapsed,
        text: e.text,
        is_starred: e.isStarred,
      })),
    };
  }

  function headerInfo(meeting, opts) {
    const o = opts || {};
    const entries = normalizedEntries(meeting, o.selfName);
    const end = meetingEnd(meeting, o.now);
    return {
      entries,
      title: normalizeSpaces(meeting.title) || meeting.code || 'Reunião',
      code: meeting.code || '',
      date: `${formatDate(meeting.startedAt).split('-').reverse().join('/')} ${formatClock(meeting.startedAt)}`,
      duration: formatDuration((end - meeting.startedAt) / 1000),
      participants: participantsOf(entries),
      starred: entries.filter((e) => e.isStarred),
    };
  }

  /** Texto puro: uma fala por parágrafo, "[decorrido | relógio] Nome: texto". */
  function toPlainText(meeting, opts) {
    const h = headerInfo(meeting, opts);
    const lines = [
      'MeetScore — Transcrição da reunião',
      `Reunião: ${h.title}${h.code && h.code !== h.title ? ` (${h.code})` : ''}`,
      `Data: ${h.date}`,
      `Duração: ${h.duration}`,
      `Participantes: ${h.participants.join(', ') || '—'}`,
      `Momentos-chave: ${h.starred.length}`,
      '',
    ];
    for (const e of h.entries) {
      lines.push(`[${e.startTime} | ${e.clock}] ${e.isStarred ? '★ ' : ''}${e.speaker}: ${e.text}`);
      lines.push('');
    }
    const notes = normalizeNotes(meeting.notes);
    if (notes) lines.push('', '— Anotações —', '', notes, '');
    return lines.join('\n').trimEnd() + '\n';
  }

  /** Anotações da reunião (texto livre), sem espaços sobrando nas pontas. */
  function normalizeNotes(notes) {
    return String(notes || '').replace(/\r\n/g, '\n').trim();
  }

  function mdEscape(text) {
    return String(text).replace(/([\\`*_<>|[\]])/g, '\\$1');
  }

  function excerpt(text, max) {
    const t = normalizeSpaces(text);
    return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
  }

  function toMarkdown(meeting, opts) {
    const h = headerInfo(meeting, opts);
    const out = [
      `# Transcrição — ${mdEscape(h.title)}`,
      '',
      '| Campo | Valor |',
      '| --- | --- |',
      `| Reunião | ${mdEscape(h.code || h.title)} |`,
      `| Data | ${h.date} |`,
      `| Duração | ${h.duration} |`,
      `| Participantes | ${mdEscape(h.participants.join(', ') || '—')} |`,
      `| Falas | ${h.entries.length} |`,
      '',
    ];
    if (h.starred.length) {
      out.push('## ⭐ Momentos-chave', '');
      for (const e of h.starred) {
        out.push(`- **[${e.startTime}]** ${mdEscape(e.speaker)} — “${mdEscape(excerpt(e.text, 160))}”`);
      }
      out.push('');
    }
    out.push('## Transcrição', '');
    for (const e of h.entries) {
      out.push(
        `**[${e.startTime}]** ${e.isStarred ? '⭐ ' : ''}**${mdEscape(e.speaker)}:** ${mdEscape(e.text)}`,
        ''
      );
    }
    const notes = normalizeNotes(meeting.notes);
    if (notes) {
      out.push('## 📝 Anotações', '');
      for (const line of notes.split('\n')) out.push(line.trim() ? `> ${mdEscape(line)}` : '>');
      out.push('');
    }
    return out.join('\n').trimEnd() + '\n';
  }

  /** "MeetScore_abc-defg-hij_2026-12-04_14h30.json" */
  function fileName(meeting, ext) {
    const d = new Date(meeting.startedAt);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
    const code = String(meeting.code || 'reuniao').replace(/[^a-z0-9-]+/gi, '_');
    return `MeetScore_${code}_${formatDate(meeting.startedAt)}_${hhmm}.${ext}`;
  }

  const FORMATS = {
    txt: { mime: 'text/plain;charset=utf-8', build: (m, o) => toPlainText(m, o) },
    md: { mime: 'text/markdown;charset=utf-8', build: (m, o) => toMarkdown(m, o) },
    json: {
      mime: 'application/json;charset=utf-8',
      build: (m, o) => JSON.stringify(toStructuredJSON(m, o), null, 2) + '\n',
    },
  };

  /** Gera { content, mime, filename } para o formato pedido. */
  function render(meeting, format, opts) {
    const f = FORMATS[format];
    if (!f) throw new Error(`Formato desconhecido: ${format}`);
    return { content: f.build(meeting, opts), mime: f.mime, filename: fileName(meeting, format) };
  }

  /** Dispara o download no navegador (content script ou popup). */
  function download(meeting, format, opts) {
    const { content, mime, filename } = render(meeting, format, opts);
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return filename;
  }

  /** Copia texto para a área de transferência, com fallback para execCommand. */
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      /* cai no fallback abaixo */
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0;';
    (document.body || document.documentElement).appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  const api = { toStructuredJSON, toPlainText, toMarkdown, fileName, render, download, copyText };
  MS.exporters = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
