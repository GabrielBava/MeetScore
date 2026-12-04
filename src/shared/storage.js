/**
 * MeetScore — persistência em chrome.storage.local.
 *
 * Chaves:
 *   ms_settings          preferências (nome do usuário, painel, aviso LGPD…)
 *   ms_secrets           chave da API de IA (lida só pelas páginas da extensão)
 *   ms_meetings_index    resumo das reuniões salvas (para o popup)
 *   ms_meeting:<id>      transcrição completa e estado da condução de uma reunião
 *   ms_notes:<id>        anotações da reunião (editadas no painel ou no relatório)
 *   ms_analysis:<id>     auditoria V1/V2 + insights gerados no relatório
 * As capturas de tela ficam no IndexedDB da extensão (shots-db.js).
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});

  const SETTINGS_KEY = 'ms_settings';
  const INDEX_KEY = 'ms_meetings_index';
  const MEETING_PREFIX = 'ms_meeting:';
  const NOTES_PREFIX = 'ms_notes:';
  const ANALYSIS_PREFIX = 'ms_analysis:';
  const SECRETS_KEY = 'ms_secrets';
  const MAX_MEETINGS = 30;
  /** Janela para retomar a mesma reunião após recarregar a aba/reentrar. */
  const RESUME_WINDOW_MS = 3 * 60 * 60 * 1000;
  const RESUME_AFTER_END_MS = 30 * 60 * 1000;

  const DEFAULT_LGPD_MESSAGE =
    'Aviso de transparência (LGPD): esta reunião está sendo transcrita e analisada pelo MeetScore ' +
    'para avaliação da qualidade do atendimento. Se preferir que a análise não seja feita, é só avisar.';

  const DEFAULT_SETTINGS = {
    selfName: '',
    /** Quem conduz a reunião (padrão: o próprio usuário). */
    consultantName: '',
    autoEnableCaptions: true,
    hideNativeCaptions: false,
    dockPush: true,
    defaultModel: 'v1',
    liveAlerts: true,
    /** 'ask' (perguntar ao entrar) | 'auto' (enviar sozinho) | 'off' */
    lgpdNotice: 'ask',
    lgpdMessage: DEFAULT_LGPD_MESSAGE,
    reportEmail: '',
    widget: { hidden: false },
    panel: { collapsed: false, tab: 'transcript' },
  };

  function area() {
    const c = root.chrome;
    if (!c || !c.storage || !c.storage.local) throw new Error('chrome.storage indisponível');
    return c.storage.local;
  }

  async function get(keys) {
    return area().get(keys);
  }

  async function set(items) {
    return area().set(items);
  }

  async function getSettings() {
    const res = await get(SETTINGS_KEY);
    const saved = res[SETTINGS_KEY] || {};
    const out = Object.assign({}, DEFAULT_SETTINGS, saved, {
      widget: Object.assign({}, DEFAULT_SETTINGS.widget, saved.widget || {}),
      panel: Object.assign({}, DEFAULT_SETTINGS.panel, saved.panel || {}),
    });
    if (!out.lgpdMessage) out.lgpdMessage = DEFAULT_LGPD_MESSAGE;
    return out;
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const next = Object.assign({}, current, partial || {});
    if (partial && partial.widget) next.widget = Object.assign({}, current.widget, partial.widget);
    if (partial && partial.panel) next.panel = Object.assign({}, current.panel, partial.panel);
    await set({ [SETTINGS_KEY]: next });
    return next;
  }

  async function listMeetings() {
    const res = await get(INDEX_KEY);
    const list = Array.isArray(res[INDEX_KEY]) ? res[INDEX_KEY] : [];
    return list.slice().sort((a, b) => b.startedAt - a.startedAt);
  }

  async function loadMeeting(id) {
    const key = MEETING_PREFIX + id;
    const res = await get(key);
    return res[key] || null;
  }

  function summarize(meeting) {
    const speakers = [];
    for (const e of meeting.entries || []) {
      if (!speakers.includes(e.speaker)) speakers.push(e.speaker);
    }
    return {
      id: meeting.id,
      code: meeting.code,
      title: meeting.title || meeting.code,
      startedAt: meeting.startedAt,
      endedAt: meeting.endedAt || null,
      updatedAt: meeting.updatedAt,
      entryCount: (meeting.entries || []).length,
      starredCount: (meeting.entries || []).filter((e) => e.isStarred).length,
      participants: speakers,
      modelId: meeting.modelId || 'v1',
      shots: meeting.shots || 0,
    };
  }

  const keysOf = (id) => [MEETING_PREFIX + id, NOTES_PREFIX + id, ANALYSIS_PREFIX + id];

  /** Atualiza o resumo da reunião no índice preservando campos de outras fontes (ex.: nota). */
  async function updateIndex(id, patch, extraItems) {
    const list = await listMeetings();
    const old = list.find((m) => m.id === id);
    if (!old && !patch.startedAt) return [];
    const others = list.filter((m) => m.id !== id);
    const index = [Object.assign({}, old || {}, patch)].concat(others).sort((a, b) => b.startedAt - a.startedAt);
    const dropped = index.splice(MAX_MEETINGS);
    await set(Object.assign({ [INDEX_KEY]: index }, extraItems || {}));
    if (dropped.length) await area().remove([].concat(...dropped.map((m) => keysOf(m.id))));
    return dropped.map((m) => m.id);
  }

  /** Salva a reunião. Retorna os ids de reuniões antigas descartadas (limite de 30). */
  async function saveMeeting(meeting) {
    return updateIndex(meeting.id, summarize(meeting), { [MEETING_PREFIX + meeting.id]: meeting });
  }

  async function deleteMeeting(id) {
    const list = await listMeetings();
    await set({ [INDEX_KEY]: list.filter((m) => m.id !== id) });
    await area().remove(keysOf(id));
  }

  async function loadNotes(id) {
    const key = NOTES_PREFIX + id;
    const res = await get(key);
    return (res[key] && res[key].text) || '';
  }

  async function saveNotes(id, text) {
    await set({ [NOTES_PREFIX + id]: { text: String(text || ''), updatedAt: Date.now() } });
  }

  async function loadAnalysis(id) {
    const key = ANALYSIS_PREFIX + id;
    const res = await get(key);
    return res[key] || null;
  }

  async function saveAnalysis(id, analysis) {
    await set({ [ANALYSIS_PREFIX + id]: analysis });
    const audit = analysis && analysis.audit;
    if (audit) {
      await updateIndex(id, {
        score: audit.final_score,
        classification: audit.classification,
        scoreColor: audit.color,
        analysisSource: analysis.source,
      });
    }
  }

  async function getSecrets() {
    const res = await get(SECRETS_KEY);
    return Object.assign({ anthropicApiKey: '', effort: 'high' }, res[SECRETS_KEY] || {});
  }

  async function saveSecrets(partial) {
    const next = Object.assign(await getSecrets(), partial || {});
    await set({ [SECRETS_KEY]: next });
    return next;
  }

  /** Reunião salva que pode ser continuada (mesma sala, atividade recente). */
  async function findResumable(code, now) {
    const t = now || Date.now();
    const list = await listMeetings();
    const hit = list.find(
      (m) =>
        m.code === code &&
        t - (m.updatedAt || m.startedAt) < RESUME_WINDOW_MS &&
        (!m.endedAt || t - m.endedAt < RESUME_AFTER_END_MS)
    );
    return hit ? loadMeeting(hit.id) : null;
  }

  const api = {
    DEFAULT_SETTINGS,
    DEFAULT_LGPD_MESSAGE,
    NOTES_PREFIX,
    ANALYSIS_PREFIX,
    getSettings,
    saveSettings,
    listMeetings,
    loadMeeting,
    saveMeeting,
    deleteMeeting,
    findResumable,
    loadNotes,
    saveNotes,
    loadAnalysis,
    saveAnalysis,
    getSecrets,
    saveSecrets,
  };
  MS.storage = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
