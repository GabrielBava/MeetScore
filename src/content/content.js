/**
 * MeetScore — orquestrador do content script no Google Meet.
 *
 * Liga as peças: estado da chamada (meet-dom) → captura (CaptionObserver) →
 * modelo (TranscriptStore) → painel (Overlay) → condução ao vivo
 * (conduction.js) → persistência (storage) e exportação (exporters).
 */
(function (root) {
  'use strict';

  const MS = root.MeetScore;
  const { utils, storage, exporters, meetDom, auditModels, conduction } = MS;
  const { TranscriptStore } = MS.transcript;

  const TICK_MS = 1000;
  const SAVE_EVERY_MS = 3000;
  const CONDUCTION_EVERY_MS = 2000;
  /** Ticks consecutivos fora da chamada para considerar que a pessoa saiu. */
  const LEAVE_CONFIRM_TICKS = 3;
  /** Espera após entrar antes de tentar ligar as legendas sozinho. */
  const AUTO_CC_DELAY_MS = 2500;
  /** Espera após entrar antes de enviar o aviso LGPD automático. */
  const AUTO_NOTICE_DELAY_MS = 8000;
  const NOTES_SAVE_MS = 600;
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
      this.condDirty = true;
      this.lastConductionAt = 0;
      this.lastAnalysis = null;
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
        onPanelChange: (panel) => this.updateSettings({ panel }),
        onCapture: () => this.capture(),
        onChatNotice: () => this.sendNotice(true),
        onDismissNotice: () => this.dismissNotice(),
        onOpenReport: () => this.openReport(),
        onOpenOptions: () => this.notifyBackground({ type: 'ms:open-options' }),
        onModelChange: (id) => this.setModel(id),
        onStageToggle: (id) => this.toggleStage(id),
        onNotesChange: (text) => this.onNotesChange(text),
        onInsertTime: () => this.insertTime(),
      });
      this.overlay.mount(this.settings);
      this.renderConduction();

      this.observer = new MS.CaptionObserver({
        onSegment: (id, data) => this.onSegment(id, data),
      });

      this.onMessage = (msg, _sender, sendResponse) => this.handleMessage(msg, sendResponse);
      chrome.runtime.onMessage.addListener(this.onMessage);
      this.onStorageChanged = (changes, areaName) => this.handleStorageChange(changes, areaName);
      chrome.storage.onChanged.addListener(this.onStorageChanged);
      this.onPageHide = () => {
        this.save(true);
        this.flushNotes();
      };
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
      clearTimeout(this.notesTimer);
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

    handleStorageChange(changes, areaName) {
      if (areaName !== 'local') return;
      if (changes.ms_settings && changes.ms_settings.newValue) {
        const prevName = this.effectiveSelfName();
        const prevConsultant = this.settings.consultantName;
        this.settings = Object.assign({}, this.settings, changes.ms_settings.newValue);
        this.overlay.applySettings(this.settings);
        this.updatePhase(meetDom.getCaptionsState());
        if (this.effectiveSelfName() !== prevName) this.refreshAllRows();
        if (this.settings.consultantName !== prevConsultant) this.condDirty = true;
      }
      const s = this.session;
      if (s) {
        const notesChange = changes[storage.NOTES_PREFIX + s.id];
        if (notesChange && notesChange.newValue && notesChange.newValue.text !== s.notes) {
          s.notes = notesChange.newValue.text;
          this.overlay.setNotes(s.notes);
        }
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
          this.maybeAutoNotice(now);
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
      if (this.session && (this.condDirty || now - this.lastConductionAt >= 10000) && now - this.lastConductionAt >= CONDUCTION_EVERY_MS) {
        this.updateConduction(now);
      }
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
      // Fora de uma sala (página inicial do Meet) o painel fica oculto.
      const onMeetingPage = !!utils.meetingCodeFromPath(location.pathname) || !!this.session;
      this.overlay.setVisible(onMeetingPage && !this.settings.widget.hidden);
      this.updateNoticeUi();
    }

    clockText(now) {
      if (!this.session) return '00:00:00';
      const end = this.session.endedAt || now;
      return utils.formatDuration((end - this.session.startedAt) / 1000);
    }

    elapsedNow() {
      const s = this.session;
      return s ? Math.max(0, Math.floor(((s.endedAt || Date.now()) - s.startedAt) / 1000)) : 0;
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
          autoNoticeTried: false,
          noticeSent: !!(saved && saved.noticeSent),
          noticeDismissed: !!(saved && saved.noticeDismissed),
          modelId: (saved && saved.modelId) || this.settings.defaultModel || 'v1',
          overrides: (saved && saved.overrides) || {},
          avatars: (saved && saved.avatars) || {},
          shots: (saved && saved.shots) || 0,
          notes: '',
          seenAlerts: new Set(),
          store,
        };
        if (saved && saved.entries && saved.entries.length) {
          store.restore(saved.entries);
          this.overlay.toast(`Transcrição retomada (${saved.entries.length} falas)`);
        }
        this.session.notes = await storage.loadNotes(this.session.id).catch(() => '');
        this.overlay.setNotes(this.session.notes);
        this.overlay.setShotCount(this.session.shots);
        this.refreshShotCount();
        this.dirty = true;
        this.condDirty = true;
        this.refreshAllRows();
        this.updateConduction(Date.now(), true);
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
      this.updateConduction(Date.now(), true);
      this.save(true);
      this.flushNotes();
      if (s.store.getEntries().length) {
        this.overlay.toast('Reunião encerrada — gere o relatório com a nota', {
          label: 'Abrir relatório',
          onClick: () => this.openReport(),
        });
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
        this.overlay.toast(ok ? 'Ativando legendas…' : 'Não encontrei o botão CC — clique em CC na barra do Meet ou tecle C');
      }
      setTimeout(() => this.tick(), 600);
    }

    // ------------------------------------------------------- aviso LGPD (chat)

    updateNoticeUi() {
      const s = this.session;
      const prompt =
        !!s && !s.endedAt && this.settings.lgpdNotice === 'ask' && !s.noticeSent && !s.noticeDismissed && !this.noticeInFlight;
      this.overlay.setNoticeState({ prompt, sent: !!(s && s.noticeSent) });
    }

    maybeAutoNotice(now) {
      const s = this.session;
      if (this.settings.lgpdNotice !== 'auto' || s.noticeSent || s.autoNoticeTried) return;
      if (now - s.joinedAt < AUTO_NOTICE_DELAY_MS) return;
      s.autoNoticeTried = true;
      this.sendNotice(false);
    }

    async sendNotice(manual) {
      const s = this.session;
      if (!s || s.endedAt) {
        this.overlay.toast('Entre na reunião para enviar o aviso no chat');
        return;
      }
      if (this.noticeInFlight) return;
      this.noticeInFlight = true;
      this.updateNoticeUi();
      try {
        const res = await MS.meetChat.postMessage(this.settings.lgpdMessage || storage.DEFAULT_LGPD_MESSAGE);
        if (res.ok) {
          s.noticeSent = true;
          this.dirty = true;
          this.overlay.toast('Aviso de transparência enviado no chat');
        } else {
          this.overlay.toast(`Não foi possível enviar o aviso: ${res.reason}`, manual ? null : { label: 'Tentar', onClick: () => this.sendNotice(true) });
        }
      } catch (err) {
        this.overlay.toast('Falha ao enviar o aviso no chat');
        console.warn('[MeetScore] aviso LGPD', err);
      } finally {
        this.noticeInFlight = false;
        this.updateNoticeUi();
      }
    }

    dismissNotice() {
      if (!this.session) return;
      this.session.noticeDismissed = true;
      this.dirty = true;
      this.updateNoticeUi();
    }

    // ---------------------------------------------------------------- captura

    onSegment(segId, data) {
      const s = this.session;
      if (!s || s.endedAt || this.paused) return;
      if (data.avatar && data.speaker && s.avatars[data.speaker] !== data.avatar) {
        s.avatars[data.speaker] = data.avatar;
        this.dirty = true;
      }
      s.store.upsertSegment(segId, data);
    }

    onStoreChange(ev) {
      this.dirty = true;
      this.condDirty = true;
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
        avatar: this.session.avatars[entry.speaker] || '',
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

    // --------------------------------------------------------------- condução

    /** Nome (resolvido) de quem conduz: configuração, ou o próprio usuário. */
    consultantName() {
      return this.settings.consultantName || utils.resolveSpeaker('Você', this.effectiveSelfName());
    }

    isConsultant(name) {
      const c = this.consultantName();
      return name === c || (!this.settings.consultantName && utils.isSelfLabel(name));
    }

    resolvedEntries() {
      const self = this.effectiveSelfName();
      return this.session.store.getEntries().map((e) => Object.assign({}, e, { speaker: utils.resolveSpeaker(e.speaker, self) }));
    }

    updateConduction(now, silent) {
      const s = this.session;
      this.lastConductionAt = now || Date.now();
      this.condDirty = false;
      if (!s) {
        this.lastAnalysis = null;
        this.renderConduction();
        return;
      }
      this.lastAnalysis = conduction.analyzeConduction(this.resolvedEntries(), s.modelId, {
        meetingStartedAt: s.startedAt,
        nowMs: s.endedAt || now || Date.now(),
        isConsultant: (n) => this.isConsultant(n),
        overrides: s.overrides,
        final: !!s.endedAt,
      });
      this.renderConduction();
      if (silent || !this.settings.liveAlerts) {
        for (const a of this.lastAnalysis.alerts) s.seenAlerts.add(a.code);
        return;
      }
      for (const a of this.lastAnalysis.alerts) {
        if (s.seenAlerts.has(a.code)) continue;
        s.seenAlerts.add(a.code);
        this.overlay.toast(`⚠ ${a.code} — ${a.name}`, {
          label: 'Ver',
          onClick: () => this.overlay.selectTab('conduction', true),
        }, 8000);
      }
    }

    renderConduction() {
      const s = this.session;
      const modelId = s ? s.modelId : this.settings.defaultModel || 'v1';
      const model = auditModels.getModel(modelId);
      const tips = {};
      for (const st of model.stages) tips[st.id] = st.rubric[2];
      this.overlay.setConduction({
        modelId,
        models: Object.values(auditModels.MODELS).map((m) => ({ id: m.id, label: m.name })),
        analysis: s ? this.lastAnalysis : null,
        tips,
        consultantName: s ? this.consultantName() : '',
      });
    }

    setModel(id) {
      if (!auditModels.MODELS[id]) return;
      if (!this.session) {
        this.updateSettings({ defaultModel: id }).then(() => this.renderConduction());
        return;
      }
      if (this.session.modelId === id) return;
      this.session.modelId = id;
      this.session.overrides = {};
      this.session.seenAlerts = new Set();
      this.dirty = true;
      this.updateConduction(Date.now(), true);
      this.overlay.toast(`Modelo de condução: ${auditModels.getModel(id).name}`);
    }

    toggleStage(id) {
      const s = this.session;
      if (!s || !this.lastAnalysis) return;
      const stage = this.lastAnalysis.stages.find((x) => x.id === id);
      if (!stage) return;
      const target = !stage.done;
      if (target === stage.auto) delete s.overrides[id];
      else s.overrides[id] = target;
      this.dirty = true;
      this.updateConduction(Date.now(), true);
    }

    // ------------------------------------------------------------------ notas

    onNotesChange(text) {
      const s = this.session;
      if (!s) {
        this.overlay.setNotesSaved('Entre na reunião para salvar');
        return;
      }
      s.notes = text;
      this.overlay.setNotesCount(text);
      this.overlay.setNotesSaved('Salvando…');
      clearTimeout(this.notesTimer);
      this.notesTimer = setTimeout(() => this.flushNotes(), NOTES_SAVE_MS);
    }

    async flushNotes() {
      clearTimeout(this.notesTimer);
      this.notesTimer = null;
      const s = this.session;
      if (!s) return;
      try {
        if ((await storage.loadNotes(s.id)) === s.notes) {
          this.overlay.setNotesSaved(s.notes ? 'Salvo' : '');
          return;
        }
        await storage.saveNotes(s.id, s.notes);
        this.overlay.setNotesSaved(`Salvo às ${utils.formatClock(Date.now()).slice(0, 5)}`);
        // Garante que a reunião exista no índice mesmo sem falas ainda.
        if (!s.store.getEntries().length) this.save(true, true);
      } catch (err) {
        if (contextValid()) this.overlay.setNotesSaved('Erro ao salvar');
      }
    }

    insertTime() {
      if (!this.session) {
        this.overlay.toast('Entre na reunião para fazer anotações');
        return;
      }
      this.overlay.insertIntoNotes(`[${utils.formatDuration(this.elapsedNow())}] `);
    }

    // ----------------------------------------------------------- capturas

    async refreshShotCount() {
      const s = this.session;
      if (!s) return;
      try {
        const res = await chrome.runtime.sendMessage({ type: 'ms:shot-count', meetingId: s.id });
        if (res && typeof res.count === 'number' && this.session === s) {
          s.shots = res.count;
          this.overlay.setShotCount(res.count);
        }
      } catch (_) {
        /* service worker indisponível */
      }
    }

    async capture() {
      const s = this.session;
      if (!s) {
        this.overlay.toast('Entre na reunião para capturar a tela');
        return { ok: false };
      }
      const visible = this.overlay.isVisible();
      const width = visible ? (this.overlay.panelState.collapsed ? MS.Overlay.RAIL_W : MS.Overlay.PANEL_W) : 0;
      let res;
      try {
        res = await chrome.runtime.sendMessage({
          type: 'ms:capture',
          meetingId: s.id,
          at: this.elapsedNow(),
          cropRight: width,
          viewportWidth: window.innerWidth,
        });
      } catch (err) {
        res = { ok: false, reason: 'Extensão indisponível — recarregue a página' };
      }
      if (res && res.ok) {
        s.shots = res.count;
        this.dirty = true;
        this.overlay.setShotCount(res.count);
        this.overlay.toast(`📷 Captura ${res.count} salva em ${utils.formatDuration(this.elapsedNow())}`);
      } else if (res && res.needsPermission) {
        this.overlay.toast(res.reason, { label: 'Opções', onClick: () => this.notifyBackground({ type: 'ms:open-options' }) }, 9000);
      } else {
        this.overlay.toast((res && res.reason) || 'Não foi possível capturar a tela');
      }
      return res || { ok: false };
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
      this.session.overrides = {};
      this.session.seenAlerts = new Set();
      this.save(true);
      this.updateConduction(Date.now(), true);
      this.overlay.toast('Transcrição limpa');
    }

    async updateSettings(partial) {
      this.settings = await storage.saveSettings(partial);
      if ('selfName' in partial || 'consultantName' in partial) {
        this.refreshAllRows();
        this.dirty = true;
        this.condDirty = true;
      }
      if ('hideNativeCaptions' in partial || 'dockPush' in partial) this.overlay.applySettings(this.settings);
    }

    async openReport() {
      if (!this.session) {
        this.notifyBackground({ type: 'ms:open-report', meetingId: '' });
        return;
      }
      this.observer.flush();
      await this.save(true, true);
      await this.flushNotes();
      this.notifyBackground({ type: 'ms:open-report', meetingId: this.session.id });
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
        consultantName: this.consultantName(),
        modelId: s.modelId,
        overrides: s.overrides,
        avatars: s.avatars,
        noticeSent: s.noticeSent,
        noticeDismissed: s.noticeDismissed,
        shots: s.shots,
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
      snap.notes = this.session.notes;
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

    async save(force, evenIfEmpty) {
      const snap = this.snapshot();
      if (!snap || (!force && !this.dirty)) return;
      if (!snap.entries.length && !snap.endedAt && !evenIfEmpty) return; // nada a guardar ainda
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
            shots: s ? s.shots : 0,
            modelId: s ? s.modelId : null,
            progress: this.lastAnalysis ? `${this.lastAnalysis.doneCount}/${this.lastAnalysis.total}` : null,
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
        case 'ms:capture-request':
          this.capture().then((res) => sendResponse({ ok: !!(res && res.ok), count: res && res.count }));
          return true;
        case 'ms:flush':
          this.observer.flush();
          Promise.all([this.save(true), this.flushNotes()]).then(() =>
            sendResponse({ ok: true, meetingId: this.session && this.session.id })
          );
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
