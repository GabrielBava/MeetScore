/**
 * MeetScore — service worker (Manifest V3).
 *
 *   - selo no ícone da extensão com o estado da captura em cada aba;
 *   - atalhos de teclado (chrome.commands): marcar momento-chave e capturar a tela;
 *   - captura de tela (chrome.tabs.captureVisibleTab), recorte da área do painel
 *     e gravação no IndexedDB da extensão;
 *   - abrir o relatório e as opções a pedido do content script.
 *
 * Sobre a permissão da captura: o Chrome só permite captureVisibleTab com
 * "activeTab" (concedida ao usar o atalho do teclado ou abrir o popup naquela
 * aba) ou com acesso a todos os sites ("<all_urls>", opcional, concedido nas
 * Opções). Por isso o atalho funciona sempre e o botão do painel funciona
 * depois do atalho/popup ou com a permissão opcional.
 */
'use strict';

importScripts('/src/shared/shots-db.js');

const { shotsDb } = self.MeetScore;

const BADGES = {
  recording: { text: 'REC', color: '#d93025' },
  paused: { text: '❚❚', color: '#f29900' },
  'captions-off': { text: 'CC', color: '#f29900' },
  ended: { text: '', color: '#5f6368' },
  waiting: { text: '', color: '#5f6368' },
};

function labelFor(phase) {
  return (
    {
      recording: 'gravando transcrição',
      paused: 'captura pausada',
      'captions-off': 'ative as legendas (CC)',
    }[phase] || ''
  );
}

function setBadge(tabId, phase) {
  const badge = BADGES[phase] || BADGES.waiting;
  chrome.action.setBadgeText({ tabId, text: badge.text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color }).catch(() => {});
  chrome.action
    .setTitle({ tabId, title: badge.text ? `MeetScore — ${labelFor(phase)}` : 'MeetScore' })
    .catch(() => {});
}

// ------------------------------------------------------------------ captura

async function meetingIds() {
  const res = await chrome.storage.local.get('ms_meetings_index');
  return (res.ms_meetings_index || []).map((m) => m.id);
}

async function pruneShots(extraIds) {
  try {
    await shotsDb.prune((await meetingIds()).concat(extraIds || []));
  } catch (err) {
    console.warn('[MeetScore] limpeza de capturas falhou', err);
  }
}

/** Recorta a faixa da direita ocupada pelo painel e converte para JPEG. */
async function cropShot(dataUrl, cropRightCss, viewportWidthCss) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = viewportWidthCss ? bmp.width / viewportWidthCss : 1;
  const width = Math.max(1, Math.round(bmp.width - Math.max(0, cropRightCss || 0) * scale));
  const canvas = new OffscreenCanvas(width, bmp.height);
  canvas.getContext('2d').drawImage(bmp, 0, 0, width, bmp.height, 0, 0, width, bmp.height);
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  bmp.close();
  return { blob: out, width, height: bmp.height };
}

async function capture(msg, sender) {
  const tab = sender.tab;
  if (!tab || !msg.meetingId) return { ok: false, reason: 'Reunião não iniciada' };
  if (!tab.active) return { ok: false, reason: 'A aba do Meet precisa estar visível' };
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (err) {
    const text = String((err && err.message) || err);
    const permission = /activeTab|all_urls|permission/i.test(text);
    return {
      ok: false,
      needsPermission: permission,
      reason: permission
        ? 'Sem permissão de captura. Use o atalho Alt+Shift+S uma vez nesta aba ou permita nas Opções.'
        : `Falha na captura: ${text}`,
    };
  }
  const shot = await cropShot(dataUrl, msg.cropRight, msg.viewportWidth);
  const record = {
    id: `shot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    meetingId: msg.meetingId,
    at: Math.max(0, Math.floor(msg.at || 0)),
    takenAt: Date.now(),
    type: shot.blob.type,
    width: shot.width,
    height: shot.height,
    blob: shot.blob,
  };
  await shotsDb.add(record);
  const count = await shotsDb.countByMeeting(msg.meetingId);
  pruneShots([msg.meetingId]);
  return { ok: true, id: record.id, count };
}

// ---------------------------------------------------------------- mensagens

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;
  switch (msg.type) {
    case 'ms:status':
      if (sender.tab) setBadge(sender.tab.id, msg.phase);
      return false;
    case 'ms:capture':
      capture(msg, sender)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, reason: String((err && err.message) || err) }));
      return true;
    case 'ms:shot-count':
      shotsDb
        .countByMeeting(msg.meetingId)
        .then((count) => sendResponse({ count }))
        .catch(() => sendResponse({ count: 0 }));
      return true;
    case 'ms:open-report':
      chrome.tabs
        .create({
          url: chrome.runtime.getURL(`src/report/report.html?id=${encodeURIComponent(msg.meetingId || '')}`),
          index: sender.tab ? sender.tab.index + 1 : undefined,
        })
        .then(() => sendResponse({ ok: true }));
      return true;
    case 'ms:open-options':
      chrome.runtime.openOptionsPage().then(() => sendResponse({ ok: true }));
      return true;
    default:
      return false;
  }
});

// ------------------------------------------------------------------ atalhos

chrome.commands.onCommand.addListener(async (command, commandTab) => {
  const type = { 'star-moment': 'ms:star', 'capture-screen': 'ms:capture-request' }[command];
  if (!type) return;
  let tab = commandTab;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type }).catch(() => {
    /* aba sem MeetScore ativo */
  });
});

chrome.runtime.onInstalled.addListener(() => pruneShots());
chrome.runtime.onStartup.addListener(() => pruneShots());
