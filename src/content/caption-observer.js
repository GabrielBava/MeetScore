/**
 * MeetScore — motor de captura em tempo real.
 *
 * Observa o contêiner de legendas com MutationObserver e, no máximo a cada
 * `throttleMs`, lê todos os blocos visíveis. Cada elemento de bloco recebe um
 * id estável (WeakMap), então atualizações palavra a palavra do mesmo bloco
 * viram SUBSTITUIÇÕES do mesmo segmento no TranscriptStore — nunca linhas
 * novas.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const dom = MS.meetDom;

  class CaptionObserver {
    /**
     * @param {object} opts
     * @param {(segId: string, data: {speaker: string, text: string, avatar: string, timestamp: number}) => void} opts.onSegment
     * @param {number} [opts.throttleMs]
     */
    constructor(opts) {
      this.onSegment = opts.onSegment;
      this.throttleMs = opts.throttleMs || 150;
      this.ids = new WeakMap();
      this.ignored = new WeakSet();
      this.nextId = 0;
      this.container = null;
      this.mutationObserver = null;
      this.timer = null;
      this.paused = false;
      this.lastBlockCount = 0;
    }

    /** Garante que estamos observando o contêiner atual. Retorna true se sim. */
    ensureAttached() {
      if (this.container && this.container.isConnected) return true;
      this.detach();
      const container = dom.findCaptionContainer();
      if (!container) return false;
      this.container = container;
      // Marca o contêiner para a opção "ocultar a barra de legendas do Meet".
      container.setAttribute('data-ms-captions', '');
      // E a moldura dele (fundo/bordas do Meet): ancestrais que só contêm as legendas.
      let frame = container;
      for (let i = 0; i < 2; i++) {
        const parent = frame.parentElement;
        if (!parent || parent === document.body || parent.children.length !== 1) break;
        frame = parent;
      }
      if (frame !== container) frame.setAttribute('data-ms-captions-frame', '');
      this.mutationObserver = new MutationObserver(() => this.schedule());
      this.mutationObserver.observe(container, { childList: true, subtree: true, characterData: true });
      this.schedule();
      return true;
    }

    isAttached() {
      return !!(this.container && this.container.isConnected);
    }

    /** Há legendas visíveis sendo exibidas agora? */
    hasVisibleCaptions() {
      return this.isAttached() && dom.isVisible(this.container) && this.lastBlockCount > 0;
    }

    detach() {
      if (this.mutationObserver) this.mutationObserver.disconnect();
      this.mutationObserver = null;
      this.container = null;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    }

    schedule() {
      if (this.timer) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.process();
      }, this.throttleMs);
    }

    /** Lê todos os blocos e repassa o texto atual de cada um. */
    process() {
      if (!this.container) return;
      const now = Date.now();
      const blocks = dom.findBlocks(this.container);
      this.lastBlockCount = blocks.length;
      for (const block of blocks) {
        let id = this.ids.get(block);
        if (!id) {
          this.nextId += 1;
          id = `seg-${this.nextId}`;
          this.ids.set(block, id);
          if (this.paused) this.ignored.add(block);
        }
        if (this.paused || this.ignored.has(block)) continue;
        const parsed = dom.parseBlock(block);
        if (!parsed) continue;
        try {
          this.onSegment(id, { speaker: parsed.speaker, text: parsed.text, avatar: parsed.avatar, timestamp: now });
        } catch (err) {
          console.error('[MeetScore] falha ao processar legenda', err);
        }
      }
    }

    /**
     * Pausa/retoma. Blocos presentes na tela no momento da pausa ou da
     * retomada são ignorados para sempre: nada falado durante a pausa entra
     * na transcrição.
     */
    setPaused(paused) {
      this.paused = !!paused;
      if (this.container) {
        for (const block of dom.findBlocks(this.container)) this.ignored.add(block);
      }
      if (!this.paused) this.schedule();
    }

    /** Processa imediatamente o que estiver pendente (antes de exportar). */
    flush() {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.process();
    }
  }

  MS.CaptionObserver = CaptionObserver;
})(typeof globalThis !== 'undefined' ? globalThis : this);
