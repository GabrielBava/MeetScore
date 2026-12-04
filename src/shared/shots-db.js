/**
 * MeetScore — capturas de tela no IndexedDB da extensão.
 *
 * Usado pelo service worker (grava) e pelas páginas da extensão (relatório e
 * popup: listam e apagam). O content script NÃO acessa este banco: no Meet,
 * o IndexedDB seria o da página do Google.
 *
 * Registro: { id, meetingId, at (s desde o início), takenAt (epoch ms), type, width, height, blob }
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const DB_NAME = 'meetscore';
  const STORE = 'shots';

  let dbPromise = null;
  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('meetingId', 'meetingId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
    return dbPromise;
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let result;
      Promise.resolve(fn(store, (v) => (result = v))).catch(reject);
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  function add(shot) {
    return tx('readwrite', (store) => {
      store.put(shot);
    });
  }

  function listByMeeting(meetingId) {
    return tx('readonly', (store, done) => {
      const req = store.index('meetingId').getAll(meetingId);
      req.onsuccess = () => done((req.result || []).sort((a, b) => a.takenAt - b.takenAt));
    });
  }

  function countByMeeting(meetingId) {
    return tx('readonly', (store, done) => {
      const req = store.index('meetingId').count(meetingId);
      req.onsuccess = () => done(req.result || 0);
    });
  }

  function remove(id) {
    return tx('readwrite', (store) => {
      store.delete(id);
    });
  }

  function deleteByMeeting(meetingId) {
    return tx('readwrite', (store) => {
      const req = store.index('meetingId').openKeyCursor(IDBKeyRange.only(meetingId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
    });
  }

  /** Remove capturas de reuniões que não existem mais (descartadas ou excluídas). */
  function prune(validMeetingIds) {
    const keep = new Set(validMeetingIds);
    return tx('readwrite', (store, done) => {
      let removed = 0;
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          done(removed);
          return;
        }
        if (!keep.has(cursor.value.meetingId)) {
          cursor.delete();
          removed += 1;
        }
        cursor.continue();
      };
    });
  }

  MS.shotsDb = { open, add, listByMeeting, countByMeeting, remove, deleteByMeeting, prune };
})(typeof globalThis !== 'undefined' ? globalThis : this);
