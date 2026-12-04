'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const exporters = require('../../src/shared/exporters.js');
const utils = require('../../src/shared/utils.js');

const T0 = new Date(2026, 11, 4, 14, 30, 0).getTime(); // horário local

const meeting = {
  code: 'abc-defg-hij',
  title: 'Reunião comercial ACME',
  startedAt: T0,
  endedAt: T0 + 42 * 60 * 1000 + 10 * 1000,
  entries: [
    { speaker: 'Você', startedAt: T0 + 5000, updatedAt: T0 + 9000, text: 'Bom dia, tudo bem?', isStarred: false },
    { speaker: 'Maria Lima', startedAt: T0 + 75000, updatedAt: T0 + 90000, text: 'Tudo ótimo.', isStarred: true },
    { speaker: 'Você', startedAt: T0 + 3725000, updatedAt: T0 + 3730000, text: 'Fechado então!', isStarred: false },
  ],
};

test('JSON estruturado segue exatamente o contrato da Fase 2', () => {
  const json = exporters.toStructuredJSON(meeting, { selfName: 'Carlos Vendedor' });
  assert.deepEqual(Object.keys(json), ['meeting_metadata', 'transcript']);
  assert.deepEqual(Object.keys(json.meeting_metadata), ['date', 'duration_seconds', 'participants']);
  assert.equal(json.meeting_metadata.date, utils.toLocalISO(T0));
  assert.match(json.meeting_metadata.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  assert.equal(json.meeting_metadata.duration_seconds, 42 * 60 + 10);
  assert.deepEqual(json.meeting_metadata.participants, ['Carlos Vendedor', 'Maria Lima']);

  assert.equal(json.transcript.length, 3);
  for (const t of json.transcript) {
    assert.deepEqual(Object.keys(t), ['speaker', 'start_time', 'elapsed_seconds', 'text', 'is_starred']);
  }
  assert.deepEqual(json.transcript[1], {
    speaker: 'Maria Lima',
    start_time: '00:01:15',
    elapsed_seconds: 75,
    text: 'Tudo ótimo.',
    is_starred: true,
  });
  assert.equal(json.transcript[2].start_time, '01:02:05');
});

test('sem nome configurado, "Você" é mantido', () => {
  const json = exporters.toStructuredJSON(meeting, {});
  assert.equal(json.transcript[0].speaker, 'Você');
});

test('TXT traz tempo decorrido, horário e marca de momento-chave', () => {
  const txt = exporters.toPlainText(meeting, { selfName: 'Carlos' });
  assert.match(txt, /Duração: 00:42:10/);
  assert.match(txt, /\[00:00:05 \| 14:30:05\] Carlos: Bom dia, tudo bem\?/);
  assert.match(txt, /\[00:01:15 \| 14:31:15\] ★ Maria Lima: Tudo ótimo\./);
});

test('Markdown lista momentos-chave e escapa caracteres especiais', () => {
  const md = exporters.toMarkdown(
    Object.assign({}, meeting, {
      entries: meeting.entries.concat([
        { speaker: 'Maria Lima', startedAt: T0 + 80000, text: 'preço *especial* | 10%', isStarred: false },
      ]),
    }),
    {}
  );
  assert.match(md, /^# Transcrição — Reunião comercial ACME/);
  assert.match(md, /## ⭐ Momentos-chave\n\n- \*\*\[00:01:15\]\*\* Maria Lima — “Tudo ótimo\.”/);
  assert.match(md, /preço \\\*especial\\\* \\\| 10%/);
});

test('reunião em andamento usa "agora" para a duração', () => {
  const live = Object.assign({}, meeting, { endedAt: null, live: true });
  const json = exporters.toStructuredJSON(live, { now: T0 + 600000 });
  assert.equal(json.meeting_metadata.duration_seconds, 600);
});

test('nome de arquivo', () => {
  assert.equal(exporters.fileName(meeting, 'json'), 'MeetScore_abc-defg-hij_2026-12-04_14h30.json');
});

test('utils: duração, código da sala e falante próprio', () => {
  assert.equal(utils.formatDuration(75), '00:01:15');
  assert.equal(utils.formatDuration(90061), '25:01:01');
  assert.equal(utils.meetingCodeFromPath('/abc-defg-hij'), 'abc-defg-hij');
  assert.equal(utils.meetingCodeFromPath('/abc-defg-hij?authuser=1'), 'abc-defg-hij');
  assert.equal(utils.meetingCodeFromPath('/landing'), null);
  assert.equal(utils.resolveSpeaker('You', 'Carlos'), 'Carlos');
  assert.equal(utils.resolveSpeaker('Maria', 'Carlos'), 'Maria');
});
