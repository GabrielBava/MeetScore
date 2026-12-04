'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeCaptionText } = require('../../src/shared/text-merge.js');

test('primeiro texto e crescimento palavra a palavra', () => {
  assert.equal(mergeCaptionText('', 'Bom'), 'Bom');
  assert.equal(mergeCaptionText('Bom', 'Bom dia'), 'Bom dia');
  assert.equal(mergeCaptionText('Bom dia', 'Bom dia, pessoal'), 'Bom dia, pessoal');
});

test('texto vazio momentâneo não apaga o que já foi capturado', () => {
  assert.equal(mergeCaptionText('Bom dia', ''), 'Bom dia');
});

test('correções de pontuação, acento e palavras no meio substituem o texto', () => {
  assert.equal(
    mergeCaptionText('eu acho que nos podemos fazer isso amanha', 'Eu acho que nós podemos fazer isso amanhã.'),
    'Eu acho que nós podemos fazer isso amanhã.'
  );
  assert.equal(
    mergeCaptionText('a gente pode mas tarde conversar sobre o', 'A gente pode mais tarde conversar sobre o preço'),
    'A gente pode mais tarde conversar sobre o preço'
  );
});

test('texto que encolhe (Meet removeu a última palavra) segue o DOM', () => {
  assert.equal(mergeCaptionText('vamos fechar o', 'vamos fechar'), 'vamos fechar');
});

test('janela deslizante: o Meet descarta o início e o acumulado é preservado', () => {
  const full = Array.from({ length: 60 }, (_, i) => `palavra${i}`);
  const prev = full.slice(0, 50).join(' ');
  // DOM agora mostra só as palavras 30..59 (descartou 0..29 e cresceu 10)
  const next = full.slice(30, 60).join(' ');
  assert.equal(mergeCaptionText(prev, next), full.join(' '));
});

test('janela deslizante com correção no trecho visível', () => {
  const prev = 'um dois três quatro cinco seis sete oito nove dez onze doze';
  const next = 'sete oito nove dez onze doze treze'; // cresceu, início cortado
  assert.equal(mergeCaptionText(prev, next), 'um dois três quatro cinco seis sete oito nove dez onze doze treze');
  const corrected = 'sete oito nove, dez, onze e doze treze catorze';
  assert.equal(
    mergeCaptionText(prev, corrected),
    'um dois três quatro cinco seis sete oito nove, dez, onze e doze treze catorze'
  );
});

test('repetições não confundem o alinhamento', () => {
  assert.equal(mergeCaptionText('sim sim sim', 'sim sim sim sim'), 'sim sim sim sim');
  assert.equal(mergeCaptionText('a b c d a b c d e', 'a b c d e f'), 'a b c d a b c d e f');
});

test('primeira palavra visível cortada ao meio mantém a versão completa', () => {
  const prev = 'nós entendemos que o projeto precisa de mais prazo para';
  const next = 'demos que o projeto precisa de mais prazo para entregar';
  assert.equal(mergeCaptionText(prev, next), 'nós entendemos que o projeto precisa de mais prazo para entregar');
});

test('bloco limpo e reiniciado pelo Meet (sem sobreposição) é anexado', () => {
  const prev = 'então a proposta comercial inclui implantação treinamento e suporte por doze meses completos';
  assert.equal(mergeCaptionText(prev, 'Alguma dúvida?'), `${prev} Alguma dúvida?`);
});

test('reescrita completa de um trecho curto segue o DOM', () => {
  assert.equal(mergeCaptionText('Hora de', 'Agora deu certo'), 'Agora deu certo');
});
