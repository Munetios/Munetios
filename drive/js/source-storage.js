export function openSourceDatabase(name) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => { request.transaction.abort(); resolve(null); };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () => reject(request.error);
    });
}

export function readSourceRecord(db, store, key) {
    if (!db?.objectStoreNames.contains(store)) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).get(key);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
    });
}

export function readSourceRecords(db, store, project = record => record) {
    if (!db?.objectStoreNames.contains(store)) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
        const records = [];
        const request = db.transaction(store).objectStore(store).openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return resolve(records);
            const record = project(cursor.value);
            if (record) records.push(record);
            cursor.continue();
        };
        request.onerror = () => reject(request.error);
    });
}
