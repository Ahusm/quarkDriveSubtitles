    // Storage infrastructure shared by subtitle data and renderer assets. A
    // failed open is throttled, not memoized forever; late opens are closed.
    function createIdbConnection(name, upgrade) {
        let pending = null, retryAt = 0;
        return function open() {
            if (pending) return pending;
            if (Date.now() < retryAt) return Promise.resolve(null);
            pending = new Promise((resolve, reject) => {
                let req, expired = false;
                const timer = setTimeout(() => fail(Error('缓存数据库打开超时')), 1500);
                function fail(error) {
                    clearTimeout(timer); expired = true; reject(error);
                }
                try { req = indexedDB.open(name, 1); }
                catch (e) { fail(e); return; }
                req.onupgradeneeded = () => upgrade(req.result);
                req.onsuccess = () => {
                    clearTimeout(timer);
                    const db = req.result;
                    if (expired) { db.close(); return; }
                    const reset = () => { db.close(); pending = null; };
                    db.onversionchange = reset;
                    db.onclose = reset;
                    resolve(db);
                };
                req.onerror = () => fail(req.error || Error('缓存数据库不可用'));
                req.onblocked = () => fail(Error('缓存数据库被占用'));
            }).catch(() => { pending = null; retryAt = Date.now() + 5000; return null; });
            return pending;
        };
    }
    function idbReq(r) { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
    function idbDone(tx) { return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || Error('缓存事务取消')); tx.onerror = () => reject(tx.error || Error('缓存事务失败')); }); }
    async function runIdbTransaction(open, stores, mode, fn) {
        const db = await open();
        if (!db) return null;
        let tx;
        try {
            tx = db.transaction(stores, mode);
            const done = idbDone(tx);
            done.catch(() => {});
            const result = await fn(...stores.map(name => tx.objectStore(name)));
            await done;
            return result;
        } catch {
            try { tx?.abort(); } catch {}
            return null;
        }
    }

export { createIdbConnection, idbReq, runIdbTransaction };
