    // Do not start additional requests after a failed batch; wait for the outstanding
    // requests to settle before the caller can retry the same window.
    async function pool(items, limit, fn) {
        let next = 0, error;
        const out = [];
        await Promise.all(Array.from({ length: Math.min(items.length, limit) }, async () => { while (!error && next < items.length) {
            const i = next++;
            try {
                out[i] = await fn(items[i]);
            }
            catch (e) {
                error ??= e;
            }
        } }));
        if (error)
            throw error;
        return out;
    }

export { pool };
