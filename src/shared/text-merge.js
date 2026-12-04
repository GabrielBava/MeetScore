/**
 * MeetScore — fusão incremental do texto de uma legenda.
 *
 * O Google Meet reescreve o mesmo bloco de legenda várias vezes por segundo:
 *   1. cresce palavra a palavra ("Bom" -> "Bom dia" -> "Bom dia, pessoal");
 *   2. corrige palavras já exibidas (pontuação, acentos, "mas" -> "mais");
 *   3. em falas longas, remove o início do bloco (janela deslizante) para
 *      caber na tela.
 *
 * `mergeCaptionText(acumulado, textoAtualDoDOM)` devolve o melhor texto
 * completo do bloco: substitui o trecho visível (o DOM é a verdade para o que
 * está na tela) e preserva o que o Meet já descartou do início.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const utils = MS.utils || (typeof require === 'function' ? require('./utils.js') : null);
  const { normalizeSpaces, tokenize, wordKey } = utils;

  /** Proporção mínima de palavras coincidentes para aceitar um alinhamento. */
  const MIN_SCORE = 0.6;
  /** Quantas palavras além do tamanho do texto novo procurar no acumulado. */
  const SEARCH_SLACK = 40;

  /**
   * Procura em que posição de `prevKeys` o texto novo começa.
   * Retorna { index, score, matches, firstWordMatches } ou null.
   */
  function findOverlap(prevKeys, nextKeys) {
    const minOverlap = Math.min(3, nextKeys.length, prevKeys.length);
    if (minOverlap === 0) return null;

    const start = Math.max(1, prevKeys.length - nextKeys.length - SEARCH_SLACK);
    const candidates = [0];
    for (let i = start; i < prevKeys.length; i++) candidates.push(i);

    let best = null;
    for (const i of candidates) {
      const overlapLen = Math.min(prevKeys.length - i, nextKeys.length);
      if (overlapLen < minOverlap) continue;

      const firstWordMatches = prevKeys[i] === nextKeys[0];
      // Fora do início exigimos uma âncora: 1ª ou 2ª palavra precisa bater,
      // senão palavras comuns ("que", "é") gerariam alinhamentos falsos.
      if (i > 0 && !firstWordMatches && prevKeys[i + 1] !== nextKeys[1]) continue;

      let matches = 0;
      for (let j = 0; j < overlapLen; j++) {
        if (prevKeys[i + j] === nextKeys[j]) matches++;
      }
      const score = matches / overlapLen;
      if (
        !best ||
        score > best.score + 1e-9 ||
        (Math.abs(score - best.score) <= 1e-9 && matches > best.matches)
      ) {
        best = { index: i, score, matches, firstWordMatches };
      }
    }
    return best;
  }

  /**
   * @param {string} prev Texto acumulado do bloco até agora.
   * @param {string} next Texto que o bloco exibe agora no DOM.
   * @returns {string} Texto completo e atualizado do bloco.
   */
  function mergeCaptionText(prev, next) {
    const p = normalizeSpaces(prev);
    const n = normalizeSpaces(next);
    if (!n) return p; // bloco esvaziado momentaneamente: mantém o que temos
    if (!p || n === p || n.startsWith(p)) return n; // primeiro texto ou só cresceu

    const pw = tokenize(p);
    const nw = tokenize(n);
    const best = findOverlap(pw.map(wordKey), nw.map(wordKey));

    if (best && best.score >= MIN_SCORE) {
      if (best.index === 0) return n; // mesma origem: correções/crescimento
      // Janela deslizou: mantém o início que o Meet já descartou do DOM.
      // Se a 1ª palavra visível veio cortada, preserva a versão completa.
      const head = best.firstWordMatches ? pw.slice(0, best.index) : pw.slice(0, best.index + 1);
      const tail = best.firstWordMatches ? nw : nw.slice(1);
      return head.concat(tail).join(' ');
    }

    // Sem alinhamento confiável. Texto bem menor = o Meet limpou o bloco e
    // recomeçou (fala muito longa); caso contrário é uma reescrita/correção.
    if (nw.length < pw.length * 0.5) return `${p} ${n}`;
    return n;
  }

  const api = { mergeCaptionText, findOverlap, MIN_SCORE };
  MS.textMerge = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
