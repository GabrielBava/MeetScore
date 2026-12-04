/**
 * MeetScore — popup da extensão: estado da reunião atual e transcrições salvas.
 */
(function () {
  'use strict';

  const { utils, exporters, storage, shotsDb } = window.MeetScore;
  const $ = (id) => document.getElementById(id);

  const PHASE_LABELS = {
    waiting: 'Aguardando a chamada',
    'captions-off': 'Legendas desligadas — ative o CC',
    recording: 'Gravando transcrição',
    paused: 'Captura pausada',
    ended: 'Reunião encerrada',
  };

  let activeTab = null;
  let liveMeetingId = null;

  function el(tag, props, children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of [].concat(children || [])) node.append(c);
    return node;
  }

  async function sendToTab(message) {
    if (!activeTab) return null;
    try {
      return await chrome.tabs.sendMessage(activeTab.id, message);
    } catch (_) {
      return null; // aba sem content script (ex.: aberta antes de instalar)
    }
  }

  async function renderCurrent() {
    const isMeet = !!(activeTab && activeTab.url && activeTab.url.startsWith('https://meet.google.com/'));
    const status = isMeet ? await sendToTab({ type: 'ms:get-status' }) : null;
    $('current').hidden = !status;
    $('not-meet').hidden = !!status;
    if (isMeet && !status) {
      $('not-meet').textContent =
        'Recarregue a aba do Google Meet para ativar o MeetScore nesta reunião.';
    }
    if (!status) return;
    liveMeetingId = status.meetingId;
    $('current-dot').className = `dot ${status.phase}`;
    $('current-status').textContent = PHASE_LABELS[status.phase] || status.phase;
    $('current-clock').textContent = status.meetingId ? status.clock : '';
    const extra = [];
    if (status.progress) extra.push(`etapas ${status.progress}`);
    if (status.shots) extra.push(`${status.shots} ${status.shots === 1 ? 'captura' : 'capturas'}`);
    $('current-meta').textContent = status.code
      ? `Sala ${status.code} · ${status.entries} ${status.entries === 1 ? 'fala' : 'falas'}${extra.length ? ' · ' + extra.join(' · ') : ''}`
      : 'Página inicial do Meet';
    $('toggle-widget').textContent = status.visible ? 'Ocultar painel' : 'Mostrar painel';
    $('star-now').disabled = !status.meetingId;
    $('capture-now').disabled = !status.meetingId;
    $('report-now').disabled = !status.meetingId;
  }

  function describe(m) {
    const end = m.endedAt || m.updatedAt || m.startedAt;
    const date = `${utils.formatDate(m.startedAt).split('-').reverse().join('/')} ${utils
      .formatClock(m.startedAt)
      .slice(0, 5)}`;
    const parts = [
      date,
      utils.formatDuration((end - m.startedAt) / 1000),
      `${m.entryCount} ${m.entryCount === 1 ? 'fala' : 'falas'}`,
    ];
    if (m.starredCount) parts.push(`★ ${m.starredCount}`);
    return parts.join(' · ');
  }

  /** Carrega a reunião salva; se for a reunião ao vivo, pede um flush antes. */
  async function loadFresh(id) {
    if (id === liveMeetingId) await sendToTab({ type: 'ms:flush' });
    return storage.loadMeeting(id);
  }

  async function exportMeeting(id, format, button) {
    const meeting = await loadFresh(id);
    if (!meeting) return;
    const opts = { selfName: meeting.selfName || '' };
    if (format === 'copy') {
      const ok = await exporters.copyText(exporters.toPlainText(meeting, opts));
      flash(button, ok ? 'Copiado!' : 'Falhou');
      return;
    }
    exporters.download(meeting, format, opts);
    flash(button, 'Baixado!');
  }

  function flash(button, text) {
    const original = button.textContent;
    button.textContent = text;
    setTimeout(() => (button.textContent = original), 1400);
  }

  async function renderList() {
    const list = await storage.listMeetings();
    const ul = $('meetings');
    ul.replaceChildren();
    $('empty').hidden = list.length > 0;
    for (const m of list) {
      const actions = el('div', { class: 'item-actions' });
      const rep = el('button', { class: 'btn primary', type: 'button', text: 'Relatório' });
      rep.addEventListener('click', () => openReport(m.id));
      actions.append(rep);
      for (const [label, format] of [
        ['Copiar', 'copy'],
        ['TXT', 'txt'],
        ['MD', 'md'],
        ['JSON', 'json'],
      ]) {
        const b = el('button', { class: 'btn', type: 'button', text: label });
        b.addEventListener('click', () => exportMeeting(m.id, format, b));
        actions.append(b);
      }
      const del = el('button', { class: 'btn danger', type: 'button', text: 'Excluir' });
      del.addEventListener('click', async () => {
        if (del.dataset.armed !== '1') {
          del.dataset.armed = '1';
          del.textContent = 'Confirmar?';
          setTimeout(() => {
            del.dataset.armed = '';
            del.textContent = 'Excluir';
          }, 3000);
          return;
        }
        await storage.deleteMeeting(m.id);
        try {
          await shotsDb.deleteByMeeting(m.id);
        } catch (_) {
          /* sem capturas */
        }
        renderList();
      });
      actions.append(del);

      const isLive = m.id === liveMeetingId && !m.endedAt;
      const title = el('div', { class: 'item-head' }, [
        el('div', { class: 'item-title' }, [isLive ? el('span', { class: 'live', text: '● ' }) : '', m.title || m.code]),
        typeof m.score === 'number'
          ? el('span', {
              class: 'score',
              style: `background:${m.scoreColor || '#5f6368'}`,
              title: `${m.classification || ''}${m.analysisSource === 'ai' ? ' (IA)' : ' (estimativa)'}`,
              text: `NF ${m.score.toFixed(2).replace('.', ',')}`,
            })
          : '',
      ]);
      const people = (m.participants || []).length;
      ul.append(
        el('li', { class: 'item' }, [
          title,
          el('div', {
            class: 'item-meta',
            text: `${describe(m)}${people ? ` · ${people} participante${people === 1 ? '' : 's'}` : ''}`,
          }),
          actions,
        ])
      );
    }
  }

  async function openReport(id) {
    if (id === liveMeetingId) await sendToTab({ type: 'ms:flush' });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/report/report.html?id=${encodeURIComponent(id)}`) });
    window.close();
  }

  async function main() {
    $('version').textContent = `v${chrome.runtime.getManifest().version}`;
    [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    $('toggle-widget').addEventListener('click', async () => {
      await sendToTab({ type: 'ms:toggle-widget' });
      renderCurrent();
    });
    $('star-now').addEventListener('click', async () => {
      await sendToTab({ type: 'ms:star' });
      flash($('star-now'), '★ Marcado!');
    });
    $('capture-now').addEventListener('click', async () => {
      // Abrir o popup concede "activeTab" a esta aba, o que libera a captura.
      const res = await sendToTab({ type: 'ms:capture-request' });
      flash($('capture-now'), res && res.ok ? 'Capturado!' : 'Falhou');
      renderCurrent();
    });
    $('report-now').addEventListener('click', () => liveMeetingId && openReport(liveMeetingId));
    $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
    await renderCurrent();
    await renderList();
  }

  main();
})();
