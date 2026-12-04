/**
 * MeetScore — painel lateral fixo (Shadow DOM) no canto direito do Google Meet.
 *
 * O painel ocupa a lateral direita da janela e o Meet é encolhido para a
 * esquerda (nada de arrastar nem cobrir o vídeo). Pode ser recolhido para um
 * trilho estreito. Abas: Transcrição, Condução (etapas V1/V2 ao vivo) e Notas.
 *
 * Não conhece o Meet nem o modelo de dados: recebe "views" prontas e devolve
 * ações por callbacks.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const { icon, logo } = MS.icons;

  const PHASE_LABELS = {
    waiting: 'Aguardando a chamada',
    'captions-off': 'Legendas desligadas',
    recording: 'Gravando',
    paused: 'Pausado',
    ended: 'Encerrada',
  };
  const PANEL_W = 360;
  const RAIL_W = 52;
  const LIVE_MS = 2500;
  const PAGE_STYLE_ID = 'meetscore-page-style';

  /** Mini-helper de criação de elementos (sem innerHTML — Trusted Types). */
  function el(tag, props, children) {
    const node = document.createElement(tag);
    const p = props || {};
    for (const [k, v] of Object.entries(p)) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'style') node.style.cssText = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const child of [].concat(children || [])) {
      if (child == null || child === false) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function initials(name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    const first = parts[0] ? parts[0][0] : '?';
    const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
    return (first + last).toUpperCase();
  }

  function fmt(sec) {
    if (sec == null) return '—';
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const pad = (n) => String(n).padStart(2, '0');
    return h ? `${pad(h)}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
  }

  class Overlay {
    /**
     * @param {object} h callbacks: onStar, onToggleStar(id), onPauseToggle, onEnableCaptions,
     *   onExport(fmt), onCopy, onClear, onSettingsChange(partial), onPanelChange(panelState),
     *   onCapture, onChatNotice, onDismissNotice, onOpenReport, onOpenOptions,
     *   onModelChange(id), onStageToggle(id), onNotesChange(text), onInsertTime()
     */
    constructor(h) {
      this.h = h;
      this.rows = new Map();
      this.liveTimers = new Map();
      this.panelState = { collapsed: false, tab: 'transcript' };
      this.phase = 'waiting';
      this.visible = false;
      this.condKey = '';
    }

    // ---------------------------------------------------------------- montagem

    mount(settings) {
      this.host = document.createElement('meetscore-root');
      this.host.setAttribute('data-meetscore', '');
      this.host.hidden = true;
      this.shadow = this.host.attachShadow({ mode: 'open' });
      this.shadow.appendChild(el('style', { text: MS.overlayStyles }));

      this.panel = this.buildPanel();
      this.rail = this.buildRail();
      this.toastEl = el('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
      this.shadow.append(this.panel, this.rail, this.toastEl);

      // Atalhos do Meet (ex.: "c" liga/desliga legendas) não podem disparar
      // enquanto a pessoa digita no painel.
      for (const type of ['keydown', 'keyup', 'keypress']) {
        this.shadow.addEventListener(type, (e) => {
          const t = e.composedPath()[0];
          if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) e.stopPropagation();
        });
      }

      this.pageStyle = document.getElementById(PAGE_STYLE_ID);
      if (!this.pageStyle) {
        this.pageStyle = el('style', { id: PAGE_STYLE_ID, text: MS.pageStyles });
        (document.head || document.documentElement).appendChild(this.pageStyle);
      }
      document.documentElement.appendChild(this.host);
      this.applySettings(settings || {});
    }

    buildPanel() {
      // Cabeçalho
      this.dot = el('span', { class: 'dot' });
      this.statusText = el('span', { class: 'label', text: PHASE_LABELS.waiting });
      this.clockEl = el('span', { class: 'clock', text: '00:00:00' });
      const iconBtn = (name, label, onclick, extra) =>
        el('button', Object.assign({ class: 'icon-btn', type: 'button', title: label, 'aria-label': label, onclick }, extra || {}), [icon(name)]);
      this.captureBtn = iconBtn('camera', 'Capturar tela (Alt+Shift+S)', () => this.h.onCapture());
      this.shotBadge = el('span', { class: 'badge', hidden: true });
      this.captureBtn.appendChild(this.shotBadge);
      this.noticeBtn = iconBtn('campaign', 'Avisar a sala no chat (LGPD)', () => this.h.onChatNotice());
      this.pauseBtn = iconBtn('pause', 'Pausar captura', () => this.h.onPauseToggle(), { 'aria-pressed': 'false' });
      this.settingsBtn = iconBtn('settings', 'Configurações', () => this.toggleSettings(), { 'aria-expanded': 'false' });
      const collapseBtn = iconBtn('chevronRight', 'Recolher painel', () => this.setCollapsed(true));
      const header = el('div', { class: 'header' }, [
        el('div', { class: 'brand' }, [logo(20), 'MeetScore']),
        el('div', { class: 'status' }, [this.dot, this.statusText, this.clockEl]),
        el('div', { class: 'spacer' }),
        el('div', { class: 'header-actions' }, [this.captureBtn, this.noticeBtn, this.pauseBtn, this.settingsBtn, collapseBtn]),
      ]);

      // Avisos (legendas desligadas, aviso LGPD)
      this.captionsBanner = el('div', { class: 'banner warn', role: 'alert', hidden: true }, [
        icon('captions', 20),
        el('div', { class: 'banner-body' }, [
          el('div', { class: 'banner-title', text: 'Legendas desativadas' }),
          el('div', { text: 'Ative as legendas (CC) do Meet para iniciar a captura. Atalho: tecla C.' }),
          el('div', { class: 'banner-actions' }, [
            el('button', { class: 'btn btn-primary', type: 'button', onclick: () => this.h.onEnableCaptions() }, [
              icon('captions', 16),
              'Ativar legendas',
            ]),
          ]),
        ]),
      ]);
      this.noticeBanner = el('div', { class: 'banner info', hidden: true }, [
        icon('shield', 20),
        el('div', { class: 'banner-body' }, [
          el('div', { class: 'banner-title', text: 'Transparência (LGPD)' }),
          el('div', { text: 'Avisar os participantes no chat de que a reunião está sendo transcrita e analisada?' }),
          el('div', { class: 'banner-actions' }, [
            el('button', { class: 'btn btn-primary', type: 'button', onclick: () => this.h.onChatNotice() }, [icon('send', 15), 'Enviar aviso']),
            el('button', { class: 'btn btn-ghost', type: 'button', text: 'Agora não', onclick: () => this.h.onDismissNotice() }),
          ]),
        ]),
      ]);
      const banners = el('div', { class: 'banners' }, [this.captionsBanner, this.noticeBanner]);

      // Configurações rápidas
      this.nameInput = el('input', {
        type: 'text',
        maxlength: '80',
        autocomplete: 'off',
        spellcheck: 'false',
        oninput: () => {
          clearTimeout(this.nameTimer);
          this.nameTimer = setTimeout(() => this.h.onSettingsChange({ selfName: this.nameInput.value.trim() }), 400);
        },
      });
      const check = (key, label) => {
        const input = el('input', { type: 'checkbox', onchange: () => this.h.onSettingsChange({ [key]: input.checked }) });
        return { input, node: el('label', { class: 'check' }, [input, label]) };
      };
      this.autoCc = check('autoEnableCaptions', 'Ativar legendas automaticamente ao entrar');
      this.hideCc = check('hideNativeCaptions', 'Ocultar a barra de legendas do Meet (a captura continua)');
      this.dockPush = check('dockPush', 'Encolher o Meet para o painel não cobrir o vídeo');
      this.clearBtn = el('button', { class: 'btn danger', type: 'button', text: 'Limpar transcrição atual', onclick: () => this.confirmClear() });
      this.settingsEl = el('div', { class: 'settings', hidden: true }, [
        el('label', { class: 'field' }, ['Seu nome na transcrição (substitui “Você”)', this.nameInput]),
        this.autoCc.node,
        this.hideCc.node,
        this.dockPush.node,
        el('div', { class: 'row' }, [
          el('button', { class: 'btn', type: 'button', onclick: () => this.h.onOpenOptions() }, [icon('openInNew', 14), 'Mais opções']),
          this.clearBtn,
        ]),
      ]);

      // Abas
      this.tabBtns = {};
      this.tabCounts = {};
      const tab = (id, label) => {
        this.tabCounts[id] = el('span', { class: 'count', hidden: true });
        this.tabBtns[id] = el('button', {
          class: 'tab',
          type: 'button',
          role: 'tab',
          'data-tab': id,
          'aria-selected': 'false',
          onclick: () => this.selectTab(id, true),
        }, [label, this.tabCounts[id]]);
        return this.tabBtns[id];
      };
      const tabs = el('div', { class: 'tabs', role: 'tablist' }, [
        tab('transcript', 'Transcrição'),
        tab('conduction', 'Condução'),
        tab('notes', 'Notas'),
      ]);

      // Vista: transcrição
      this.empty = el('div', { class: 'empty' }, [
        icon('captions', 28),
        el('div', { text: 'As falas aparecerão aqui em tempo real, com o nome e a foto de quem fala.' }),
      ]);
      this.feed = el('div', { class: 'feed', role: 'log', 'aria-label': 'Transcrição em tempo real' }, [this.empty]);
      this.transcriptView = el('div', {
        class: 'view',
        'data-view': 'transcript',
        onscroll: () => {
          if (this.isNearBottom()) this.jumpBtn.hidden = true;
        },
      }, [this.feed]);
      this.jumpBtn = el('button', { class: 'jump', type: 'button', hidden: true, onclick: () => this.scrollToBottom() }, [
        icon('arrowDown', 14),
        'Novas falas',
      ]);

      // Vista: condução
      this.condRoot = el('div', { class: 'cond' });
      this.conductionView = el('div', { class: 'view', 'data-view': 'conduction', hidden: true }, [this.condRoot]);

      // Vista: notas
      this.notesInput = el('textarea', {
        placeholder: 'Anotações da reunião (salvas automaticamente nesta reunião).\nUse “Inserir tempo” para marcar o momento.',
        'aria-label': 'Anotações da reunião',
        oninput: () => this.h.onNotesChange(this.notesInput.value),
      });
      this.notesSaved = el('span', { class: 'saved', text: '' });
      this.notesView = el('div', { class: 'view', 'data-view': 'notes', hidden: true }, [
        el('div', { class: 'notes' }, [
          el('div', { class: 'notes-bar' }, [
            el('button', { class: 'btn', type: 'button', onclick: () => this.h.onInsertTime() }, [icon('schedule', 15), 'Inserir tempo']),
            this.notesSaved,
          ]),
          this.notesInput,
        ]),
      ]);

      const views = el('div', { class: 'views' }, [this.transcriptView, this.conductionView, this.notesView, this.jumpBtn]);

      // Rodapé
      this.countEl = el('span', { text: '0 falas' });
      this.peopleEl = el('span', { text: '0 participantes' });
      this.shotsEl = el('span', { text: '0 capturas' });
      this.starBtn = el('button', {
        class: 'star-btn',
        type: 'button',
        title: 'Destaca a fala em andamento (atalho: Alt+Shift+M)',
        onclick: () => this.h.onStar(),
      }, [icon('star', 18), 'Marcar momento-chave']);
      const actionBtn = (label, iconName, onclick, title) =>
        el('button', { class: 'btn', type: 'button', title, onclick }, [icon(iconName, 15), label]);
      this.actionBtns = [
        actionBtn('Copiar', 'copy', () => this.h.onCopy(), 'Copiar transcrição'),
        actionBtn('TXT', 'download', () => this.h.onExport('txt'), 'Baixar em .TXT'),
        actionBtn('MD', 'download', () => this.h.onExport('md'), 'Baixar em .MD'),
        actionBtn('JSON', 'download', () => this.h.onExport('json'), 'Exportar JSON estruturado'),
      ];
      this.reportBtn = el('button', {
        class: 'btn btn-primary wide',
        type: 'button',
        title: 'Nota V1/V2, insights, PDF e envio por e-mail',
        onclick: () => this.h.onOpenReport(),
      }, [icon('assessment', 16), 'Relatório, nota e PDF']);
      const footer = el('div', { class: 'footer' }, [
        el('div', { class: 'stats' }, [
          this.countEl,
          el('span', { class: 'sep', text: '·' }),
          this.peopleEl,
          el('span', { class: 'sep', text: '·' }),
          this.shotsEl,
        ]),
        el('div', { class: 'star-row' }, [this.starBtn]),
        el('div', { class: 'actions' }, this.actionBtns),
        this.reportBtn,
      ]);

      return el('div', { class: 'panel', 'data-phase': 'waiting' }, [header, banners, this.settingsEl, tabs, views, footer]);
    }

    buildRail() {
      this.railDot = el('span', { class: 'dot' });
      this.railClock = el('span', { class: 'clock-v', text: '00:00:00' });
      this.railAlert = el('span', { class: 'alert-dot', hidden: true, title: 'Há alertas na condução' });
      const btn = (name, label, onclick, cls) =>
        el('button', { class: `icon-btn ${cls || ''}`, type: 'button', title: label, 'aria-label': label, onclick }, [icon(name)]);
      return el('div', { class: 'rail', hidden: true, 'data-phase': 'waiting' }, [
        btn('chevronLeft', 'Expandir MeetScore', () => this.setCollapsed(false)),
        logo(22),
        this.railDot,
        this.railAlert,
        this.railClock,
        el('div', { class: 'spacer' }),
        btn('star', 'Marcar momento-chave', () => this.h.onStar(), 'star-mini'),
        btn('camera', 'Capturar tela', () => this.h.onCapture()),
        btn('assessment', 'Relatório', () => this.h.onOpenReport()),
      ]);
    }

    destroy() {
      for (const t of this.liveTimers.values()) clearTimeout(t);
      clearTimeout(this.toastTimer);
      clearTimeout(this.nameTimer);
      clearTimeout(this.clearTimer);
      this.applyPageLayout(false, false);
      if (this.pageStyle) this.pageStyle.remove();
      if (this.host) this.host.remove();
      this.host = null;
    }

    // ------------------------------------------------------- layout da página

    /** Encolhe o Meet (ou não) e aplica a ocultação da barra de legendas. */
    applyPageLayout(visible, hideCaptions) {
      const html = document.documentElement;
      const width = this.panelState.collapsed ? RAIL_W : PANEL_W;
      const push = visible && this.settings && this.settings.dockPush !== false;
      if (push) html.style.setProperty('--ms-dock-w', `${width}px`);
      const was = html.classList.contains('ms-docked') ? html.style.getPropertyValue('--ms-dock-w') : 'off';
      html.classList.toggle('ms-docked', !!push);
      html.classList.toggle('ms-hide-captions', !!hideCaptions);
      const now = push ? `${width}px` : 'off';
      // Avisa o Meet para recalcular a grade de vídeos.
      if (was !== now) setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    }

    syncLayout() {
      if (!this.host) return;
      this.host.style.setProperty('--w', `${this.panelState.collapsed ? RAIL_W : PANEL_W}px`);
      this.panel.hidden = this.panelState.collapsed;
      this.rail.hidden = !this.panelState.collapsed;
      this.shadow.host.classList.toggle('rail-mode', this.panelState.collapsed);
      this.applyPageLayout(this.visible, this.settings && this.settings.hideNativeCaptions);
    }

    // ----------------------------------------------------------- estado geral

    applySettings(settings) {
      this.settings = settings;
      const panel = Object.assign({}, this.panelState, settings.panel || {});
      this.panelState = panel;
      if (this.shadow.activeElement !== this.nameInput) this.nameInput.value = settings.selfName || '';
      this.autoCc.input.checked = settings.autoEnableCaptions !== false;
      this.hideCc.input.checked = !!settings.hideNativeCaptions;
      this.dockPush.input.checked = settings.dockPush !== false;
      this.selectTab(panel.tab || 'transcript', false);
      this.syncLayout();
    }

    setDetectedSelfName(name) {
      this.nameInput.placeholder = name ? `Detectado: ${name}` : 'Ex.: Ana Souza';
    }

    setCollapsed(collapsed) {
      this.panelState.collapsed = !!collapsed;
      this.syncLayout();
      if (!collapsed && this.panelState.tab === 'transcript') this.scrollToBottom();
      this.h.onPanelChange(Object.assign({}, this.panelState));
    }

    selectTab(id, persist) {
      if (!this.tabBtns[id]) id = 'transcript';
      this.panelState.tab = id;
      for (const [key, btn] of Object.entries(this.tabBtns)) btn.setAttribute('aria-selected', String(key === id));
      this.transcriptView.hidden = id !== 'transcript';
      this.conductionView.hidden = id !== 'conduction';
      this.notesView.hidden = id !== 'notes';
      if (id !== 'transcript') this.jumpBtn.hidden = true;
      else this.scrollToBottom();
      if (persist) this.h.onPanelChange(Object.assign({}, this.panelState));
    }

    setVisible(visible) {
      const v = !!visible;
      if (this.visible === v && this.host.hidden === !v) return;
      this.visible = v;
      this.host.hidden = !v;
      this.syncLayout();
    }

    isVisible() {
      return !!this.host && !this.host.hidden;
    }

    toggleSettings() {
      const open = this.settingsEl.hidden;
      this.settingsEl.hidden = !open;
      this.settingsBtn.setAttribute('aria-expanded', String(open));
      if (open) this.nameInput.focus();
    }

    confirmClear() {
      if (this.clearArmed) {
        this.clearArmed = false;
        clearTimeout(this.clearTimer);
        this.clearBtn.textContent = 'Limpar transcrição atual';
        this.h.onClear();
        return;
      }
      this.clearArmed = true;
      this.clearBtn.textContent = 'Clique de novo para confirmar';
      this.clearTimer = setTimeout(() => {
        this.clearArmed = false;
        this.clearBtn.textContent = 'Limpar transcrição atual';
      }, 4000);
    }

    /** @param {'waiting'|'captions-off'|'recording'|'paused'|'ended'} phase */
    setPhase(phase) {
      this.phase = phase;
      this.panel.dataset.phase = phase;
      this.rail.dataset.phase = phase;
      this.statusText.textContent = PHASE_LABELS[phase] || phase;
      this.statusText.parentElement.title = PHASE_LABELS[phase] || phase;
      this.captionsBanner.hidden = phase !== 'captions-off';
      const paused = phase === 'paused';
      this.pauseBtn.replaceChildren(icon(paused ? 'play' : 'pause'));
      this.pauseBtn.setAttribute('aria-pressed', String(paused));
      const label = paused ? 'Retomar captura' : 'Pausar captura';
      this.pauseBtn.title = label;
      this.pauseBtn.setAttribute('aria-label', label);
      this.pauseBtn.disabled = phase === 'waiting' || phase === 'ended';
      this.starBtn.disabled = phase === 'waiting';
    }

    setClock(text) {
      this.clockEl.textContent = text;
      this.railClock.textContent = text;
    }

    setStats({ entries, participants }) {
      this.countEl.textContent = `${entries} ${entries === 1 ? 'fala' : 'falas'}`;
      this.peopleEl.textContent = `${participants} ${participants === 1 ? 'participante' : 'participantes'}`;
      for (const b of this.actionBtns) b.disabled = entries === 0;
      this.tabCounts.transcript.hidden = !entries;
      this.tabCounts.transcript.textContent = String(entries);
    }

    setShotCount(n) {
      this.shotsEl.textContent = `${n} ${n === 1 ? 'captura' : 'capturas'}`;
      this.shotBadge.hidden = !n;
      this.shotBadge.textContent = String(n);
    }

    /** Estado do aviso LGPD: { prompt: mostrar o convite, sent: já enviado }. */
    setNoticeState({ prompt, sent }) {
      this.noticeBanner.hidden = !prompt;
      this.noticeBtn.classList.toggle('done', !!sent);
      const label = sent ? 'Aviso LGPD enviado no chat (clique para reenviar)' : 'Avisar a sala no chat (LGPD)';
      this.noticeBtn.title = label;
      this.noticeBtn.setAttribute('aria-label', label);
    }

    /**
     * @param {string} message
     * @param {{label: string, onClick: Function}} [action]
     * @param {number} [ms]
     */
    toast(message, action, ms) {
      const children = [el('span', { class: 'msg', text: message })];
      if (action) {
        children.push(el('button', {
          type: 'button',
          text: action.label,
          onclick: () => {
            this.toastEl.classList.remove('show');
            action.onClick();
          },
        }));
      }
      this.toastEl.replaceChildren(...children);
      this.toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), ms || (action ? 6000 : 2800));
    }

    // ------------------------------------------------------------------ notas

    setNotes(text) {
      if (this.shadow.activeElement === this.notesInput) return;
      if (this.notesInput.value !== text) this.notesInput.value = text || '';
      this.setNotesCount(text);
    }

    setNotesCount(text) {
      const lines = String(text || '').split('\n').filter((l) => l.trim()).length;
      this.tabCounts.notes.hidden = !lines;
      this.tabCounts.notes.textContent = String(lines);
    }

    setNotesSaved(label) {
      this.notesSaved.textContent = label;
    }

    /** Insere `text` na posição do cursor das notas e salva. */
    insertIntoNotes(text) {
      const input = this.notesInput;
      if (this.panelState.tab !== 'notes') this.selectTab('notes', true);
      const start = input.selectionStart != null ? input.selectionStart : input.value.length;
      const end = input.selectionEnd != null ? input.selectionEnd : start;
      const before = input.value.slice(0, start);
      const prefix = before && !before.endsWith('\n') ? '\n' : '';
      input.value = before + prefix + text + input.value.slice(end);
      const pos = (before + prefix + text).length;
      input.focus();
      input.setSelectionRange(pos, pos);
      this.h.onNotesChange(input.value);
    }

    // --------------------------------------------------------------- condução

    /**
     * @param {object} v { modelId, models:[{id,label}], analysis, tips:{stageId:text}, consultantName }
     */
    setConduction(v) {
      const a = v.analysis;
      const alertCount = a ? a.alerts.length : 0;
      this.tabCounts.conduction.hidden = !a;
      this.tabCounts.conduction.classList.toggle('alert', alertCount > 0);
      this.tabCounts.conduction.textContent = a ? (alertCount ? `${alertCount}!` : `${a.doneCount}/${a.total}`) : '';
      this.railAlert.hidden = !alertCount;

      const key = JSON.stringify([v.modelId, v.consultantName, a]);
      if (key === this.condKey) return;
      this.condKey = key;
      const scrollTop = this.conductionView.scrollTop;

      const nodes = [];
      nodes.push(el('div', { class: 'seg', role: 'group', 'aria-label': 'Modelo de condução' },
        v.models.map((m) => el('button', {
          type: 'button',
          'aria-pressed': String(m.id === v.modelId),
          'data-model': m.id,
          text: m.label,
          onclick: () => this.h.onModelChange(m.id),
        }))));

      if (!a) {
        nodes.push(el('div', { class: 'hint', text: 'A condução é acompanhada assim que a reunião começar.' }));
        this.condRoot.replaceChildren(...nodes);
        return;
      }

      nodes.push(el('div', {}, [
        el('div', { class: 'progress-head' }, [
          el('span', {}, [el('strong', { text: `${a.doneCount}/${a.total}` }), ' etapas realizadas']),
          el('span', { text: `${Math.round(a.progress * 100)}%` }),
        ]),
        el('div', { class: 'bar' }, [el('span', { style: `width:${Math.round(a.progress * 100)}%` })]),
      ]));

      const byId = Object.fromEntries(a.stages.map((s) => [s.id, s]));
      const current = a.currentId ? byId[a.currentId] : null;
      const next = a.nextId ? byId[a.nextId] : null;
      nodes.push(el('div', { class: 'card' }, [
        el('div', { class: 'card-label', text: 'Etapa atual' }),
        el('div', { class: 'card-title', text: current ? `${current.id}. ${current.name}` : 'Ainda não identificada' }),
        next ? el('div', { class: 'card-label', style: 'margin-top:8px', text: 'Próxima etapa sugerida' }) : null,
        next ? el('div', { class: 'card-title', text: `${next.id}. ${next.name}` }) : null,
        next && v.tips[next.id] ? el('div', { class: 'card-tip', text: `Como fazer bem: ${v.tips[next.id]}` }) : null,
        !next ? el('div', { class: 'card-tip', text: 'Todas as etapas do roteiro foram percorridas.' }) : null,
      ]));

      if (a.alerts.length) {
        nodes.push(el('div', { class: 'alerts' }, a.alerts.map((al) =>
          el('div', { class: `alert-item ${al.level}`, 'data-code': al.code }, [
            el('div', { class: 'alert-head' }, [icon('warning', 15), `${al.code} — ${al.name}`]),
            al.message ? el('div', { class: 'alert-msg', text: `${al.at != null ? `[${fmt(al.at)}] ` : ''}${al.message}` }) : null,
            al.evidence ? el('div', { class: 'alert-quote', text: `“${al.evidence}”` }) : null,
            al.tip ? el('div', { class: 'alert-tip', text: `O que fazer: ${al.tip}` }) : null,
          ]))));
      }

      nodes.push(el('div', {}, [
        el('div', { class: 'section-title', text: 'Roteiro (clique para marcar/desmarcar)' }),
        el('div', { class: 'stages' }, a.stages.map((s) => {
          const cls = ['stage'];
          if (s.done) cls.push('done');
          if (s.manual != null) cls.push('manual');
          if (s.id === a.currentId) cls.push('current');
          if (s.id === a.nextId) cls.push('next');
          const title = s.done
            ? s.manual ? 'Marcada manualmente' : `Detectada: “${s.evidence}”`
            : 'Ainda não identificada';
          return el('button', { class: cls.join(' '), type: 'button', title, 'data-stage': s.id, onclick: () => this.h.onStageToggle(s.id) }, [
            el('span', { class: 'mark' }, [icon(s.done ? 'checkCircle' : 'radio', 18)]),
            el('span', { class: 'num', text: s.id }),
            el('span', { class: 'name' }, [s.short, s.outOfOrder ? el('span', { class: 'ooo', text: 'fora de ordem' }) : null]),
            el('span', { class: 'when', text: s.detectedAt != null ? fmt(s.detectedAt) : s.done ? 'manual' : '—' }),
          ]);
        })),
      ]));

      const t = a.talk;
      if (t.consultantPct != null) {
        nodes.push(el('div', {}, [
          el('div', { class: 'section-title', text: 'Tempo de fala' }),
          el('div', { class: 'talk-bar' }, [
            el('span', { class: 'c', style: `width:${t.consultantPct}%` }),
            el('span', { class: 'l', style: `width:${100 - t.consultantPct}%` }),
          ]),
          el('div', { class: 'talk-labels' }, [
            el('span', { text: `${v.consultantName || 'Consultor'} ${t.consultantPct}%` }),
            el('span', { text: `Cliente ${100 - t.consultantPct}%` }),
          ]),
        ]));
      } else {
        nodes.push(el('div', { class: 'hint', text: 'Informe seu nome nas configurações (⚙) para separar consultor e cliente no tempo de fala.' }));
      }

      nodes.push(el('div', {}, [
        el('div', { class: 'section-title', text: 'Perguntas SPIN do consultor' }),
        el('div', { class: 'chips' }, Object.entries(a.spin).map(([k, s]) =>
          el('span', { class: 'chip', title: s.label }, [`${k} · ${s.label} `, el('strong', { text: String(s.count) })]))),
      ]));

      this.condRoot.replaceChildren(...nodes);
      this.conductionView.scrollTop = scrollTop;
    }

    // ------------------------------------------------------------------- feed

    isNearBottom() {
      const f = this.transcriptView;
      return f.scrollHeight - f.scrollTop - f.clientHeight < 48;
    }

    scrollToBottom() {
      this.transcriptView.scrollTop = this.transcriptView.scrollHeight;
      this.jumpBtn.hidden = true;
    }

    /**
     * Aplica um lote de atualizações. Cada view:
     * { id, time, clock, speaker, hue, avatar, text, isStarred, live }
     */
    applyUpdates(views) {
      if (!views.length) return;
      const stick = this.isNearBottom();
      let appended = false;
      for (const v of views) appended = this.upsertRow(v) || appended;
      this.empty.hidden = this.rows.size > 0;
      if (stick) this.scrollToBottom();
      else if (appended && this.panelState.tab === 'transcript') this.jumpBtn.hidden = false;
    }

    resetFeed(views) {
      for (const t of this.liveTimers.values()) clearTimeout(t);
      this.liveTimers.clear();
      for (const r of this.rows.values()) r.row.remove();
      this.rows.clear();
      this.empty.hidden = false;
      this.applyUpdates(views);
      this.scrollToBottom();
    }

    renderAvatar(r, v) {
      const key = `${v.avatar || ''}|${v.speaker}`;
      if (r.avatarKey === key) return;
      r.avatarKey = key;
      let node;
      if (v.avatar) {
        node = el('img', { class: 'avatar', alt: '', referrerpolicy: 'no-referrer', draggable: 'false' });
        node.src = v.avatar;
        node.addEventListener('error', () => {
          const fallback = el('span', { class: 'avatar', text: initials(v.speaker) });
          fallback.style.setProperty('--hue', String(v.hue));
          node.replaceWith(fallback);
          r.avatar = fallback;
        });
      } else {
        node = el('span', { class: 'avatar', text: initials(v.speaker) });
      }
      node.style.setProperty('--hue', String(v.hue));
      r.avatar.replaceWith(node);
      r.avatar = node;
    }

    upsertRow(v) {
      let r = this.rows.get(v.id);
      const isNew = !r;
      if (isNew) {
        const avatar = el('span', { class: 'avatar' });
        const time = el('span', { class: 'time' });
        const speaker = el('span', { class: 'speaker' });
        const text = el('div', { class: 'text' });
        const star = el('button', { class: 'entry-star', type: 'button', onclick: () => this.h.onToggleStar(v.id) });
        const row = el('div', { class: 'entry', 'data-id': v.id }, [
          avatar,
          el('div', { class: 'entry-body' }, [el('div', { class: 'meta' }, [speaker, time]), text]),
          star,
        ]);
        r = { row, avatar, time, speaker, text, star, starred: null, avatarKey: null };
        this.rows.set(v.id, r);
        this.feed.appendChild(row);
      }

      this.renderAvatar(r, v);
      const timeText = `[${v.time}]`;
      if (r.time.textContent !== timeText) r.time.textContent = timeText;
      r.time.title = `Horário: ${v.clock}`;
      if (r.speaker.textContent !== v.speaker) r.speaker.textContent = v.speaker;
      r.speaker.style.setProperty('--hue', String(v.hue));
      const textChanged = r.text.textContent !== v.text;
      if (textChanged) r.text.textContent = v.text;

      if (r.starred !== v.isStarred) {
        r.starred = v.isStarred;
        r.row.classList.toggle('starred', v.isStarred);
        r.star.replaceChildren(icon(v.isStarred ? 'star' : 'starOutline', 16));
        const label = v.isStarred ? 'Remover marcação de momento-chave' : 'Marcar como momento-chave';
        r.star.title = label;
        r.star.setAttribute('aria-label', label);
        r.star.setAttribute('aria-pressed', String(v.isStarred));
      }

      if (v.live && textChanged) {
        r.row.classList.add('live');
        clearTimeout(this.liveTimers.get(v.id));
        this.liveTimers.set(v.id, setTimeout(() => {
          r.row.classList.remove('live');
          this.liveTimers.delete(v.id);
        }, LIVE_MS));
      }
      return isNew;
    }
  }

  Overlay.PANEL_W = PANEL_W;
  Overlay.RAIL_W = RAIL_W;
  MS.Overlay = Overlay;
})(typeof globalThis !== 'undefined' ? globalThis : this);
