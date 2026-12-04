/**
 * MeetScore — service worker (Manifest V3).
 *
 * Responsabilidades mínimas:
 *   - selo no ícone da extensão indicando o estado da captura em cada aba;
 *   - atalho de teclado "Marcar momento-chave" (chrome.commands).
 */
'use strict';

const BADGES = {
  recording: { text: 'REC', color: '#d93025' },
  paused: { text: '❚❚', color: '#f29900' },
  'captions-off': { text: 'CC', color: '#f29900' },
  ended: { text: '', color: '#5f6368' },
  waiting: { text: '', color: '#5f6368' },
};

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'ms:status' || !sender.tab) return;
  const badge = BADGES[msg.phase] || BADGES.waiting;
  const tabId = sender.tab.id;
  chrome.action.setBadgeText({ tabId, text: badge.text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color }).catch(() => {});
  chrome.action
    .setTitle({ tabId, title: badge.text ? `MeetScore — ${labelFor(msg.phase)}` : 'MeetScore' })
    .catch(() => {});
});

function labelFor(phase) {
  return (
    {
      recording: 'gravando transcrição',
      paused: 'captura pausada',
      'captions-off': 'ative as legendas (CC)',
    }[phase] || ''
  );
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'star-moment') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type: 'ms:star' }).catch(() => {
    /* aba sem MeetScore ativo */
  });
});
