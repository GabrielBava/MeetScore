/**
 * MeetScore — persistência em chrome.storage.local.
 *
 * Chaves:
 *   ms_settings          preferências (nome do usuário, posição do widget…)
 *   ms_meetings_index    resumo das reuniões salvas (para o popup)
 *   ms_meeting:<id>      transcrição completa de uma reunião
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});

  const SETTINGS_KEY = 'ms_settings';
  const INDEX_KEY = 'ms_meetings_index';
  const MEETING_PREFIX = 'ms_meeting:';
  const MAX_MEETINGS = 30;
  /** Janela para retomar a mesma reunião após recarregar a aba/reentrar. */
  const RESUME_WINDOW_MS = 3 * 60 * 60 * 1000;
  const RESUME_AFTER_END_MS = 30 * 60 * 1000;

  const DEFAULT_SETTINGS = {
    selfName: '',
    autoEnableCaptions: true,
    widget: { x: null, y: null, minimized: false, hidden: false },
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
    return Object.assign({}, DEFAULT_SETTINGS, saved, {
      widget: Object.assign({}, DEFAULT_SETTINGS.widget, saved.widget || {}),
    });
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const next = Object.assign({}, current, partial || {});
    if (partial && partial.widget) next.widget = Object.assign({}, current.widget, partial.widget);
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
    };
  }

  async function saveMeeting(meeting) {
    const list = await listMeetings();
    const others = list.filter((m) => m.id !== meeting.id);
    const index = [summarize(meeting)].concat(others).sort((a, b) => b.startedAt - a.startedAt);
    const dropped = index.splice(MAX_MEETINGS);
    await set({ [MEETING_PREFIX + meeting.id]: meeting, [INDEX_KEY]: index });
    if (dropped.length) await area().remove(dropped.map((m) => MEETING_PREFIX + m.id));
  }

  async function deleteMeeting(id) {
    const list = await listMeetings();
    await set({ [INDEX_KEY]: list.filter((m) => m.id !== id) });
    await area().remove(MEETING_PREFIX + id);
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
    getSettings,
    saveSettings,
    listMeetings,
    loadMeeting,
    saveMeeting,
    deleteMeeting,
    findResumable,
  };
  MS.storage = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
