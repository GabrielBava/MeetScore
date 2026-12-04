/**
 * MeetScore — análise de condução (pura, sem DOM).
 *
 * `analyzeConduction()` percorre as falas e detecta, por heurística de
 * palavras-chave, quando cada etapa do modelo V1/V2 foi executada, além dos
 * alertas críticos (Regras de Ouro), da divisão do tempo de fala e dos
 * indicadores SPIN. É recalculada a cada poucos segundos no painel ao vivo e
 * serve de base para a avaliação sem IA no relatório.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const req = (p) => (typeof require === 'function' ? require(p) : null);
  const models = MS.auditModels || req('./audit-models.js');
  const utils = MS.utils || req('./utils.js');
  const { foldText, findAll, getModel, CONTEMPLATION_PROMISE } = models;
  const { normalizeSpaces, tokenize } = utils;

  /** Trecho legível ao redor de `index` (texto já com espaços normalizados). */
  function snippet(text, index, max) {
    const len = max || 160;
    if (text.length <= len) return text;
    const start = Math.max(0, Math.min(index - Math.floor(len / 3), text.length - len));
    let out = text.slice(start, start + len).trim();
    if (start > 0) out = '…' + out.replace(/^\S*\s/, '');
    if (start + len < text.length) out = out.replace(/\s\S*$/, '') + '…';
    return out;
  }

  /** Duração estimada (s) de uma fala: o maior entre o tempo na tela e ~3 palavras/s. */
  function speechSeconds(entry) {
    const shown = Math.max(0, ((entry.updatedAt || entry.startedAt) - entry.startedAt) / 1000);
    const words = tokenize(entry.text).length;
    return Math.max(shown, words / 3);
  }

  /**
   * @param {Array<{id:string, speaker:string, startedAt:number, updatedAt:number, text:string}>} entries
   *   falas com o falante já resolvido (nome real).
   * @param {string} modelId 'v1' | 'v2'
   * @param {object} opts
   * @param {number} opts.meetingStartedAt
   * @param {(speaker:string)=>boolean} opts.isConsultant
   * @param {number} [opts.nowMs] momento atual (padrão: última fala)
   * @param {Object<string, boolean>} [opts.overrides] marcações manuais por etapa
   * @param {boolean} [opts.final] aplica também as regras de fim de reunião
   */
  function analyzeConduction(entries, modelId, opts) {
    const o = opts || {};
    const model = getModel(modelId);
    const start = o.meetingStartedAt || (entries[0] && entries[0].startedAt) || Date.now();
    const lastTs = entries.reduce((m, e) => Math.max(m, e.updatedAt || e.startedAt || 0), start);
    const nowMs = o.nowMs || lastTs;
    const elapsedNow = Math.max(0, Math.floor((nowMs - start) / 1000));
    const isConsultantFn = o.isConsultant || (() => false);
    const consultantKnown = entries.some((e) => isConsultantFn(e.speaker));

    const items = entries
      .filter((e) => e && e.text)
      .map((e, idx) => {
        const text = normalizeSpaces(e.text);
        const isC = consultantKnown ? isConsultantFn(e.speaker) : true;
        return {
          idx,
          entry: e,
          text,
          folded: foldText(text),
          at: Math.max(0, Math.floor((e.startedAt - start) / 1000)),
          isC,
          isLead: consultantKnown ? !isC : true,
          seconds: speechSeconds(e),
        };
      });

    // ---------------------------------------------------------------- etapas
    const states = model.stages.map((stage) => ({
      stage,
      detectedAt: null,
      strongAt: null,
      entryId: null,
      evidence: '',
      strong: new Set(),
      weak: new Set(),
      hits: 0,
      parts: stage.parts
        ? Object.fromEntries(Object.entries(stage.parts).map(([k, p]) => [k, { label: p.label, count: 0, firstAt: null }]))
        : null,
      pendingObjection: null,
    }));

    const markDetected = (st, item, index) => {
      if (st.detectedAt != null) return;
      st.detectedAt = item.at;
      st.entryId = item.entry.id;
      st.evidence = snippet(item.text, index);
    };

    for (const item of items) {
      for (const st of states) {
        const { stage } = st;
        if (stage.objection) {
          if (item.isLead && (!consultantKnown || !item.isC)) {
            const obj = findAll(item.folded, stage.objection.lead);
            if (obj.length) st.pendingObjection = { idx: item.idx, at: item.at, text: snippet(item.text, obj[0].index, 100) };
          }
          if (item.isC && st.pendingObjection && item.idx > st.pendingObjection.idx && item.idx - st.pendingObjection.idx <= 3) {
            const resp = findAll(item.folded, stage.objection.consultant);
            if (resp.length) {
              st.hits += 1;
              if (st.detectedAt == null) {
                markDetected(st, item, resp[0].index);
                st.evidence = `Cliente: “${st.pendingObjection.text}” → ${snippet(item.text, resp[0].index, 110)}`;
              }
              st.pendingObjection = null;
            }
          }
          continue;
        }
        if (stage.who === 'consultant' && !item.isC) continue;
        if (stage.windowMin && item.at > stage.windowMin * 60) continue;

        if (st.parts) {
          for (const [key, part] of Object.entries(stage.parts)) {
            const found = findAll(item.folded, part.patterns);
            if (!found.length) continue;
            const ps = st.parts[key];
            ps.count += found.length;
            st.hits += found.length;
            if (ps.firstAt == null) ps.firstAt = item.at;
            const done = Object.values(st.parts).filter((p) => p.count > 0).length;
            if (done >= (stage.minParts || 1)) markDetected(st, item, found[0].index);
          }
          continue;
        }

        const strong = findAll(item.folded, stage.strong);
        const weak = findAll(item.folded, stage.weak);
        if (!strong.length && !weak.length) continue;
        st.hits += strong.length + weak.length;
        strong.forEach((m) => st.strong.add(m.match));
        weak.forEach((m) => st.weak.add(m.match));
        if (strong.length && st.strongAt == null) st.strongAt = item.at;
        if (st.strong.size >= 1 || st.weak.size >= 2) {
          markDetected(st, item, (strong[0] || weak[0]).index);
        }
      }
    }

    const overrides = o.overrides || {};
    const stages = states.map((st, i) => {
      const manual = Object.prototype.hasOwnProperty.call(overrides, st.stage.id) ? !!overrides[st.stage.id] : null;
      const auto = st.detectedAt != null;
      return {
        id: st.stage.id,
        index: i,
        name: st.stage.name,
        short: st.stage.short || st.stage.name,
        weight: st.stage.weight,
        auto,
        manual,
        done: manual == null ? auto : manual,
        detectedAt: st.detectedAt,
        strongAt: st.strongAt,
        entryId: st.entryId,
        evidence: st.evidence,
        hits: st.hits,
        distinct: st.strong.size + st.weak.size + (st.parts ? Object.values(st.parts).filter((p) => p.count).length : 0),
        parts: st.parts,
        outOfOrder: false,
      };
    });
    // Fora de ordem: uma etapa posterior detectada antes de uma etapa anterior (a partir da etapa 2).
    for (const s of stages) {
      if (s.detectedAt == null || s.index < 2) continue;
      s.outOfOrder = stages.some((p) => p.index >= 2 && p.index < s.index && p.detectedAt != null && p.detectedAt > s.detectedAt);
    }

    const done = stages.filter((s) => s.done);
    let current = null;
    for (const s of stages) {
      if (s.detectedAt != null && (!current || s.detectedAt >= current.detectedAt)) current = s;
    }
    let next = null;
    if (current) next = stages.find((s) => s.index > current.index && !s.done) || null;
    if (!next) next = stages.find((s) => !s.done) || null;

    // ------------------------------------------------------------ tempo de fala
    const bySpeaker = {};
    let consultantSec = 0;
    let othersSec = 0;
    for (const item of items) {
      const name = item.entry.speaker || 'Participante';
      bySpeaker[name] = (bySpeaker[name] || 0) + item.seconds;
      if (consultantKnown && item.isC) consultantSec += item.seconds;
      else othersSec += item.seconds;
    }
    // Percentual calculado sobre os segundos já arredondados: bate com a legenda por falante.
    const cSec = Math.round(consultantSec);
    const oSec = Math.round(othersSec);
    const talk = {
      consultantSec: cSec,
      othersSec: oSec,
      consultantPct: consultantKnown && cSec + oSec ? Math.round((cSec / (cSec + oSec)) * 100) : null,
      bySpeaker: Object.fromEntries(Object.entries(bySpeaker).map(([k, v]) => [k, Math.round(v)])),
    };

    // -------------------------------------------------------------------- SPIN
    const spinStage = models.MODELS.v1.stages.find((s) => s.id === '2');
    const spin = {};
    for (const [key, part] of Object.entries(spinStage.parts)) spin[key] = { label: part.label, count: 0, examples: [] };
    for (const item of items) {
      if (!item.isC) continue;
      for (const [key, part] of Object.entries(spinStage.parts)) {
        const found = findAll(item.folded, part.patterns);
        if (!found.length) continue;
        spin[key].count += found.length;
        if (spin[key].examples.length < 3) spin[key].examples.push({ at: item.at, text: snippet(item.text, found[0].index, 120) });
      }
    }

    // ------------------------------------------------------------------ alertas
    const alerts = [];
    const byId = Object.fromEntries(stages.map((s) => [s.id, s]));
    const alertDef = (code) => model.alerts.find((a) => a.code === code);
    const push = (code, extra) => {
      const def = alertDef(code);
      alerts.push(Object.assign({ code, name: def.name, level: def.level, tip: def.tip, at: null, evidence: '' }, extra));
    };

    const promise = items.find((it) => it.isC && findAll(it.folded, CONTEMPLATION_PROMISE).length);
    const promiseAlert = promise && {
      at: promise.at,
      evidence: snippet(promise.text, findAll(promise.folded, CONTEMPLATION_PROMISE)[0].index, 140),
      message: 'Possível promessa de contemplação com prazo garantido.',
    };
    const finalDuration = Math.max(elapsedNow, 1);

    if (model.id === 'v1') {
      const s9 = byId['9'];
      const s9At = s9.strongAt;
      if (s9At != null) {
        const missing = ['2', '6'].filter((id) => byId[id].detectedAt == null || byId[id].detectedAt > s9At);
        if (missing.length) {
          push('ALERTA 01', {
            at: s9At,
            evidence: s9.evidence,
            message: `Simulação/valores antes de concluir ${missing.map((id) => `etapa ${id}`).join(' e ')}.`,
          });
        }
      }
      const firstBusiness = stages
        .filter((s) => s.id !== '1.1' && s.detectedAt != null)
        .reduce((m, s) => Math.min(m, s.detectedAt), Infinity);
      const rapportSec = Number.isFinite(firstBusiness) ? firstBusiness : elapsedNow;
      const threshold = 0.25 * (o.final ? finalDuration : Math.max(elapsedNow, model.expectedMinutes * 60));
      let rushed = false;
      if (o.final && finalDuration >= 15 * 60) {
        const late = ['7', '8', '9', '10'].map((id) => byId[id].detectedAt);
        rushed = late.every((t) => t != null && t >= finalDuration * 0.8);
      }
      if ((rapportSec > threshold && elapsedNow >= 5 * 60) || rushed) {
        push('ALERTA 02', {
          at: rushed ? Math.min(...['7', '8', '9', '10'].map((id) => byId[id].detectedAt)) : 0,
          message: rushed
            ? 'Etapas 7 a 10 concentradas nos minutos finais.'
            : `Rapport ocupou ${Math.round((rapportSec / Math.max(elapsedNow, 1)) * 100)}% do tempo até agora (limite: 25%).`,
        });
      }
      if (promiseAlert) push('ALERTA 03', promiseAlert);
    } else {
      const extra = model.extra;
      let repetitionSec = 0;
      let firstRep = null;
      for (const it of items) {
        if (!it.isC) continue;
        const f = findAll(it.folded, extra.repetition);
        if (!f.length) continue;
        repetitionSec += Math.min(60, it.seconds);
        if (!firstRep) firstRep = { at: it.at, evidence: snippet(it.text, f[0].index, 120) };
      }
      if (elapsedNow >= 10 * 60 && repetitionSec > 0.3 * elapsedNow) {
        push('ALERTA 01', Object.assign({}, firstRep, { message: `≈${Math.round((repetitionSec / elapsedNow) * 100)}% do tempo reexplicando consórcio/institucional.` }));
      }

      let stall = null;
      for (const it of items) {
        if (it.isLead && (!consultantKnown || !it.isC)) {
          const f = findAll(it.folded, extra.stall);
          if (f.length && !stall) stall = { at: it.at, idx: it.idx, evidence: snippet(it.text, f[0].index, 120) };
        }
        if (stall && it.isC && it.idx > stall.idx && findAll(it.folded, extra.stallResolved).length) stall = null;
      }
      if (stall) {
        push('ALERTA 02', {
          at: stall.at,
          evidence: stall.evidence,
          message: o.final
            ? "Cliente adiou a decisão e a objeção não foi isolada nem o retorno agendado."
            : "Cliente sinalizou 'vou pensar'/decisor ausente: isole a objeção agora.",
        });
      }

      const s3 = byId['3'];
      const s8 = byId['8'];
      if (!s8.done) {
        if (o.final ? finalDuration >= 10 * 60 : s3.detectedAt != null && elapsedNow - s3.detectedAt >= 10 * 60) {
          push('ALERTA 03', {
            at: s3.detectedAt,
            message: o.final ? 'Nenhuma pergunta direta de fechamento identificada.' : 'Proposta apresentada há mais de 10 min sem pedido de fechamento.',
          });
        }
      }

      const readjust = items.some((it) => it.isC && findAll(it.folded, extra.readjust).length);
      if (promiseAlert) push('ALERTA 04', promiseAlert);
      else if (o.final && finalDuration >= 10 * 60 && !readjust) {
        push('ALERTA 04', { message: 'Índice de reajuste (INCC/IPCA) não foi mencionado.' });
      }
    }

    return {
      modelId: model.id,
      consultantKnown,
      elapsedSec: elapsedNow,
      stages,
      doneCount: done.length,
      total: stages.length,
      progress: stages.length ? done.length / stages.length : 0,
      currentId: current ? current.id : null,
      nextId: next ? next.id : null,
      alerts,
      talk,
      spin,
    };
  }

  const api = { analyzeConduction, snippet, speechSeconds };
  MS.conduction = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
