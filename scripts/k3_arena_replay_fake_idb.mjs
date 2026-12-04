// A small fake IndexedDB for Node checks of lab/history.js: asynchronous requests, transactions that
// commit once idle and roll back on abort. The same stand-in scripts/test_arena_storage.mjs uses.
const fail = (name, message = name) => Object.assign(new Error(message), { name });
class Request {
  onsuccess = null;
  onerror = null;
  result;
  error = null;
}
class FakeIndexedDB {
  constructor({ quota = Infinity, quotaOnWrite = false, failOpen = false, throwOpen = false } = {}) {
    Object.assign(this, { quota, quotaOnWrite, failOpen, throwOpen, dbs: new Map(), failWrites: false });
    this.reads = [];
    this.failReads = false;
  }
  open(name, version) {
    if (this.throwOpen) throw fail("SecurityError");
    const req = new Request();
    setTimeout(() => {
      if (this.failOpen) {
        req.error = fail("InvalidStateError");
        req.onerror?.();
        return;
      }
      let data = this.dbs.get(name);
      if (!data) this.dbs.set(name, (data = { version: 0, stores: new Map() }));
      req.result = new FakeDatabase(this, data);
      if (data.version < version) {
        req.onupgradeneeded?.();
        data.version = version;
      }
      req.onsuccess?.();
    });
    return req;
  }
  bytes() {
    let n = 0;
    for (const db of this.dbs.values())
      for (const s of db.stores.values()) for (const v of s.records.values()) n += JSON.stringify(v).length;
    return n;
  }
}
class FakeDatabase {
  constructor(idb, data) {
    this.idb = idb;
    this.data = data;
    this.objectStoreNames = { contains: (n) => data.stores.has(n) };
  }
  createObjectStore(name, { keyPath } = {}) {
    this.data.stores.set(name, { keyPath, records: new Map() });
  }
  transaction(names, mode = "readonly") {
    const stores = [names].flat();
    if (mode === "readonly") {
      this.idb.reads.push(stores.join("|"));
      if (this.idb.failReads) throw fail("UnknownError", "temporary read failure");
    }
    return new Transaction(this, stores, mode);
  }
  close() {}
}
class Transaction {
  constructor(db, names, mode) {
    Object.assign(this, {
      db,
      mode,
      pending: 0,
      state: "active",
      error: null,
      oncomplete: null,
      onerror: null,
      onabort: null,
    });
    this.snapshot = new Map(names.map((n) => [n, new Map(db.data.stores.get(n).records)]));
    this.check();
  }
  objectStore(name) {
    const store = this.db.data.stores.get(name);
    const write = (fn) => {
      if (this.mode !== "readwrite") throw fail("ReadOnlyError");
      return this.request(() => {
        const idb = this.db.idb;
        if (idb.failWrites) throw fail("UnknownError", "disk failed");
        const result = fn();
        if (idb.quotaOnWrite && idb.bytes() > idb.quota) throw fail("QuotaExceededError");
        return result;
      });
    };
    return {
      get: (key) => this.request(() => structuredClone(store.records.get(key))),
      getAll: () =>
        this.request(() =>
          [...store.records.keys()].sort((a, b) => a - b).map((k) => structuredClone(store.records.get(k))),
        ),
      put: (value, key) =>
        write(() => {
          const k = store.keyPath ? value[store.keyPath] : key;
          store.records.set(k, structuredClone(value));
          return k;
        }),
      delete: (key) =>
        write(() => {
          store.records.delete(key);
        }),
    };
  }
  request(fn) {
    if (this.state !== "active") throw fail("TransactionInactiveError");
    const req = new Request();
    this.pending++;
    setTimeout(() => {
      if (this.state !== "active") return;
      this.pending--;
      try {
        req.result = fn();
        req.onsuccess?.();
      } catch (error) {
        req.error = error;
        req.onerror?.();
        this.onerror?.({ target: req });
        this.end(error);
        return;
      }
      this.check();
    });
    return req;
  }
  check() {
    setTimeout(() => {
      if (this.state === "active" && this.pending === 0) this.commit();
    });
  }
  commit() {
    if (this.mode === "readwrite" && this.db.idb.bytes() > this.db.idb.quota) {
      this.end(fail("QuotaExceededError"));
      return;
    }
    this.state = "done";
    const pauseRead = this.mode === "readonly" && this.db.idb.pauseRead;
    if (pauseRead) pauseRead(() => this.oncomplete?.());
    else this.oncomplete?.();
  }
  abort() {
    if (this.state !== "active") throw fail("InvalidStateError");
    this.end(null);
  }
  end(error) {
    for (const [n, records] of this.snapshot) this.db.data.stores.get(n).records = records;
    this.state = "aborted";
    this.error = error;
    this.onerror?.();
    this.onabort?.();
  }
}
export { FakeIndexedDB };
