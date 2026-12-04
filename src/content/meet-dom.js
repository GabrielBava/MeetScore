/**
 * MeetScore — conhecimento sobre o DOM do Google Meet.
 *
 * O Meet usa classes ofuscadas que mudam sem aviso. Por isso toda a leitura
 * do DOM passa por aqui e segue camadas de fallback:
 *   1. atributos estáveis de acessibilidade (role/aria-label/aria-pressed);
 *   2. classes conhecidas (lista em SELECTORS — atualize aqui quando o Meet mudar);
 *   3. heurística estrutural (bloco = [avatar+nome] + [texto]).
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const { normalizeSpaces } = MS.utils;

  const SELECTORS = {
    /** Rótulos da região de legendas nos idiomas mais comuns. */
    captionRegionLabel: /legenda|caption|subt[ií]tulo|sous-titre|untertitel|sottotitol/i,
    /** Contêiner das legendas (`.a4cQT` em uso em dez/2026). */
    legacyContainers: ['.a4cQT', '[jsname="dsyhDe"]', '.iOzk7'],
    blocks: '.TBMuR, .bj4p3b, .nMcdL',
    speaker: '.NWpY1d, .KcIKyf, .zs7s8d, .jxFHg',
    text: '.ygicle, .bh44bd, .iTTPOb, .VbkSUe, .CNusmb',
    icons: 'i.google-symbols, i.google-material-icons, .google-symbols, .material-icons-extended',
    selfName: '[data-self-name]',
    meetingTitle: '[data-meeting-title]:not([data-meeting-title=""])',
    meetingTitleText: '.Jyj1Td',
    /** Presente na antessala (tela de "Pedir para participar"). */
    lobbyMarker: '[data-meeting-code]',
    /** Presente depois que a pessoa sai/cai da chamada. */
    afterMeetingMarker: '[data-is-connection-lost]',
  };

  /** Ícones (ligaduras Material) do botão de legendas. */
  const CC_ICON_ON = 'closed_caption';
  const CC_ICON_OFF = 'closed_caption_off';
  const CC_ICON_TRANSLATE = 'translate_cc';

  const LEAVE_RE = /leave call|sair da chamada|sair da reuni|salir de la (llamada|reuni)|quitter l.appel|anruf verlassen|abbandona la chiamata/i;
  const CAPTION_BTN_RE = /legenda|caption|subt[ií]tulo|sous-titre|untertitel|sottotitol/i;
  const CAPTION_BTN_EXCLUDE_RE = /config|setting|ajuste|idioma|language|langue|sprache|tradu|translat|estilo|style/i;
  // Verbos que indicam a AÇÃO do botão (verificar "desativar" antes de "ativar").
  const TURN_OFF_RE = /turn off|desativar|desactivar|désactiver|deaktivieren|disattiva|hide|ocultar/i;
  const TURN_ON_RE = /turn on|\bativar|\bactivar|\bactiver|aktivieren|\battiva|\bshow|\bmostrar/i;

  function isControl(el) {
    return el.tagName === 'BUTTON' || el.getAttribute('role') === 'button';
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.getClientRects().length === 0) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    // A barra escondida pelo próprio MeetScore (opção "ocultar legendas") conta como visível.
    const hiddenByUs =
      el.ownerDocument.documentElement.classList.contains('ms-hide-captions') && el.closest('[data-ms-captions]');
    return hiddenByUs ? true : style.opacity !== '0';
  }

  /** Foto do participante no bloco de legenda (URL http(s) ou data:image). */
  function extractAvatar(block) {
    const img = block.querySelector('img');
    const src = img ? img.currentSrc || img.src || '' : '';
    return /^(https?:|data:image\/)/.test(src) ? src : '';
  }

  /** Texto de um elemento, inserindo espaço entre spans irmãos quando falta. */
  function extractText(el) {
    if (!el) return '';
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let out = '';
    let prevParent = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const v = node.nodeValue;
      if (!v) continue;
      if (out && node.parentNode !== prevParent && !/\s$/.test(out) && !/^\s/.test(v)) out += ' ';
      out += v;
      prevParent = node.parentNode;
    }
    return normalizeSpaces(out);
  }

  // ------------------------------------------------------------- legendas

  /**
   * Interpreta um bloco de legenda. Retorna { speaker, text, avatar } ou null.
   * O Meet exibe a foto e o nome de quem fala ao lado de cada bloco: é essa
   * associação nativa da interface que identifica o falante.
   * @param {Element} block
   */
  function parseBlock(block) {
    if (!block || isControl(block)) return null;

    // Camada 2: classes conhecidas.
    const speakerEl = block.querySelector(SELECTORS.speaker);
    const textEl = Array.from(block.querySelectorAll(SELECTORS.text)).find(
      (t) => !speakerEl || (!speakerEl.contains(t) && !t.contains(speakerEl))
    );
    if (speakerEl && textEl) {
      const speaker = normalizeSpaces(speakerEl.textContent);
      const text = extractText(textEl);
      if (speaker && text && speaker.length <= 80) return { speaker, text, avatar: extractAvatar(block) };
    }

    // Camada 3: estrutura — 1º filho com texto = nome; demais = fala.
    const textual = Array.from(block.children).filter(
      (c) => !isControl(c) && normalizeSpaces(c.textContent)
    );
    if (textual.length < 2) return null;
    const speaker = normalizeSpaces(textual[0].textContent);
    const text = normalizeSpaces(textual.slice(1).map(extractText).join(' '));
    if (!speaker || !text || speaker.length > 80) return null;
    return { speaker, text, avatar: extractAvatar(block) };
  }

  function findCaptionContainer(doc) {
    const d = doc || document;
    // Camada 1: região acessível rotulada como legendas.
    for (const region of d.querySelectorAll('div[role="region"][aria-label]')) {
      if (SELECTORS.captionRegionLabel.test(region.getAttribute('aria-label') || '')) return region;
    }
    // Camada 2: contêineres conhecidos de versões anteriores do Meet.
    for (const sel of SELECTORS.legacyContainers) {
      const el = d.querySelector(sel);
      if (el) return el;
    }
    // Camada 3: região focável que contenha blocos com cara de legenda.
    for (const region of d.querySelectorAll('div[role="region"][tabindex="0"]')) {
      if (findBlocks(region).length) return region;
    }
    return null;
  }

  /** Blocos de legenda (um por fala/participante) dentro do contêiner. */
  function findBlocks(container) {
    if (!container) return [];
    const matches = Array.from(container.querySelectorAll(SELECTORS.blocks));
    // Mantém só o bloco mais externo, caso duas classes conhecidas se aninhem.
    const known = matches.filter((b) => !matches.some((o) => o !== b && o.contains(b)) && parseBlock(b));
    if (known.length) return known;

    // Estrutural: elemento (até 4 níveis abaixo) com mais filhos "bloco".
    let best = [];
    const visit = (el, depth) => {
      const kids = Array.from(el.children).filter((k) => !isControl(k));
      const blocks = kids.filter((k) => k.children.length >= 2 && parseBlock(k));
      if (blocks.length > best.length) best = blocks;
      if (depth < 4) for (const k of kids) visit(k, depth + 1);
    };
    visit(container, 0);
    return best;
  }

  // --------------------------------------------------------- estado da call

  function iconElements(name, doc) {
    const d = doc || document;
    return Array.from(d.querySelectorAll(SELECTORS.icons)).filter(
      (i) => normalizeSpaces(i.textContent) === name
    );
  }

  function labeledButtons(doc) {
    return Array.from((doc || document).querySelectorAll('button[aria-label], [role="button"][aria-label]'));
  }

  function findLeaveButton(doc) {
    const byLabel = labeledButtons(doc).find((b) => LEAVE_RE.test(b.getAttribute('aria-label')));
    if (byLabel) return byLabel;
    const icon = iconElements('call_end', doc)[0];
    return icon ? icon.closest('button, [role="button"]') : null;
  }

  /** 'lobby' | 'after' | 'meeting' — pela presença de marcadores do Meet. */
  function getMeetingPhase(doc) {
    const d = doc || document;
    if (d.querySelector(SELECTORS.afterMeetingMarker)) return 'after';
    if (d.querySelector(SELECTORS.lobbyMarker)) return 'lobby';
    return 'meeting';
  }

  function isInCall(doc) {
    if (getMeetingPhase(doc) !== 'meeting') return false;
    const btn = findLeaveButton(doc);
    return !!(btn && btn.isConnected);
  }

  function isRendered(el) {
    return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
  }

  /** Botão de CC identificado pelo ícone: { button, state } ou null. */
  function findCaptionsToggleByIcon(doc) {
    const icons = (doc || document).querySelectorAll('button i.google-symbols, button i.google-material-icons');
    for (const icon of icons) {
      const button = icon.closest('button');
      if (!button || button.closest('[role="dialog"]') || !isRendered(button)) continue;
      const name = normalizeSpaces(icon.textContent);
      if (name === CC_ICON_ON) return { button, state: 'on' };
      if (name === CC_ICON_OFF) return { button, state: 'off' };
      const pressed = button.getAttribute('aria-pressed');
      if (name === CC_ICON_TRANSLATE && (pressed === 'true' || pressed === 'false')) {
        return { button, state: pressed === 'true' ? 'on' : 'off' };
      }
    }
    return null;
  }

  function findCaptionsButton(doc) {
    const byIcon = findCaptionsToggleByIcon(doc);
    if (byIcon) return byIcon.button;
    const candidates = labeledButtons(doc).filter((b) => {
      const label = b.getAttribute('aria-label') || '';
      return CAPTION_BTN_RE.test(label) && !CAPTION_BTN_EXCLUDE_RE.test(label);
    });
    const withState = candidates.find(
      (b) => b.hasAttribute('aria-pressed') || b.querySelector(SELECTORS.icons)
    );
    if (withState || candidates[0]) return withState || candidates[0];
    const icon = iconElements('closed_caption_off', doc)[0] || iconElements('closed_caption', doc)[0];
    return icon ? icon.closest('button, [role="button"]') : null;
  }

  /** 'on' | 'off' | 'unknown' */
  function getCaptionsState(doc) {
    const byIcon = findCaptionsToggleByIcon(doc);
    if (byIcon) return byIcon.state;
    const btn = findCaptionsButton(doc);
    if (btn) {
      const pressed = btn.getAttribute('aria-pressed');
      if (pressed === 'true') return 'on';
      if (pressed === 'false') return 'off';
      const label = btn.getAttribute('aria-label') || '';
      if (TURN_OFF_RE.test(label)) return 'on';
      if (TURN_ON_RE.test(label)) return 'off';
      const icon = btn.querySelector(SELECTORS.icons);
      if (icon && normalizeSpaces(icon.textContent) === CC_ICON_OFF) return 'off';
    }
    const region = findCaptionContainer(doc);
    if (region && isVisible(region) && findBlocks(region).length) return 'on';
    return 'unknown';
  }

  /** Tenta ligar as legendas clicando no botão CC do Meet. */
  function enableCaptions(doc) {
    if (getCaptionsState(doc) === 'on') return true;
    const btn = findCaptionsButton(doc);
    if (!btn) return false;
    btn.click();
    return true;
  }

  /** Nome real do próprio usuário, se o Meet o expuser (ignora "Você"/"You"). */
  function getSelfName(doc) {
    for (const el of (doc || document).querySelectorAll(SELECTORS.selfName)) {
      const name = normalizeSpaces(el.getAttribute('data-self-name'));
      if (name && !MS.utils.isSelfLabel(name)) return name;
    }
    return '';
  }

  function getMeetingTitle(doc) {
    const d = doc || document;
    const el = d.querySelector(SELECTORS.meetingTitle);
    const fromAttr = el ? normalizeSpaces(el.getAttribute('data-meeting-title')) : '';
    if (fromAttr) return fromAttr;
    const textEl = d.querySelector(SELECTORS.meetingTitleText);
    const fromText = textEl ? normalizeSpaces(textEl.textContent) : '';
    if (fromText) return fromText;
    const t = normalizeSpaces(d.title).replace(/^(google\s+)?meet\s*[-–—:]\s*/i, '');
    return /^(google\s+)?meet$/i.test(t) ? '' : t;
  }

  MS.meetDom = {
    SELECTORS,
    extractText,
    parseBlock,
    findCaptionContainer,
    findBlocks,
    isInCall,
    getMeetingPhase,
    findLeaveButton,
    findCaptionsButton,
    getCaptionsState,
    enableCaptions,
    getSelfName,
    getMeetingTitle,
    isVisible,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
