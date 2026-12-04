/**
 * MeetScore — widget flutuante (Shadow DOM) exibido sobre o Google Meet.
 *
 * Arrastável pelo cabeçalho, minimizável para uma "pílula", com feed em tempo
 * real, marcação de momento-chave e exportação. Não conhece o Meet nem o
 * modelo de dados: recebe "views" prontas e devolve ações por callbacks.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const { icon, logo } = MS.icons;

  const PHASE_LABELS = {
    waiting: 'Aguardando a chamada',
    'captions-off': 'Legendas desligadas',
    recording: 'Gravando transcrição',
    paused: 'Pausado',
    ended: 'Reunião encerrada',
  };
  const LIVE_MS = 2500;
  const MARGIN = 8;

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

  class Overlay {
    /**
     * @param {object} handlers
     *   onStar(), onToggleStar(id), onPauseToggle(), onEnableCaptions(),
     *   onExport(format), onCopy(), onClear(), onSettingsChange(partial),
     *   onWidgetChange(widgetState)
     */
    constructor(handlers) {
      this.h = handlers;
      this.rows = new Map();
      this.liveTimers = new Map();
      this.widget = { x: null, y: null, minimized: false, hidden: false };
      this.phase = 'waiting';
      this.onResize = () => this.clampIntoView();
    }

    // ---------------------------------------------------------------- montagem

    mount(settings) {
      this.host = document.createElement('meetscore-root');
      this.host.setAttribute('data-meetscore', '');
      this.shadow = this.host.attachShadow({ mode: 'open' });
      this.shadow.appendChild(el('style', { text: MS.overlayStyles }));

      this.panel = this.buildPanel();
      this.pill = this.buildPill();
      this.toastEl = el('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
      this.shadow.append(this.panel, this.pill, this.toastEl);

      // Atalhos do Meet (ex.: "c" liga/desliga legendas) não podem disparar
      // enquanto a pessoa digita no widget.
      for (const type of ['keydown', 'keyup', 'keypress']) {
        this.shadow.addEventListener(type, (e) => {
          const t = e.composedPath()[0];
          if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) e.stopPropagation();
        });
      }

      document.documentElement.appendChild(this.host);
      this.applySettings(settings || {});
      window.addEventListener('resize', this.onResize);
    }

    buildPanel() {
      // Cabeçalho
      this.dot = el('span', { class: 'dot' });
      this.statusText = el('span', { text: PHASE_LABELS.waiting });
      this.pauseBtn = el('button', {
        class: 'icon-btn',
        type: 'button',
        title: 'Pausar captura',
        'aria-label': 'Pausar captura',
        'aria-pressed': 'false',
        onclick: () => this.h.onPauseToggle(),
      });
      this.pauseBtn.appendChild(icon('pause'));
      this.settingsBtn = el(
        'button',
        {
          class: 'icon-btn',
          type: 'button',
          title: 'Configurações',
          'aria-label': 'Configurações',
          'aria-expanded': 'false',
          onclick: () => this.toggleSettings(),
        },
        [icon('settings')]
      );
      const minimizeBtn = el(
        'button',
        {
          class: 'icon-btn',
          type: 'button',
          title: 'Minimizar',
          'aria-label': 'Minimizar',
          onclick: () => this.setMinimized(true),
        },
        [icon('minimize')]
      );
      this.header = el('div', { class: 'header' }, [
        el('div', { class: 'brand' }, [logo(20), 'MeetScore']),
        el('div', { class: 'status' }, [this.dot, this.statusText]),
        el('div', { class: 'spacer' }),
        el('div', { class: 'header-actions' }, [this.pauseBtn, this.settingsBtn, minimizeBtn]),
      ]);
      this.attachDrag(this.header, this.header);

      // Alerta de legendas desligadas
      this.alert = el('div', { class: 'alert', role: 'alert', hidden: true }, [
        icon('captions', 20),
        el('div', { class: 'alert-body' }, [
          el('div', { class: 'alert-title', text: 'Legendas desativadas' }),
          el('div', {
            text: 'Ative as legendas (CC) do Meet para iniciar a captura. Atalho: tecla C.',
          }),
          el(
            'button',
            { class: 'btn btn-primary', type: 'button', onclick: () => this.h.onEnableCaptions() },
            [icon('captions', 16), 'Ativar legendas']
          ),
        ]),
      ]);

      // Configurações
      this.nameInput = el('input', {
        type: 'text',
        maxlength: '80',
        autocomplete: 'off',
        spellcheck: 'false',
        oninput: () => {
          clearTimeout(this.nameTimer);
          this.nameTimer = setTimeout(
            () => this.h.onSettingsChange({ selfName: this.nameInput.value.trim() }),
            400
          );
        },
      });
      this.autoCcInput = el('input', {
        type: 'checkbox',
        onchange: () => this.h.onSettingsChange({ autoEnableCaptions: this.autoCcInput.checked }),
      });
      this.clearBtn = el('button', {
        class: 'btn danger',
        type: 'button',
        text: 'Limpar transcrição atual',
        onclick: () => this.confirmClear(),
      });
      this.settings = el('div', { class: 'settings', hidden: true }, [
        el('label', { class: 'field' }, ['Seu nome na transcrição (substitui “Você”)', this.nameInput]),
        el('label', { class: 'check' }, [this.autoCcInput, 'Ativar legendas automaticamente ao entrar']),
        this.clearBtn,
      ]);

      // Feed
      this.empty = el('div', { class: 'empty' }, [
        icon('captions', 28),
        el('div', { text: 'As falas aparecerão aqui em tempo real assim que alguém falar.' }),
      ]);
      this.feed = el('div', {
        class: 'feed',
        role: 'log',
        'aria-label': 'Transcrição em tempo real',
        onscroll: () => {
          if (this.isNearBottom()) this.jumpBtn.hidden = true;
        },
      });
      this.feed.appendChild(this.empty);
      this.jumpBtn = el(
        'button',
        { class: 'jump', type: 'button', hidden: true, onclick: () => this.scrollToBottom() },
        [icon('arrowDown', 14), 'Novas falas']
      );

      // Rodapé
      this.countEl = el('span', { text: '0 falas' });
      this.peopleEl = el('span', { text: '0 participantes' });
      this.clockEl = el('span', { class: 'clock', text: '00:00:00' });
      this.starBtn = el(
        'button',
        {
          class: 'star-btn',
          type: 'button',
          title: 'Destaca a fala em andamento (atalho: Alt+Shift+M)',
          onclick: () => this.h.onStar(),
        },
        [icon('star', 18), 'Marcar momento-chave']
      );
      const actionBtn = (label, iconName, onclick, title) =>
        el('button', { class: 'btn', type: 'button', title, onclick }, [icon(iconName, 15), label]);
      this.actionBtns = [
        actionBtn('Copiar', 'copy', () => this.h.onCopy(), 'Copiar transcrição'),
        actionBtn('TXT', 'download', () => this.h.onExport('txt'), 'Baixar em .TXT'),
        actionBtn('MD', 'download', () => this.h.onExport('md'), 'Baixar em .MD'),
        actionBtn('JSON', 'download', () => this.h.onExport('json'), 'Exportar JSON estruturado'),
      ];

      const footer = el('div', { class: 'footer' }, [
        el('div', { class: 'stats' }, [
          this.countEl,
          el('span', { class: 'sep', text: '·' }),
          this.peopleEl,
          el('span', { class: 'sep', text: '·' }),
          this.clockEl,
        ]),
        this.starBtn,
        el('div', { class: 'actions' }, this.actionBtns),
      ]);

      return el('div', { class: 'panel', 'data-phase': 'waiting' }, [
        this.header,
        this.alert,
        this.settings,
        el('div', { class: 'feed-wrap' }, [this.feed, this.jumpBtn]),
        footer,
      ]);
    }

    buildPill() {
      this.pillDot = el('span', { class: 'dot' });
      this.pillClock = el('span', { class: 'clock', text: '00:00:00' });
      const pill = el(
        'div',
        {
          class: 'pill',
          role: 'button',
          tabindex: '0',
          hidden: true,
          title: 'Expandir MeetScore',
          'aria-label': 'Expandir MeetScore',
          'data-phase': 'waiting',
          onkeydown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              this.setMinimized(false);
            }
          },
        },
        [this.pillDot, el('strong', { text: 'MeetScore' }), this.pillClock, icon('expand', 14)]
      );
      this.attachDrag(pill, pill, () => this.setMinimized(false));
      return pill;
    }

    destroy() {
      window.removeEventListener('resize', this.onResize);
      for (const t of this.liveTimers.values()) clearTimeout(t);
      clearTimeout(this.toastTimer);
      clearTimeout(this.nameTimer);
      clearTimeout(this.clearTimer);
      if (this.host) this.host.remove();
      this.host = null;
    }

    // --------------------------------------------------------- posição/arrasto

    attachDrag(handle, surface, onClick) {
      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const interactive = e.composedPath().find(
          (n) => n instanceof Element && n.matches('button, input, label, a')
        );
        if (interactive && interactive !== handle) return;
        const rect = this.host.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        let moved = false;
        handle.setPointerCapture(e.pointerId);
        const move = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (!moved && Math.hypot(dx, dy) < 4) return;
          moved = true;
          surface.classList.add('dragging');
          this.setPosition(rect.left + dx, rect.top + dy);
        };
        const end = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', end);
          handle.removeEventListener('pointercancel', end);
          surface.classList.remove('dragging');
          if (moved) this.persistWidget();
          else if (onClick) onClick();
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
      });
    }

    setPosition(x, y) {
      const rect = this.host.getBoundingClientRect();
      const w = rect.width || 380;
      const h = rect.height || 200;
      const maxX = Math.max(MARGIN, window.innerWidth - w - MARGIN);
      const maxY = Math.max(MARGIN, window.innerHeight - h - MARGIN);
      const nx = Math.round(Math.min(Math.max(MARGIN, x), maxX));
      const ny = Math.round(Math.min(Math.max(MARGIN, y), maxY));
      this.host.style.left = `${nx}px`;
      this.host.style.top = `${ny}px`;
      this.widget.x = nx;
      this.widget.y = ny;
      this.toastEl.classList.toggle('below', ny < 56);
    }

    clampIntoView() {
      if (!this.host) return;
      const rect = this.host.getBoundingClientRect();
      this.setPosition(rect.left, rect.top);
    }

    persistWidget() {
      const { x, y, minimized } = this.widget;
      this.h.onWidgetChange({ x, y, minimized });
    }

    // ----------------------------------------------------------- estado geral

    applySettings(settings) {
      const w = Object.assign({}, this.widget, settings.widget || {});
      this.widget = w;
      this.panel.hidden = !!w.minimized;
      this.pill.hidden = !w.minimized;
      this.host.hidden = !!w.hidden;
      // Posição padrão: canto superior direito.
      const x = w.x == null ? window.innerWidth - 380 - 16 : w.x;
      const y = w.y == null ? 16 : w.y;
      requestAnimationFrame(() => this.setPosition(x, y));
      this.setPosition(x, y);
      if (this.shadow.activeElement !== this.nameInput) this.nameInput.value = settings.selfName || '';
      this.autoCcInput.checked = settings.autoEnableCaptions !== false;
    }

    setDetectedSelfName(name) {
      this.nameInput.placeholder = name ? `Detectado: ${name}` : 'Ex.: Ana Souza';
    }

    setMinimized(minimized) {
      const rect = this.host.getBoundingClientRect();
      const anchorRight = rect.right;
      this.widget.minimized = !!minimized;
      this.panel.hidden = !!minimized;
      this.pill.hidden = !minimized;
      // Mantém a borda direita no lugar ao alternar (o widget nasce à direita).
      const newRect = this.host.getBoundingClientRect();
      this.setPosition(anchorRight - newRect.width, rect.top);
      if (!minimized) this.scrollToBottom();
      this.persistWidget();
    }

    setVisible(visible) {
      if (this.isVisible() === !!visible) return;
      this.host.hidden = !visible;
      if (visible) this.clampIntoView();
    }

    isVisible() {
      return !!this.host && !this.host.hidden;
    }

    toggleSettings() {
      const open = this.settings.hidden;
      this.settings.hidden = !open;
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
      this.pill.dataset.phase = phase;
      this.statusText.textContent = PHASE_LABELS[phase] || phase;
      this.alert.hidden = phase !== 'captions-off';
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
      this.pillClock.textContent = text;
    }

    setStats({ entries, participants }) {
      this.countEl.textContent = `${entries} ${entries === 1 ? 'fala' : 'falas'}`;
      this.peopleEl.textContent = `${participants} ${participants === 1 ? 'participante' : 'participantes'}`;
      for (const b of this.actionBtns) b.disabled = entries === 0;
    }

    toast(message) {
      this.toastEl.textContent = message;
      this.toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 2600);
    }

    // ------------------------------------------------------------------- feed

    isNearBottom() {
      const f = this.feed;
      return f.scrollHeight - f.scrollTop - f.clientHeight < 48;
    }

    scrollToBottom() {
      this.feed.scrollTop = this.feed.scrollHeight;
      this.jumpBtn.hidden = true;
    }

    /**
     * Aplica um lote de atualizações. Cada view:
     * { id, time, clock, speaker, hue, text, isStarred, live }
     */
    applyUpdates(views) {
      if (!views.length) return;
      const stick = this.isNearBottom();
      let appended = false;
      for (const v of views) appended = this.upsertRow(v) || appended;
      this.empty.hidden = this.rows.size > 0;
      if (stick) this.scrollToBottom();
      else if (appended) this.jumpBtn.hidden = false;
    }

    /** Recria o feed do zero (restauração, troca de nome, limpeza). */
    resetFeed(views) {
      for (const t of this.liveTimers.values()) clearTimeout(t);
      this.liveTimers.clear();
      for (const r of this.rows.values()) r.row.remove();
      this.rows.clear();
      this.empty.hidden = false;
      this.applyUpdates(views);
      this.scrollToBottom();
    }

    upsertRow(v) {
      let r = this.rows.get(v.id);
      const isNew = !r;
      if (isNew) {
        const time = el('span', { class: 'time' });
        const speaker = el('span', { class: 'speaker' });
        const text = el('span', { class: 'text' });
        const star = el('button', {
          class: 'entry-star',
          type: 'button',
          onclick: () => this.h.onToggleStar(v.id),
        });
        const row = el('div', { class: 'entry', 'data-id': v.id }, [
          el('div', { class: 'line' }, [time, speaker, text]),
          star,
        ]);
        r = { row, time, speaker, text, star, starred: null };
        this.rows.set(v.id, r);
        this.feed.appendChild(row);
      }

      const timeText = `[${v.time}]`;
      if (r.time.textContent !== timeText) r.time.textContent = timeText;
      r.time.title = `Horário: ${v.clock}`;
      const speakerText = `${v.speaker}:`;
      if (r.speaker.textContent !== speakerText) r.speaker.textContent = speakerText;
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
        this.liveTimers.set(
          v.id,
          setTimeout(() => {
            r.row.classList.remove('live');
            this.liveTimers.delete(v.id);
          }, LIVE_MS)
        );
      }
      return isNew;
    }
  }

  MS.Overlay = Overlay;
})(typeof globalThis !== 'undefined' ? globalThis : this);
