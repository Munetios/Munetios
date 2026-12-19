'use strict';

const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');

const extensionPattern = /^[a-z0-9]{1,12}$/;
const proofPattern = /^[A-Za-z0-9_-]{43}$/;
const assetPattern = /^[A-Za-z0-9_-]{22}\.[a-z0-9]{1,12}$/;
const cdnPattern = /^\/cdn\/([A-Za-z0-9_-]{22})-([A-Za-z0-9_-]{22}\.[a-z0-9]{1,12})$/;
const encodedPattern = /^[A-Za-z0-9+/]+={0,2}$/;
const digestBytes = 32;
const overhead = 28; // AES-GCM nonce and tag.
const cdnOrigins = new Set(['https://write.munetios.com', 'https://beta.munetios.com']);

function mediaCorsHeaders(origin) {
    return cdnOrigins.has(origin) ? {
        'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin'
    } : null;
}

function requestMediaProof(authorization) {
    return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization || '')?.[1];
}

function collabMediaPath(path) {
    const parts = cdnPattern.exec(path);
    return parts ? `/api/collab/documents/${parts[1]}/media/${parts[2]}` : null;
}

function checkMediaProofHash(key, hash) {
    if (!key || !proofPattern.test(hash || '')) return false;
    const proof = createHash('sha256').update('munetios-collab-media:' + key).digest('base64url');
    const expected = createHash('sha256').update(proof, 'ascii').digest();
    return timingSafeEqual(expected, Buffer.from(hash, 'base64url'));
}

function createCollabMedia(objects) {
    const prefix = docId => 'shared/' + docId;
    const objectKey = (docId, asset) => prefix(docId) + '/' + asset.replace('.', '-');
    return {
        async create(docId, { extension, proofHash, ciphertext }) {
            if (!extensionPattern.test(extension || '') || !proofPattern.test(proofHash || '')
                || typeof ciphertext !== 'string' || !encodedPattern.test(ciphertext)) return null;
            const bytes = Buffer.from(ciphertext, 'base64');
            if (bytes.length <= overhead) return null;
            const asset = randomBytes(16).toString('base64url') + '.' + extension;
            await objects.put(objectKey(docId, asset), Buffer.concat([Buffer.from(proofHash, 'base64url'), bytes]));
            return asset;
        },

        async read(docId, asset, proof) {
            if (!assetPattern.test(asset || '') || !proofPattern.test(proof || '')) return null;
            const bytes = await objects.get(objectKey(docId, asset));
            if (!bytes || bytes.length <= digestBytes + overhead) return null;
            const hash = createHash('sha256').update(proof, 'ascii').digest();
            if (!timingSafeEqual(hash, bytes.subarray(0, digestBytes))) return null;
            return bytes.subarray(digestBytes);
        },

        remove: (docId, asset) => objects.remove(objectKey(docId, asset)),
        removeDocument: docId => objects.removePrefix(prefix(docId))
    };
}

module.exports = { checkMediaProofHash, collabMediaPath, createCollabMedia, mediaCorsHeaders, requestMediaProof };
