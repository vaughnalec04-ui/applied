// Store the inputs and a result snapshot. Replaying a matching version regenerates
// the entire workload from config.seed, independent of the browser frame rate.
const RunStore = (() => {
  const modelVersion = '1.0';
  const versions = { nearest: '1.0', battery: '1.0', priority: '1.0', auction: '1.0' };
  const policyVersion = (policy) => versions[policy];
  let db,
    opening,
    sequence = 0;
  let recent = [];

  function valid(record) {
    const { id, createdAt, config, time, end, metrics, firstFailure } = record ?? {};
    return (
      typeof id === 'string' &&
      /^[a-z0-9-]+$/i.test(id) &&
      Number.isSafeInteger(createdAt) &&
      Math.abs(createdAt) <= 8640000000000000 &&
      typeof config?.policy === 'string' &&
      Object.hasOwn(versions, config.policy) &&
      Object.keys(Sim.defaults).every((key) => key === 'policy' || Number.isFinite(config[key])) &&
      Number.isInteger(time) &&
      time >= 0 &&
      time <= end &&
      end === config.duration * 60 &&
      [record.modelVersion, record.policyVersion].every(
        (v) => typeof v === 'string' && /^[0-9.]+$/.test(v)
      ) &&
      ['confirmed', 'falseAlarms', 'open', 'stranded', 'energy'].every((k) =>
        Number.isFinite(metrics?.[k])
      ) &&
      (metrics.mean === null || Number.isFinite(metrics.mean)) &&
      (firstFailure === null ||
        ['robot', 'alert', 'start', 'end'].every((k) => Number.isInteger(firstFailure?.[k])))
    );
  }

  function compatible(record) {
    if (
      !valid(record) ||
      record.modelVersion !== modelVersion ||
      record.policyVersion !== policyVersion(record.config.policy)
    )
      return false;
    try {
      Sim.create(record.config); // Keep the simulator's parameter checks authoritative.
      return true;
    } catch {
      return false;
    }
  }

  function fallback() {
    db?.close();
    db = null;
  }

  function init() {
    return (opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('warehouse-dispatch', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('runs', { keyPath: 'id' });
        store.createIndex('byDate', 'createdAt');
      };
      request.onerror = request.onblocked = reject;
      request.onsuccess = () => {
        if (db === null) return request.result.close(); // Open was previously blocked.
        db = request.result;
        db.onversionchange = fallback;
        resolve();
      };
    }).catch(fallback));
  }

  // Wait for commit, since a successful request can still be rolled back.
  async function transaction(mode, operate) {
    await init();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction('runs', mode);
      tx.oncomplete = () => resolve();
      tx.onabort = reject;
      operate(tx.objectStore('runs'));
    }).catch(fallback);
  }

  async function list() {
    const records = [];
    await transaction('readonly', (store) => {
      const request = store.index('byDate').openCursor(null, 'prev');
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (valid(cursor.value)) records.push(cursor.value);
        if (records.length < 50) cursor.continue();
      };
    });
    if (db) recent = records;
    return structuredClone(recent);
  }

  async function save(state) {
    // Snapshot before the first await. The simulation may keep advancing.
    const createdAt = Date.now();
    const record = {
      id:
        globalThis.crypto?.randomUUID?.() ??
        [createdAt, ++sequence, Math.random().toString(36).slice(2)].join('-'),
      createdAt,
      modelVersion,
      policyVersion: policyVersion(state.config.policy),
      config: { ...state.config },
      time: state.time,
      end: state.end,
      metrics: Sim.metrics(state),
      firstFailure: state.firstFailure && { ...state.firstFailure }
    };
    await transaction('readwrite', (store) => store.add(record));
    recent = [record, ...recent.filter((item) => item.id !== record.id)].slice(0, 50);
    return structuredClone(record);
  }

  async function remove(id) {
    await transaction('readwrite', (store) => store.delete(id));
    recent = recent.filter((item) => item.id !== id);
  }

  return {
    init,
    list,
    save,
    remove,
    compatible,
    modelVersion,
    policyVersion,
    get persistent() {
      return Boolean(db);
    }
  };
})();
