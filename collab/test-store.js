'use strict';
// An in-memory collaboration store and made-up accounts, for the router tests and the Design browser tests.

const accounts = {
    owner: { id: '1', email: 'owner@example.com', displayName: 'Olivia', picture: 'data:image/png;base64,iVBORw0KGgo=' },
    editor: { id: '2', email: 'editor@example.com', displayName: 'Eli', picture: null },
    suggester: { id: '3', email: 'sam@example.com', displayName: '', picture: null },
    stranger: { id: '4', email: 'stranger@example.com', displayName: 'Stan', picture: null },
};

function memoryStore() {
    const docs = new Map(), content = new Map(), members = new Map(), invitationKeys = new Map(), suggestions = new Map(), reports = [];
    let nextSuggestion = 1;
    const person = id => {
        const account = Object.values(accounts).find(item => item.id === String(id));
        return account && { accountId: account.id, email: account.email, displayName: account.displayName, hasPicture: Boolean(account.picture) };
    };
    return {
        reports, docs,
        async createDocument({ id, ownerId, kind, iv, ciphertext }) {
            docs.set(id, { id, ownerId, kind, linkAccess: 'off', locked: false, version: 1, iv, updatedAt: Date.now() });
            content.set(id, ciphertext);
        },
        async getDocument(id) { return docs.has(id) ? { ...docs.get(id) } : null; },
        async getContent(id) { return content.get(id); },
        async updateContent(id, base, iv, ciphertext) {
            const doc = docs.get(id);
            if (!doc || doc.version !== base || doc.locked) return null;
            doc.version++; doc.iv = iv; content.set(id, ciphertext);
            return doc.version;
        },
        async updateSettings(id, { linkAccess, locked, contentKey }) {
            const doc = docs.get(id);
            if (linkAccess !== undefined) doc.linkAccess = linkAccess;
            if (locked !== undefined) doc.locked = locked;
            if (linkAccess === 'off') delete doc.contentKey;
            else if (contentKey) doc.contentKey = contentKey;
        },
        async deleteDocument(id) { docs.delete(id); content.delete(id); },
        async people(ids) { return ids.map(person).filter(Boolean); },
        async listMembers(id) { return [...(members.get(id) || new Map())].map(([accountId, role]) => ({ ...person(accountId), role })); },
        async getMemberRole(id, accountId) { return members.get(id)?.get(String(accountId)) || null; },
        async listShared(accountId) {
            return [...docs.values()].filter(doc => members.get(doc.id)?.has(accountId)).map(({ id, kind }) => ({ id, kind }));
        },
        async getInvitationKey(id, accountId) {
            const doc = docs.get(id);
            return !doc?.locked && members.get(id)?.has(accountId) ? invitationKeys.get(id) || doc.contentKey : null;
        },
        async getLinkContentKey(id) { return docs.get(id)?.contentKey; },
        async prepareInvitationKey(id, key) {
            if (!members.get(id)?.size) return false;
            invitationKeys.set(id, key);
            return true;
        },
        async upsertMember(id, accountId, role, key) {
            if (!members.has(id)) members.set(id, new Map());
            members.get(id).set(String(accountId), role);
            if (key) invitationKeys.set(id, key);
        },
        async removeMember(id, accountId) { return Boolean(members.get(id)?.delete(String(accountId))); },
        async getPicture(accountId) { return person(accountId) && Object.values(accounts).find(a => a.id === accountId).picture; },
        async saveSuggestion({ documentId, accountId, tokenHash, baseVersion, iv, ciphertext }) {
            const open = [...suggestions.values()].find(s => s.documentId === documentId && s.status === 'open' &&
                (accountId ? s.accountId === accountId : s.tokenHash === tokenHash));
            const item = open || { id: String(nextSuggestion++), documentId, accountId, tokenHash, status: 'open' };
            Object.assign(item, { baseVersion, iv, ciphertext, updatedAt: Date.now() });
            suggestions.set(item.id, item);
            return item.id;
        },
        async listSuggestions(documentId, accountId, tokenHash) {
            return [...suggestions.values()].filter(s => s.documentId === documentId && s.status === 'open' &&
                (!accountId || s.accountId === accountId) && (!tokenHash || s.tokenHash === tokenHash))
                .map(s => ({ id: s.id, baseVersion: s.baseVersion, updatedAt: s.updatedAt, author: person(s.accountId) }));
        },
        async getSuggestion(documentId, id) {
            const s = suggestions.get(id);
            return s && s.documentId === documentId && s.status === 'open' ? { ...s } : null;
        },
        async resolveSuggestion(documentId, id, status) {
            const s = suggestions.get(id);
            if (!s || s.status !== 'open') return false;
            s.status = status;
            return true;
        },
        async createReport(report) { reports.push(report); return String(reports.length); },
        comments: [],
        nextComment: 1,
        async listComments(documentId) {
            return this.comments.filter(c => c.documentId === documentId).map(c => ({ id: c.id, parentId: c.parentId || null, resolved: !!c.resolved, iv: c.iv, ciphertext: c.ciphertext, createdAt: c.createdAt, author: c.accountId ? person(c.accountId) : null }));
        },
        async addComment(comment) {
            const id = String(this.nextComment++);
            this.comments.push({ ...comment, id, resolved: false, createdAt: Date.now() });
            if (comment.parentId) this.comments.find(c => c.id === comment.parentId).resolved = false;
            return id;
        },
        async getComment(documentId, id) { const c = this.comments.find(item => item.id === id && item.documentId === documentId); return c ? { id: c.id, parentId: c.parentId || null, resolved: !!c.resolved, accountId: c.accountId, tokenHash: c.tokenHash } : null; },
        async setCommentResolved(documentId, id, resolved) { const c = this.comments.find(item => item.id === id && item.documentId === documentId && !item.parentId); if (c) c.resolved = resolved; return !!c; },
        async deleteComment(documentId, id) { const before = this.comments.length; this.comments = this.comments.filter(c => !(c.documentId === documentId && (c.id === id || c.parentId === id))); return this.comments.length < before; },
        async isCommentAuthor(documentId, accountId) { return this.comments.some(c => c.documentId === documentId && c.accountId === accountId); },
    };
}

module.exports = { accounts, memoryStore };
