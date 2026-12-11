/* global Sim */
const RunStore = (() => {
  const engine = typeof module === 'undefined' ? Sim : require('./sim.js');
  const memory = new Map();
  const maxRecent = 50;
  let db, opening;
  let writable = true;

  function init() {
    return (opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('warehouse-dispatch', 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        // Keep the v1 summaries. They have no trace and cannot be replayed.
        const runs = database.objectStoreNames.contains('runs')
          ? request.transaction.objectStore('runs')
          : database.createObjectStore('runs', { keyPath: 'id' });
        if (!runs.indexNames.contains('byDate')) runs.createIndex('byDate', 'createdAt');
        if (!database.objectStoreNames.contains('traces')) database.createObjectStore('traces');
      };
      request.onerror = request.onblocked = reject;
      request.onsuccess = () => {
        if (!writable) return request.result.close();
        db = request.result;
        db.onversionchange = () => {
          db.close();
          db = null;
        };
        db.onclose = () => {
          db = null;
        };
        resolve();
      };
    }).catch(() => {
      writable = false;
    }));
  }

  // A request's success can precede a transaction rollback (e.g. quota exceeded).
  function transaction(names, mode, perform) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      tx.onabort = () => reject(tx.error);
      try {
        perform(tx);
        tx.oncomplete = () => resolve();
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }

  async function read(store, operation) {
    if (!db) return;
    try {
      await transaction([store], 'readonly', (tx) => operation(tx.objectStore(store)));
    } catch {
      writable = false;
    }
  }

  function validSummary(item) {
    const { id, createdAt, config, metrics, time, end, policyVersion, modelVersion } = item ?? {};
    return (
      typeof id === 'string' &&
      /^[a-z0-9-]+$/i.test(id) &&
      Number.isSafeInteger(createdAt) &&
      Math.abs(createdAt) <= 8640000000000000 &&
      typeof config?.policy === 'string' &&
      Object.hasOwn(engine.policies, config.policy) &&
      Number.isInteger(config.seed) &&
      Number.isInteger(config.fleet) &&
      Number.isInteger(config.duration) &&
      Number.isInteger(time) &&
      time >= 0 &&
      time <= end &&
      end === config.duration * 60 &&
      [modelVersion, policyVersion].every((v) => typeof v === 'string' && /^[0-9.]+$/.test(v)) &&
      ['confirmed', 'falseAlarms', 'open', 'stranded', 'energy'].every((k) => Number.isFinite(metrics?.[k]))
    );
  }

  function compatible(item) {
    return validSummary(item) && item.format === 2 && engine.supports(item);
  }

  function summary(record) {
    const { id, createdAt, format, modelVersion, policyVersion, config, time, end, metrics, firstFailure } =
      record;
    const compact = { ...metrics };
    delete compact.verificationTimes;
    return {
      id,
      createdAt,
      format,
      modelVersion,
      policyVersion,
      config,
      time,
      end,
      metrics: compact,
      firstFailure,
      scenarioId: record.scenarioId
    };
  }

  async function save(state) {
    // Snapshot before the first await, since the simulation may still be advancing.
    const id =
      globalThis.crypto?.randomUUID?.() ?? [Date.now(), Math.random().toString(36).slice(2)].join('-');
    const record = { ...engine.record(state), id, createdAt: Date.now() };
    const item = summary(record);
    await init();
    if (db && writable) {
      try {
        await transaction(['runs', 'traces'], 'readwrite', (tx) => {
          tx.objectStore('runs').add(item);
          tx.objectStore('traces').add(record, id);
        });
        return item;
      } catch {
        // A failed write must not prevent reads of earlier durable snapshots.
        writable = false;
      }
    }
    memory.set(id, record);
    return structuredClone(item);
  }

  async function list() {
    await init();
    const records = [...memory.values()].slice(-maxRecent).reverse().map(summary);
    await read('runs', (store) => {
      const cursor = store.index('byDate').openCursor(null, 'prev');
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        const item = cursor.result.value;
        if (validSummary(item)) records.push(item);
        if (records.length < maxRecent) cursor.result.continue();
      };
    });
    records.sort((a, b) => b.createdAt - a.createdAt);
    return structuredClone(records.slice(0, maxRecent));
  }

  async function load(id) {
    if (typeof id !== 'string') return null;
    await init();
    let record = structuredClone(memory.get(id));
    if (!record)
      await read('traces', (store) => {
        const request = store.get(id);
        request.onsuccess = () => {
          record = request.result;
        };
      });
    if (!compatible(record) || record.id !== id || !engine.validateRecord(record)) return null;
    return record;
  }

  return {
    init,
    save,
    list,
    load,
    compatible,
    get persistent() {
      return Boolean(db && writable);
    }
  };
})();

if (typeof module !== 'undefined') module.exports = RunStore;
