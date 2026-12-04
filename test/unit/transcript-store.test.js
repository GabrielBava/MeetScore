'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TranscriptStore } = require('../../src/shared/transcript-store.js');

const T0 = Date.UTC(2026, 11, 4, 17, 0, 0);

function stream(store, segId, speaker, text, startMs, stepMs) {
  const words = text.split(' ');
  let t = startMs;
  for (let i = 1; i <= words.length; i++) {
    store.upsertSegment(segId, { speaker, text: words.slice(0, i).join(' '), timestamp: t });
    t += stepMs || 300;
  }
  return t;
}

test('atualizações palavra a palavra viram UMA entrada (sem duplicar linhas)', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0 });
  stream(store, 's1', 'Ana', 'Bom dia pessoal, tudo bem com vocês?', T0 + 5000);
  const entries = store.getEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].speaker, 'Ana');
  assert.equal(entries[0].text, 'Bom dia pessoal, tudo bem com vocês?');
  assert.equal(store.elapsedSeconds(entries[0].startedAt), 5);
});

test('troca de falante cria nova entrada; volta do falante cria outra', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0 });
  let t = stream(store, 's1', 'Ana', 'Olá Bruno', T0);
  t = stream(store, 's2', 'Bruno', 'Oi Ana tudo certo', t + 500);
  stream(store, 's3', 'Ana', 'Vamos começar', t + 500);
  assert.deepEqual(
    store.getEntries().map((e) => [e.speaker, e.text]),
    [
      ['Ana', 'Olá Bruno'],
      ['Bruno', 'Oi Ana tudo certo'],
      ['Ana', 'Vamos começar'],
    ]
  );
});

test('segmentos consecutivos do mesmo falante com pausa curta são agrupados', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0, mergeGapMs: 15000 });
  let t = stream(store, 's1', 'Ana', 'Primeira parte.', T0);
  stream(store, 's2', 'Ana', 'Segunda parte.', t + 3000);
  assert.equal(store.getEntries().length, 1);
  assert.equal(store.getEntries()[0].text, 'Primeira parte. Segunda parte.');
});

test('pausa longa do mesmo falante inicia um novo bloco', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0, mergeGapMs: 15000 });
  const t = stream(store, 's1', 'Ana', 'Primeira parte.', T0);
  stream(store, 's2', 'Ana', 'Depois de um tempo.', t + 20000);
  assert.equal(store.getEntries().length, 2);
});

test('bloco muito longo não absorve novos segmentos', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0, maxEntryDurationMs: 60000, mergeGapMs: 15000 });
  store.upsertSegment('s1', { speaker: 'Ana', text: 'início', timestamp: T0 });
  store.upsertSegment('s1', { speaker: 'Ana', text: 'início longo', timestamp: T0 + 59000 });
  store.upsertSegment('s2', { speaker: 'Ana', text: 'novo', timestamp: T0 + 61000 });
  assert.equal(store.getEntries().length, 2);
});

test('fala sobreposta: atualização tardia vai para a entrada certa', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0 });
  store.upsertSegment('a', { speaker: 'Ana', text: 'Eu acho', timestamp: T0 });
  store.upsertSegment('b', { speaker: 'Bruno', text: 'Só um', timestamp: T0 + 200 });
  store.upsertSegment('a', { speaker: 'Ana', text: 'Eu acho que sim', timestamp: T0 + 400 });
  store.upsertSegment('b', { speaker: 'Bruno', text: 'Só um minuto', timestamp: T0 + 600 });
  assert.deepEqual(
    store.getEntries().map((e) => e.text),
    ['Eu acho que sim', 'Só um minuto']
  );
});

test('re-renderização do Meet (mesmo texto em elemento novo) não duplica', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0 });
  stream(store, 's1', 'Ana', 'Nossa empresa atua há quinze anos no mercado', T0);
  store.upsertSegment('s9', {
    speaker: 'Ana',
    text: 'Nossa empresa atua há quinze anos no mercado',
    timestamp: T0 + 10000,
  });
  store.upsertSegment('s9', {
    speaker: 'Ana',
    text: 'Nossa empresa atua há quinze anos no mercado brasileiro',
    timestamp: T0 + 10300,
  });
  assert.equal(store.getEntries().length, 1);
  assert.equal(store.getEntries()[0].text, 'Nossa empresa atua há quinze anos no mercado brasileiro');
});

test('marcar momento-chave estrela a fala em andamento; sem falas, a próxima', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0 });
  assert.equal(store.starCurrent(), null);
  store.upsertSegment('s1', { speaker: 'Ana', text: 'Apresentação', timestamp: T0 });
  assert.equal(store.getEntries()[0].isStarred, true, 'estrela pendente aplicada');

  store.upsertSegment('s2', { speaker: 'Bruno', text: 'Fechamento', timestamp: T0 + 1000 });
  const starred = store.starCurrent();
  assert.equal(starred.speaker, 'Bruno');
  store.toggleStar(starred.id);
  assert.equal(starred.isStarred, false);
});

test('serializa e restaura; entradas restauradas não recebem novos segmentos', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0 });
  stream(store, 's1', 'Ana', 'Antes do reload', T0);
  const saved = store.toJSON();
  const store2 = new TranscriptStore({ meetingStartedAt: T0 });
  store2.restore(saved);
  store2.upsertSegment('n1', { speaker: 'Ana', text: 'Depois', timestamp: T0 + 2000 });
  assert.deepEqual(
    store2.getEntries().map((e) => e.text),
    ['Antes do reload', 'Depois']
  );
});

test('sealEntries (pausa) força nova entrada mesmo do mesmo falante', () => {
  const store = new TranscriptStore({ meetingStartedAt: T0 });
  store.upsertSegment('s1', { speaker: 'Ana', text: 'Antes', timestamp: T0 });
  store.sealEntries();
  store.upsertSegment('s2', { speaker: 'Ana', text: 'Depois', timestamp: T0 + 1000 });
  assert.equal(store.getEntries().length, 2);
});
