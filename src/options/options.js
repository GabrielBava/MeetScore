/**
 * MeetScore — página de opções. Salva cada alteração imediatamente em
 * chrome.storage.local (o painel do Meet reage na hora via storage.onChanged).
 */
import { testConnection } from '../report/ai.js';

const { storage } = globalThis.MeetScore;
const $ = (id) => document.getElementById(id);

let savedTimer = null;
function flashSaved(text) {
  $('saved').textContent = text || 'Salvo ✓';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($('saved').textContent = ''), 1800);
}

async function save(partial) {
  await storage.saveSettings(partial);
  flashSaved();
}

function bindText(id, key) {
  let timer = null;
  $(id).addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => save({ [key]: $(id).value.trim() }), 400);
  });
}

function bindCheck(id, key) {
  $(id).addEventListener('change', () => save({ [key]: $(id).checked }));
}

async function refreshShortcuts() {
  const commands = await chrome.commands.getAll();
  const shortcut = (name) => (commands.find((c) => c.name === name) || {}).shortcut || 'não definido';
  $('captureShortcut').textContent = shortcut('capture-screen');
  $('starShortcut').textContent = shortcut('star-moment');
}

async function refreshCapturePermission() {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  $('captureStatus').textContent = granted ? 'Permissão concedida ✓' : 'Sem permissão (use o atalho ou o popup)';
  $('captureStatus').className = granted ? 'ok' : 'muted';
  $('grantCapture').textContent = granted ? 'Revogar permissão' : 'Permitir captura pelo botão do painel';
  $('grantCapture').dataset.granted = String(granted);
}

async function init() {
  const s = await storage.getSettings();
  $('selfName').value = s.selfName || '';
  $('consultantName').value = s.consultantName || '';
  $('autoEnableCaptions').checked = s.autoEnableCaptions !== false;
  $('hideNativeCaptions').checked = !!s.hideNativeCaptions;
  $('dockPush').checked = s.dockPush !== false;
  $('defaultModel').value = s.defaultModel || 'v1';
  $('liveAlerts').checked = s.liveAlerts !== false;
  for (const r of document.querySelectorAll('input[name="lgpdNotice"]')) r.checked = r.value === s.lgpdNotice;
  $('lgpdMessage').value = s.lgpdMessage || storage.DEFAULT_LGPD_MESSAGE;
  $('reportEmail').value = s.reportEmail || '';

  bindText('selfName', 'selfName');
  bindText('consultantName', 'consultantName');
  bindText('lgpdMessage', 'lgpdMessage');
  bindText('reportEmail', 'reportEmail');
  bindCheck('autoEnableCaptions', 'autoEnableCaptions');
  bindCheck('hideNativeCaptions', 'hideNativeCaptions');
  bindCheck('dockPush', 'dockPush');
  bindCheck('liveAlerts', 'liveAlerts');
  $('defaultModel').addEventListener('change', () => save({ defaultModel: $('defaultModel').value }));
  for (const r of document.querySelectorAll('input[name="lgpdNotice"]')) {
    r.addEventListener('change', () => r.checked && save({ lgpdNotice: r.value }));
  }
  $('resetMessage').addEventListener('click', () => {
    $('lgpdMessage').value = storage.DEFAULT_LGPD_MESSAGE;
    save({ lgpdMessage: storage.DEFAULT_LGPD_MESSAGE });
  });

  // Atalhos e permissão de captura
  $('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  $('grantCapture').addEventListener('click', async () => {
    try {
      if ($('grantCapture').dataset.granted === 'true') {
        await chrome.permissions.remove({ origins: ['<all_urls>'] });
      } else {
        await chrome.permissions.request({ origins: ['<all_urls>'] });
      }
    } catch (err) {
      $('captureStatus').textContent = String(err.message || err);
    }
    refreshCapturePermission();
  });
  refreshShortcuts();
  refreshCapturePermission();

  // IA
  const secrets = await storage.getSecrets();
  $('apiKey').value = secrets.anthropicApiKey || '';
  $('effort').value = secrets.effort || 'high';
  const keyStatus = (text, cls) => {
    $('keyStatus').textContent = text;
    $('keyStatus').className = cls || 'muted';
  };
  keyStatus(secrets.anthropicApiKey ? 'Chave configurada' : 'Sem chave: o relatório usa a estimativa automática');
  $('effort').addEventListener('change', async () => {
    await storage.saveSecrets({ effort: $('effort').value });
    flashSaved();
  });
  $('saveKey').addEventListener('click', async () => {
    await storage.saveSecrets({ anthropicApiKey: $('apiKey').value.trim() });
    keyStatus($('apiKey').value.trim() ? 'Chave salva ✓' : 'Chave removida', 'ok');
    flashSaved();
  });
  $('clearKey').addEventListener('click', async () => {
    $('apiKey').value = '';
    await storage.saveSecrets({ anthropicApiKey: '' });
    keyStatus('Chave removida');
  });
  $('testKey').addEventListener('click', async () => {
    const key = $('apiKey').value.trim();
    if (!key) {
      keyStatus('Informe a chave primeiro', 'err');
      return;
    }
    keyStatus('Testando…');
    const res = await testConnection(key);
    keyStatus(res.ok ? `Conexão OK (${res.model})` : res.error, res.ok ? 'ok' : 'err');
  });
}

init();
