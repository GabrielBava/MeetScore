/**
 * MeetScore — orquestrador do content script no Google Meet.
 *
 * Liga as peças: detecção de estado da chamada (meet-dom) → captura
 * (CaptionObserver) → modelo (TranscriptStore) → UI (Overlay) → persistência
 * (storage) e exportação (exporters).
 */
(function (root) {
  'use strict';

  const MS = root.MeetScore;
  const { utils, storage, exporters, meetDom } = MS;
  const { TranscriptStore } = MS.transcript;

  const TICK_MS = 1000;
  const SAVE_EVERY_MS = 3000;
  /** Ticks consecutivos fora da chamada para considerar que a pessoa saiu. */
  const LEAVE_CONFIRM_TICKS = 3;
  /** Espera após entrar antes de tentar ligar as legendas sozinho. */
  const AUTO_CC_DELAY_MS = 2500;
  const TEARDOWN_EVENT = 'meetscore:teardown';

  function contextValid() {
    try {
      return !!(root.chrome && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  class App {
    constructor() {
      this.session = null;
      this.paused = false;
      this.dirty = false;
      this.lastSavedAt = 0;
      this.outOfCallTicks = 0;
      this.pendingUi = new Set();
      this.uiTimer = null;
      this.lastPhase = null;
      this.detectedSelfName = '';
      this.starting = false;
      this.destroyed = false;
    }

    async init() {
      // Uma instância antiga (extensão recarregada) deve sair de cena.
      document.dispatchEvent(new CustomEvent(TEARDOWN_EVENT));
      document.querySelectorAll('meetscore-root').forEach((n) => n.remove());
      this.onTeardown = () => this.destroy();
      document.addEventListener(TEARDOWN_EVENT, this.onTeardown);

      this.settings = await storage.getSettings();
      this.overlay = new MS.Overlay({
        onStar: () => this.starCurrent(),
        onToggleStar: (id) => this.session && this.session.store.toggleStar(id),
        onPauseToggle: () => this.togglePause(),
        onEnableCaptions: () => this.enableCaptions(true),
        onExport: (format) => this.exportAs(format),
        onCopy: () => this.copy(),
        onClear: () => this.clearTranscript(),
        onSettingsChange: (partial) => this.updateSettings(partial),
        onWidgetChange: (widget) => this.updateSettings({ widget }),
      });
      this.overlay.mount(this.settings);

      this.observer = new MS.CaptionObserver({
        onSegment: (id, data) => this.onSegment(id, data),
      });

      this.onMessage = (msg, _sender, sendResponse) => this.handleMessage(msg, sendResponse);
      chrome.runtime.onMessage.addListener(this.onMessage);
      this.onStorageChanged = (changes, areaName) => {
        if (areaName === 'local' && changes.ms_settings && changes.ms_settings.newValue) {
          const prevName = this.settings.selfName;
          this.settings = Object.assign({}, this.settings, changes.ms_settings.newValue);
          this.updatePhase(meetDom.getCaptionsState());
          if (this.settings.selfName !== prevName) this.refreshAllRows();
        }
      };
      chrome.storage.onChanged.addListener(this.onStorageChanged);
      this.onPageHide = () => this.save(true);
      window.addEventListener('pagehide', this.onPageHide);
      document.addEventListener('visibilitychange', this.onPageHide);

      this.interval = setInterval(() => this.tick(), TICK_MS);
      this.tick();
    }

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      clearInterval(this.interval);
      clearTimeout(this.uiTimer);
      if (this.observer) this.observer.detach();
      if (this.overlay) this.overlay.destroy();
      document.removeEventListener(TEARDOWN_EVENT, this.onTeardown);
      window.removeEventListener('pagehide', this.onPageHide);
      document.removeEventListener('visibilitychange', this.onPageHide);
      try {
        chrome.runtime.onMessage.removeListener(this.onMessage);
        chrome.storage.onChanged.removeListener(this.onStorageChanged);
      } catch (_) {
        /* contexto já invalidado */
      }
    }

    // ------------------------------------------------------------------ ciclo

    tick() {
      if (!contextValid()) {
        this.destroy();
        return;
      }
      const now = Date.now();
      const code = utils.meetingCodeFromPath(location.pathname);
      const captions = meetDom.getCaptionsState();
      const inCall = !!code && (meetDom.isInCall() || (captions === 'on' && meetDom.getMeetingPhase() === 'meeting'));
      this.detectedSelfName = meetDom.getSelfName() || this.detectedSelfName;

      // Mudou de sala sem recarregar a página.
      if (this.session && code !== this.session.code) this.endSession();

      if (inCall) {
        this.outOfCallTicks = 0;
        if (!this.session && !this.starting) {
          this.startSession(code);
        } else if (this.session && this.session.endedAt) {
          this.reopenSession();
        }
        if (this.session && !this.session.endedAt) {
          this.observer.ensureAttached();
          this.maybeAutoEnableCaptions(captions, now);
          if (!this.session.titleFromDom) {
            const title = meetDom.getMeetingTitle();
            if (title && title !== code) {
              this.session.title = title;
              this.session.titleFromDom = true;
              this.dirty = true;
            }
          }
        }
      } else if (this.session && !this.session.endedAt) {
        this.outOfCallTicks += 1;
        if (this.outOfCallTicks >= LEAVE_CONFIRM_TICKS) this.endSession();
      }

      this.updatePhase(captions);
      this.overlay.setClock(this.clockText(now));
      this.overlay.setDetectedSelfName(this.detectedSelfName);
      if (this.dirty && now - this.lastSavedAt >= SAVE_EVERY_MS) this.save();
    }

    updatePhase(captions) {
      let phase = 'waiting';
      if (this.session) {
        if (this.session.endedAt) phase = 'ended';
        else if (this.paused) phase = 'paused';
        else if (captions === 'on' || (captions === 'unknown' && this.observer.hasVisibleCaptions())) {
          phase = 'recording';
        } else phase = 'captions-off';
      }
      if (phase !== this.lastPhase) {
        this.lastPhase = phase;
        this.overlay.setPhase(phase);
        this.notifyBackground({ type: 'ms:status', phase });
      }
      // Fora de uma sala (página inicial do Meet) o widget fica oculto.
      const onMeetingPage = !!utils.meetingCodeFromPath(location.pathname) || !!this.session;
      this.overlay.setVisible(onMeetingPage && !this.settings.widget.hidden);
    }

    clockText(now) {
      if (!this.session) return '00:00:00';
      const end = this.session.endedAt || now;
      return utils.formatDuration((end - this.session.startedAt) / 1000);
    }

    // ---------------------------------------------------------------- sessão

    async startSession(code) {
      this.starting = true;
      try {
        let saved = null;
        try {
          saved = await storage.findResumable(code);
        } catch (err) {
          console.warn('[MeetScore] não foi possível consultar reuniões salvas', err);
        }
        if (this.destroyed || this.session) return;
        const startedAt = saved ? saved.startedAt : Date.now();
        const store = new TranscriptStore({
          meetingStartedAt: startedAt,
          onChange: (ev) => this.onStoreChange(ev),
        });
        this.session = {
          id: saved ? saved.id : utils.uid('m'),
          code,
          title: (saved && saved.title) || code,
          titleFromDom: false,
          startedAt,
          endedAt: null,
          joinedAt: Date.now(),
          autoCcTried: false,
          store,
        };
        if (saved && saved.entries && saved.entries.length) {
          store.restore(saved.entries);
          this.overlay.toast(`Transcrição retomada (${saved.entries.length} falas)`);
        }
        this.dirty = true;
        this.refreshAllRows();
      } finally {
        this.starting = false;
      }
    }

    /** Voltou para a mesma sala depois de sair (botão "Participar novamente"). */
    reopenSession() {
      this.session.endedAt = null;
      this.session.joinedAt = Date.now();
      this.session.autoCcTried = false;
      this.dirty = true;
      this.overlay.toast('Captura retomada nesta reunião');
    }

    endSession() {
      const s = this.session;
      if (!s || s.endedAt) return;
      this.observer.flush();
      s.endedAt = Date.now();
      s.store.sealEntries();
      this.observer.detach();
      this.paused = false;
      this.save(true);
      if (s.store.getEntries().length) {
        this.overlay.toast('Reunião encerrada — exporte sua transcrição');
      }
    }

    maybeAutoEnableCaptions(captions, now) {
      const s = this.session;
      if (s.autoCcTried || !this.settings.autoEnableCaptions || captions === 'on') return;
      if (now - s.joinedAt < AUTO_CC_DELAY_MS) return;
      s.autoCcTried = true;
      if (meetDom.enableCaptions()) this.overlay.toast('Legendas ativadas para a captura');
    }

    enableCaptions(manual) {
      const ok = meetDom.enableCaptions();
      if (manual) {
        this.overlay.toast(
          ok ? 'Ativando legendas…' : 'Não encontrei o botão CC — clique em CC na barra do Meet ou tecle C'
        );
      }
      setTimeout(() => this.tick(), 600);
    }

    // ---------------------------------------------------------------- captura

    onSegment(segId, data) {
      const s = this.session;
      if (!s || s.endedAt || this.paused) return;
      s.store.upsertSegment(segId, data);
    }

    onStoreChange(ev) {
      this.dirty = true;
      if (ev.type === 'cleared' || ev.type === 'restored') {
        this.refreshAllRows();
        return;
      }
      if (ev.type === 'star-pending') {
        this.overlay.toast('A próxima fala será marcada como momento-chave');
        return;
      }
      if (ev.entry) this.queueRow(ev.entry.id);
    }

    queueRow(id) {
      this.pendingUi.add(id);
      if (this.uiTimer) return;
      this.uiTimer = setTimeout(() => this.flushUi(), 120);
    }

    flushUi() {
      this.uiTimer = null;
      if (!this.session) return;
      const ids = this.pendingUi;
      this.pendingUi = new Set();
      const views = this.session.store
        .getEntries()
        .filter((e) => ids.has(e.id))
        .map((e) => this.entryView(e, true));
      this.overlay.applyUpdates(views);
      this.updateStats();
    }

    refreshAllRows() {
      if (!this.overlay) return;
      const entries = this.session ? this.session.store.getEntries() : [];
      this.overlay.resetFeed(entries.map((e) => this.entryView(e, false)));
      this.updateStats();
    }

    effectiveSelfName() {
      return (this.settings && this.settings.selfName) || this.detectedSelfName || '';
    }

    entryView(entry, live) {
      const store = this.session.store;
      const speaker = utils.resolveSpeaker(entry.speaker, this.effectiveSelfName());
      return {
        id: entry.id,
        time: utils.formatDuration(store.elapsedSeconds(entry.startedAt)),
        clock: utils.formatClock(entry.startedAt),
        speaker,
        hue: utils.speakerHue(speaker),
        text: entry.text,
        isStarred: !!entry.isStarred,
        live,
      };
    }

    updateStats() {
      const entries = this.session ? this.session.store.getEntries() : [];
      const self = this.effectiveSelfName();
      const people = new Set(entries.map((e) => utils.resolveSpeaker(e.speaker, self)));
      this.overlay.setStats({ entries: entries.length, participants: people.size });
    }

    // ---------------------------------------------------------------- ações

    starCurrent() {
      if (!this.session) {
        this.overlay.toast('Entre na reunião para marcar momentos');
        return;
      }
      this.observer.flush();
      const entry = this.session.store.starCurrent();
      if (entry) {
        const v = this.entryView(entry, false);
        this.overlay.toast(`★ Momento marcado em ${v.time} — ${v.speaker}`);
      }
    }

    togglePause() {
      if (!this.session || this.session.endedAt) return;
      this.paused = !this.paused;
      this.observer.setPaused(this.paused);
      if (this.paused) this.session.store.sealEntries();
      this.overlay.toast(this.paused ? 'Captura pausada' : 'Captura retomada');
      this.updatePhase(meetDom.getCaptionsState());
    }

    clearTranscript() {
      if (!this.session) return;
      this.session.store.clear();
      this.save(true);
      this.overlay.toast('Transcrição limpa');
    }

    async updateSettings(partial) {
      this.settings = await storage.saveSettings(partial);
      if ('selfName' in partial) {
        this.refreshAllRows();
        this.dirty = true;
      }
    }

    /** Snapshot serializável da reunião atual (para salvar/exportar). */
    snapshot() {
      const s = this.session;
      if (!s) return null;
      return {
        id: s.id,
        code: s.code,
        title: s.title,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        updatedAt: Date.now(),
        selfName: this.effectiveSelfName(),
        entries: s.store.toJSON(),
      };
    }

    exportOptions() {
      return { selfName: this.effectiveSelfName(), now: Date.now() };
    }

    liveSnapshot() {
      if (!this.session) return null;
      this.observer.flush();
      const snap = this.snapshot();
      snap.live = !snap.endedAt;
      return snap;
    }

    exportAs(format) {
      const snap = this.liveSnapshot();
      if (!snap || !snap.entries.length) {
        this.overlay.toast('Ainda não há falas para exportar');
        return;
      }
      const name = exporters.download(snap, format, this.exportOptions());
      this.overlay.toast(`Arquivo gerado: ${name}`);
      this.save(true);
    }

    async copy() {
      const snap = this.liveSnapshot();
      if (!snap || !snap.entries.length) {
        this.overlay.toast('Ainda não há falas para copiar');
        return;
      }
      const ok = await exporters.copyText(exporters.toPlainText(snap, this.exportOptions()));
      this.overlay.toast(ok ? 'Transcrição copiada!' : 'Não foi possível copiar');
    }

    async save(force) {
      const snap = this.snapshot();
      if (!snap || (!force && !this.dirty)) return;
      if (!snap.entries.length && !snap.endedAt) return; // nada a guardar ainda
      this.dirty = false;
      this.lastSavedAt = Date.now();
      try {
        await storage.saveMeeting(snap);
      } catch (err) {
        this.dirty = true;
        if (contextValid()) console.warn('[MeetScore] falha ao salvar transcrição', err);
      }
    }

    // ------------------------------------------------------------- mensagens

    notifyBackground(msg) {
      try {
        chrome.runtime.sendMessage(msg).catch(() => {});
      } catch (_) {
        /* sem service worker disponível */
      }
    }

    handleMessage(msg, sendResponse) {
      if (!msg || typeof msg.type !== 'string') return false;
      switch (msg.type) {
        case 'ms:get-status': {
          const s = this.session;
          sendResponse({
            phase: this.lastPhase || 'waiting',
            code: s ? s.code : utils.meetingCodeFromPath(location.pathname),
            meetingId: s ? s.id : null,
            entries: s ? s.store.getEntries().length : 0,
            clock: this.clockText(Date.now()),
            visible: this.overlay.isVisible(),
          });
          return false;
        }
        case 'ms:toggle-widget': {
          const visible = !this.overlay.isVisible();
          this.updateSettings({ widget: { hidden: !visible } }).then(() => {
            this.overlay.setVisible(visible);
            sendResponse({ visible });
          });
          return true; // resposta assíncrona
        }
        case 'ms:star':
          this.starCurrent();
          sendResponse({ ok: true });
          return false;
        case 'ms:flush':
          this.observer.flush();
          this.save(true).then(() => sendResponse({ ok: true, meetingId: this.session && this.session.id }));
          return true;
        default:
          return false;
      }
    }
  }

  const app = new App();
  app.init().catch((err) => console.error('[MeetScore] falha ao iniciar', err));
  MS.app = app;
})(typeof globalThis !== 'undefined' ? globalThis : this);
