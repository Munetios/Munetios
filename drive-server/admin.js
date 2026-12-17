'use strict';
/*
 * What the Admin Console may do with Munetios Drive for an organization's managed accounts:
 *  - usage: bytes stored per account (sizes only)
 *  - transferAll: move ownership of an account's Drive files to another member. Locked files are skipped: only
 *    their owner's keys can open them, so moving them would hand over files nobody could read.
 * Nothing here reads file names or contents.
 */
function createDriveAdmin(store) {
    return {
        async usage(accountIds) {
            const totals = new Map();
            for (const id of accountIds) totals.set(String(id), (await store.usage(String(id))).used);
            return totals;
        },
        async transferAll(fromId, toId, actorId) {
            const from = String(fromId);
            const items = await store.db.all("SELECT id FROM drive_items WHERE owner_id = ? AND space = 'drive' AND trashed_at IS NULL AND locked = 0 ORDER BY depth", [from]);
            const [locked] = await store.db.all('SELECT COUNT(*) AS n FROM drive_items WHERE owner_id = ? AND locked = 1 AND trashed_at IS NULL', [from]);
            let transferred = 0;
            for (const { id } of items) {
                const item = await store.getItem(id, from);
                if (!item || item.ownerId !== from) continue;
                await store.transferOwnership(String(actorId), item, String(toId));
                transferred++;
            }
            return { transferred, skippedLocked: Number(locked?.n || 0) };
        },
    };
}

module.exports = { createDriveAdmin };
