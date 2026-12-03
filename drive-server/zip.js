'use strict';
/*
 * Streaming ZIP writer for "Download as ZIP". Files are stored (no compression), so the archive streams to
 * the browser while chunks are decrypted, without buffering whole files in memory. Sizes are known up front
 * and CRC-32 values follow each file in a data descriptor. ZIP64 records are added only when an archive or
 * entry needs them (4 GB and over, or more than 65,535 entries).
 */
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buffer, previous = 0) {
    let crc = previous ^ 0xffffffff;
    for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

const MAX32 = 0xffffffff;

function dosTime(ms) {
    const date = new Date(ms || Date.now());
    const year = Math.max(1980, date.getFullYear());
    return {
        time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
        date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    };
}

// Safe entry names: no absolute paths, no "..", no backslashes, no control characters.
function safeEntryName(name) {
    return String(name).replace(/\\/g, '/').split('/')
        .map(part => part.replace(/[\x00-\x1f\x7f]/g, '').trim())
        .filter(part => part && part !== '.' && part !== '..')
        .join('/') || 'file';
}

function createZipWriter(write) {
    const entries = [];
    let offset = 0;
    const out = async buffer => { offset += buffer.length; await write(buffer); };

    async function addEntry(name, { size = 0, modifiedAt, directory = false, chunks = null }) {
        const nameBytes = Buffer.from(directory ? name.replace(/\/?$/, '/') : name, 'utf8');
        const { time, date } = dosTime(modifiedAt);
        const start = offset;
        const zip64 = size >= MAX32 || start >= MAX32;
        const flags = 0x0808; // UTF-8 names + data descriptor
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(zip64 ? 45 : 20, 4);
        local.writeUInt16LE(flags, 6);
        local.writeUInt16LE(0, 8); // stored
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        // CRC and sizes are zero here and follow in the data descriptor.
        local.writeUInt16LE(nameBytes.length, 26);
        local.writeUInt16LE(0, 28);
        await out(local);
        await out(nameBytes);
        let crc = 0, written = 0;
        if (chunks) {
            for await (const chunk of chunks) {
                crc = crc32(chunk, crc);
                written += chunk.length;
                await out(chunk);
            }
        }
        if (written !== size) throw new Error('zipSizeMismatch');
        const descriptor = Buffer.alloc(zip64 ? 24 : 16);
        descriptor.writeUInt32LE(0x08074b50, 0);
        descriptor.writeUInt32LE(crc, 4);
        if (zip64) { descriptor.writeBigUInt64LE(BigInt(size), 8); descriptor.writeBigUInt64LE(BigInt(size), 16); }
        else { descriptor.writeUInt32LE(size, 8); descriptor.writeUInt32LE(size, 12); }
        await out(descriptor);
        entries.push({ nameBytes, crc, size, start, time, date, flags, directory, zip64 });
    }

    async function finish() {
        const cdStart = offset;
        for (const entry of entries) {
            const needs64 = entry.size >= MAX32 || entry.start >= MAX32;
            const extra = needs64 ? Buffer.alloc(4 + 24) : Buffer.alloc(0);
            if (needs64) {
                extra.writeUInt16LE(0x0001, 0);
                extra.writeUInt16LE(24, 2);
                extra.writeBigUInt64LE(BigInt(entry.size), 4);
                extra.writeBigUInt64LE(BigInt(entry.size), 12);
                extra.writeBigUInt64LE(BigInt(entry.start), 20);
            }
            const header = Buffer.alloc(46);
            header.writeUInt32LE(0x02014b50, 0);
            header.writeUInt16LE((3 << 8) | (needs64 ? 45 : 20), 4); // made by Unix
            header.writeUInt16LE(needs64 ? 45 : 20, 6);
            header.writeUInt16LE(entry.flags, 8);
            header.writeUInt16LE(0, 10);
            header.writeUInt16LE(entry.time, 12);
            header.writeUInt16LE(entry.date, 14);
            header.writeUInt32LE(entry.crc, 16);
            header.writeUInt32LE(needs64 ? MAX32 : entry.size, 20);
            header.writeUInt32LE(needs64 ? MAX32 : entry.size, 24);
            header.writeUInt16LE(entry.nameBytes.length, 28);
            header.writeUInt16LE(extra.length, 30);
            header.writeUInt32LE(entry.directory ? (0o40755 << 16) | 0x10 : (0o100644 << 16) >>> 0, 38);
            header.writeUInt32LE(needs64 ? MAX32 : entry.start, 42);
            await out(header);
            await out(entry.nameBytes);
            if (extra.length) await out(extra);
        }
        const cdSize = offset - cdStart;
        const needs64 = entries.length > 0xffff || cdStart >= MAX32 || cdSize >= MAX32;
        if (needs64) {
            const zip64End = offset;
            const record = Buffer.alloc(56);
            record.writeUInt32LE(0x06064b50, 0);
            record.writeBigUInt64LE(44n, 4);
            record.writeUInt16LE(45, 12);
            record.writeUInt16LE(45, 14);
            record.writeBigUInt64LE(BigInt(entries.length), 24);
            record.writeBigUInt64LE(BigInt(entries.length), 32);
            record.writeBigUInt64LE(BigInt(cdSize), 40);
            record.writeBigUInt64LE(BigInt(cdStart), 48);
            await out(record);
            const locator = Buffer.alloc(20);
            locator.writeUInt32LE(0x07064b50, 0);
            locator.writeBigUInt64LE(BigInt(zip64End), 8);
            locator.writeUInt32LE(1, 16);
            await out(locator);
        }
        const end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0);
        end.writeUInt16LE(Math.min(entries.length, 0xffff), 8);
        end.writeUInt16LE(Math.min(entries.length, 0xffff), 10);
        end.writeUInt32LE(Math.min(cdSize, MAX32), 12);
        end.writeUInt32LE(Math.min(cdStart, MAX32), 16);
        await out(end);
    }

    return {
        addFile: (name, size, modifiedAt, chunks) => addEntry(safeEntryName(name), { size, modifiedAt, chunks }),
        addDirectory: (name, modifiedAt) => addEntry(safeEntryName(name), { directory: true, modifiedAt }),
        finish,
    };
}

module.exports = { createZipWriter, crc32, safeEntryName };
