/**
 * MeetScore — envio de mensagem no chat do Google Meet (aviso de transparência/LGPD).
 *
 * Abre o painel "Chat com todos" se necessário, preenche a caixa de mensagem
 * como um usuário faria (valor + evento `input`) e clica em "Enviar". Se o
 * painel foi aberto por nós, é fechado em seguida. Seletores em camadas:
 * aria-label (vários idiomas) → ícone Material → estrutura.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const { normalizeSpaces } = MS.utils;

  const CHAT_BTN_RE = /chat com todos|chat with everyone|chatear con todos|chat con todos|discuter avec tous|chat mit allen|chatta con tutti|mensagens na chamada|in-call messages|^chat$/i;
  const INPUT_RE = /enviar (uma )?mensagem|send (a )?message|enviar un mensaje|envoyer un message|nachricht senden|invia un messaggio|mensagem para todos|message to everyone/i;
  const SEND_RE = /^(enviar|send|envoyer|senden|invia)( (uma |a |un )?(mensagem|message|mensaje|messaggio|nachricht))?$/i;
  const CHAT_ICONS = ['chat', 'chat_bubble', 'chat_bubble_outline', 'forum'];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function iconName(btn) {
    const i = btn.querySelector('i, .google-symbols, .material-icons-extended');
    return i ? normalizeSpaces(i.textContent) : '';
  }

  function visible(el) {
    return !!el && el.isConnected && el.getClientRects().length > 0;
  }

  function findChatButton(doc) {
    const d = doc || document;
    const buttons = Array.from(d.querySelectorAll('button, [role="button"]')).filter((b) => !b.closest('meetscore-root'));
    return (
      buttons.find((b) => CHAT_BTN_RE.test(normalizeSpaces(b.getAttribute('aria-label') || b.getAttribute('data-tooltip') || ''))) ||
      buttons.find((b) => CHAT_ICONS.includes(iconName(b))) ||
      null
    );
  }

  function findChatInput(doc) {
    const d = doc || document;
    const fields = Array.from(d.querySelectorAll('textarea, [contenteditable="true"][role="textbox"]')).filter(visible);
    return (
      fields.find((f) => INPUT_RE.test(f.getAttribute('aria-label') || f.getAttribute('placeholder') || '')) ||
      fields.find((f) => f.closest('[role="complementary"], aside')) ||
      null
    );
  }

  function findSendButton(input) {
    let scope = input.parentElement;
    for (let depth = 0; scope && depth < 6; depth++, scope = scope.parentElement) {
      const buttons = Array.from(scope.querySelectorAll('button, [role="button"]'));
      const hit =
        buttons.find((b) => SEND_RE.test(normalizeSpaces(b.getAttribute('aria-label') || ''))) ||
        buttons.find((b) => iconName(b) === 'send');
      if (hit) return hit;
    }
    return null;
  }

  function setValue(input, text) {
    input.focus();
    if (input.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, text);
    } else {
      input.textContent = text;
    }
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function currentValue(input) {
    return input.tagName === 'TEXTAREA' ? input.value : input.textContent;
  }

  async function waitFor(fn, timeoutMs) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const v = fn();
      if (v || Date.now() > end) return v;
      await sleep(120);
    }
  }

  /**
   * Publica `text` no chat da chamada.
   * @returns {Promise<{ok: boolean, reason?: string}>}
   */
  async function postMessage(text) {
    let input = findChatInput();
    let openedBy = null;
    if (!input) {
      const btn = findChatButton();
      if (!btn) return { ok: false, reason: 'Botão do chat não encontrado' };
      btn.click();
      openedBy = btn;
      input = await waitFor(() => findChatInput(), 4000);
      if (!input) return { ok: false, reason: 'Caixa de mensagem do chat não encontrada (o chat pode estar desativado pelo organizador)' };
    }
    setValue(input, text);
    await sleep(200);
    const send = findSendButton(input);
    if (send && !send.disabled && send.getAttribute('aria-disabled') !== 'true') {
      send.click();
    } else {
      for (const type of ['keydown', 'keypress', 'keyup']) {
        input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      }
    }
    const sent = await waitFor(() => normalizeSpaces(currentValue(input)) === '', 2500);
    if (openedBy && openedBy.isConnected) {
      await sleep(300);
      openedBy.click();
    }
    return sent === true ? { ok: true } : { ok: false, reason: 'O Meet não confirmou o envio da mensagem' };
  }

  MS.meetChat = { postMessage, findChatButton, findChatInput, findSendButton };
})(typeof globalThis !== 'undefined' ? globalThis : this);
