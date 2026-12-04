/**
 * MeetScore — modelo da transcrição (puro, sem DOM).
 *
 * Duas camadas:
 *   - Segmento: um bloco de legenda do Meet (um elemento do DOM). O texto é
 *     SUBSTITUÍDO a cada atualização (via mergeCaptionText), nunca anexado;
 *     é isso que evita uma linha nova a cada palavra.
 *   - Entrada (bloco de fala): o que é exibido e exportado. Agrupa segmentos
 *     consecutivos do mesmo participante enquanto ele não "terminar a fala"
 *     (pausa curta e bloco ainda não muito longo).
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const req = (p) => (typeof require === 'function' ? require(p) : null);
  const utils = MS.utils || req('./utils.js');
  const { mergeCaptionText } = MS.textMerge || req('./text-merge.js');
  const { normalizeSpaces, wordKey, tokenize, uid } = utils;

  const DEFAULTS = {
    /** Pausa máxima entre segmentos do mesmo falante para juntá-los. */
    mergeGapMs: 15000,
    /** Duração a partir da qual não juntamos mais segmentos no mesmo bloco. */
    maxEntryDurationMs: 120000,
    /** Segmentos recentes considerados ao detectar uma re-renderização do Meet. */
    dedupeLookback: 12,
    /** Texto inicial a partir do qual um bloco "novo" pode ser re-renderização. */
    dedupeMinChars: 24,
  };

  function keyOf(text) {
    return tokenize(text).map(wordKey).filter(Boolean).join(' ');
  }

  class TranscriptStore {
    /**
     * @param {object} opts
     * @param {number} opts.meetingStartedAt Epoch ms do início da reunião.
     * @param {(event: {type: string, entry?: object}) => void} [opts.onChange]
     */
    constructor(opts) {
      const o = Object.assign({}, DEFAULTS, opts || {});
      this.options = o;
      this.meetingStartedAt = o.meetingStartedAt || Date.now();
      this.onChange = o.onChange || (() => {});
      /** @type {Array<object>} entradas em ordem de início */
      this.entries = [];
      /** @type {Map<string, object>} segmentos vivos nesta sessão de página */
      this.segments = new Map();
      /** @type {Map<string, string>} id de elemento re-renderizado -> segmento original */
      this.aliases = new Map();
      this.recentSegments = [];
      this.pendingStar = false;
    }

    // ------------------------------------------------------------------ captura

    /**
     * Cria ou atualiza o segmento `segId` com o texto atual do DOM.
     * @returns {object|null} a entrada afetada.
     */
    upsertSegment(segId, { speaker, text, timestamp }) {
      const now = timestamp || Date.now();
      const domText = normalizeSpaces(text);
      const name = normalizeSpaces(speaker) || 'Participante';
      const realId = this.aliases.get(segId) || segId;
      let seg = this.segments.get(realId);

      if (!seg) {
        if (!domText) return null;
        const dup = this._findRerenderedSegment(name, domText);
        if (dup) {
          this.aliases.set(segId, dup.id);
          seg = dup;
        } else {
          return this._createSegment(segId, name, domText, now);
        }
      }

      if (domText === seg.lastDomText) return null; // nada mudou
      const merged = mergeCaptionText(seg.text, domText);
      seg.lastDomText = domText;
      if (merged === seg.text && name === seg.speaker) return null;

      seg.text = merged;
      seg.updatedAt = now;
      const entry = this._entryById(seg.entryId);
      if (!entry) return null;
      // O Meet às vezes troca o rótulo depois (ex.: nome carregado com atraso).
      if (name !== seg.speaker && entry.segmentIds.length === 1) {
        seg.speaker = name;
        entry.speaker = name;
      }
      this._refreshEntry(entry, now);
      this.onChange({ type: 'entry-updated', entry });
      return entry;
    }

    _createSegment(segId, speaker, text, now) {
      const seg = {
        id: segId,
        speaker,
        text,
        lastDomText: text,
        startedAt: now,
        updatedAt: now,
        entryId: null,
      };
      this.segments.set(segId, seg);
      this.recentSegments.push(seg);
      if (this.recentSegments.length > this.options.dedupeLookback) this.recentSegments.shift();

      const last = this.entries[this.entries.length - 1];
      const canMerge =
        last &&
        !last.locked &&
        last.speaker === speaker &&
        now - last.updatedAt <= this.options.mergeGapMs &&
        now - last.startedAt <= this.options.maxEntryDurationMs;

      if (canMerge) {
        seg.entryId = last.id;
        last.segmentIds.push(seg.id);
        this._refreshEntry(last, now);
        this.onChange({ type: 'entry-updated', entry: last });
        return last;
      }

      const entry = {
        id: uid('e'),
        speaker,
        startedAt: now,
        updatedAt: now,
        text,
        isStarred: this.pendingStar,
        segmentIds: [seg.id],
        locked: false,
      };
      this.pendingStar = false;
      seg.entryId = entry.id;
      this.entries.push(entry);
      this.onChange({ type: 'entry-added', entry });
      return entry;
    }

    /**
     * Quando o Meet recria a lista de legendas (ex.: legendas desligadas e
     * religadas, mudança de layout), surgem elementos novos já com texto longo
     * de uma fala que já capturamos. Blocos genuinamente novos começam curtos.
     */
    _findRerenderedSegment(speaker, text) {
      if (text.length < this.options.dedupeMinChars) return null;
      const k = keyOf(text);
      if (!k) return null;
      for (let i = this.recentSegments.length - 1; i >= 0; i--) {
        const seg = this.recentSegments[i];
        if (seg.speaker !== speaker) continue;
        const sk = keyOf(seg.text);
        if (sk === k || sk.endsWith(k) || sk.includes(k) || k.startsWith(sk)) return seg;
      }
      return null;
    }

    _refreshEntry(entry, now) {
      entry.text = entry.segmentIds
        .map((id) => (this.segments.get(id) || {}).text || '')
        .filter(Boolean)
        .join(' ');
      entry.updatedAt = Math.max(entry.updatedAt, now);
    }

    /** Impede que novos segmentos sejam anexados às entradas existentes. */
    sealEntries() {
      for (const e of this.entries) e.locked = true;
    }

    // ------------------------------------------------------------- marcações

    /**
     * Marca como momento-chave a fala em andamento (a atualizada por último).
     * Sem falas ainda, a próxima fala nascerá marcada.
     */
    starCurrent() {
      let target = null;
      for (const e of this.entries) {
        if (!target || e.updatedAt >= target.updatedAt) target = e;
      }
      if (!target) {
        this.pendingStar = true;
        this.onChange({ type: 'star-pending' });
        return null;
      }
      if (!target.isStarred) {
        target.isStarred = true;
        this.onChange({ type: 'entry-updated', entry: target });
      }
      return target;
    }

    toggleStar(entryId) {
      const entry = this._entryById(entryId);
      if (!entry) return null;
      entry.isStarred = !entry.isStarred;
      this.onChange({ type: 'entry-updated', entry });
      return entry;
    }

    // ------------------------------------------------------------- consultas

    _entryById(id) {
      for (let i = this.entries.length - 1; i >= 0; i--) {
        if (this.entries[i].id === id) return this.entries[i];
      }
      return null;
    }

    getEntries() {
      return this.entries;
    }

    elapsedSeconds(ms) {
      return Math.max(0, Math.floor((ms - this.meetingStartedAt) / 1000));
    }

    clear() {
      this.entries = [];
      this.segments.clear();
      this.aliases.clear();
      this.recentSegments = [];
      this.pendingStar = false;
      this.onChange({ type: 'cleared' });
    }

    // --------------------------------------------------------- persistência

    toJSON() {
      return this.entries.map((e) => ({
        id: e.id,
        speaker: e.speaker,
        startedAt: e.startedAt,
        updatedAt: e.updatedAt,
        text: e.text,
        isStarred: !!e.isStarred,
      }));
    }

    /** Restaura entradas salvas (após recarregar a aba). Ficam fechadas. */
    restore(savedEntries) {
      this.entries = (savedEntries || [])
        .filter((e) => e && e.text)
        .map((e) => ({
          id: e.id || uid('e'),
          speaker: e.speaker || 'Participante',
          startedAt: e.startedAt,
          updatedAt: e.updatedAt || e.startedAt,
          text: e.text,
          isStarred: !!e.isStarred,
          segmentIds: [],
          locked: true,
        }));
      this.onChange({ type: 'restored' });
    }
  }

  const api = { TranscriptStore, DEFAULTS };
  MS.transcript = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
