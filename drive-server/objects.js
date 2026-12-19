'use strict';
/*
 * Object storage for encrypted Drive chunks and thumbnails.
 *  - diskObjects: files under DRIVE_DATA_DIR (default drive-server/data/objects).
 *  - r2Objects: a Cloudflare R2 bucket binding (used by the Workers deployment).
 * Keys look like "b/<blob id>/<chunk index>" and "t/<thumbnail id>". Every key segment is validated, so a
 * request can never reach a path outside the storage folder.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

function segments(key) {
    const parts = String(key).split('/');
    if (!parts.length || !parts.every(part => SEGMENT.test(part))) throw new Error('invalidObjectKey');
    return parts;
}

function diskObjects(dir) {
    const root = path.resolve(dir);
    // b/AbCd.../3 -> <root>/b/Ab/AbCd.../3.bin (two-character shard folders keep directories small)
    const fileFor = key => {
        const [kind, id, ...rest] = segments(key);
        const target = path.join(root, kind, id.slice(0, 2), id, ...rest) + '.bin';
        if (!target.startsWith(root + path.sep)) throw new Error('invalidObjectKey');
        return target;
    };
    const folderFor = prefix => {
        const [kind, id] = segments(prefix);
        return path.join(root, kind, id.slice(0, 2), id);
    };
    return {
        async put(key, buffer) {
            const file = fileFor(key);
            await fs.mkdir(path.dirname(file), { recursive: true });
            const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
            await fs.writeFile(temp, buffer);
            await fs.rename(temp, file);
        },
        async get(key) {
            try { return await fs.readFile(fileFor(key)); } catch (error) {
                if (error.code === 'ENOENT') return null;
                throw error;
            }
        },
        async remove(key) {
            await fs.rm(fileFor(key), { force: true });
        },
        // Removes every object under "kind/id" (all chunks of a blob).
        async removePrefix(prefix) {
            await fs.rm(folderFor(prefix), { recursive: true, force: true });
        },
    };
}

function r2Objects(bucket, namespace = '') {
    if (namespace) segments(namespace);
    const objectKey = key => {
        segments(key);
        return namespace ? namespace + '/' + key : key;
    };
    return {
        async put(key, buffer) { await bucket.put(objectKey(key), buffer); },
        async get(key) {
            const object = await bucket.get(objectKey(key));
            return object ? Buffer.from(await object.arrayBuffer()) : null;
        },
        async remove(key) { await bucket.delete(objectKey(key)); },
        async removePrefix(prefix) {
            const path = objectKey(prefix) + '/';
            let cursor;
            do {
                const page = await bucket.list({ prefix: path, cursor });
                if (page.objects.length) await bucket.delete(page.objects.map(object => object.key));
                cursor = page.truncated ? page.cursor : undefined;
            } while (cursor);
        },
    };
}

function memoryObjects() {
    const map = new Map();
    return {
        map,
        async put(key, buffer) { segments(key); map.set(key, Buffer.from(buffer)); },
        async get(key) { return map.get(key) || null; },
        async remove(key) { map.delete(key); },
        async removePrefix(prefix) { for (const key of [...map.keys()]) if (key.startsWith(prefix + '/')) map.delete(key); },
    };
}

module.exports = { diskObjects, r2Objects, memoryObjects };
