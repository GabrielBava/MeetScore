'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createZip, crc32 } = require('../../src/shared/zip.js');

/** Lê o diretório central de um ZIP (método "store"). */
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'fim do diretório central não encontrado');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files = [];
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(p, true), 0x02014b50);
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    assert.equal(view.getUint32(local, true), 0x04034b50);
    const lNameLen = view.getUint16(local + 26, true);
    const lExtraLen = view.getUint16(local + 28, true);
    const data = bytes.subarray(local + 30 + lNameLen + lExtraLen, local + 30 + lNameLen + lExtraLen + size);
    files.push({ name, flags, method, crc, size, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

test('crc32 confere com o vetor de teste padrão', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('createZip gera arquivos legíveis com nomes UTF-8 e pastas', () => {
  const img = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const zip = createZip([
    { name: 'transcrição.txt', data: 'Olá, reunião!\n' },
    { name: 'capturas/captura-01.jpg', data: img },
  ]);
  const files = readZip(zip);
  assert.deepEqual(
    files.map((f) => f.name),
    ['transcrição.txt', 'capturas/captura-01.jpg']
  );
  for (const f of files) {
    assert.equal(f.method, 0, 'método store');
    assert.ok(f.flags & 0x800, 'flag UTF-8');
    assert.equal(f.crc, crc32(f.data));
  }
  assert.equal(new TextDecoder().decode(files[0].data), 'Olá, reunião!\n');
  assert.deepEqual(Array.from(files[1].data), Array.from(img));
});
