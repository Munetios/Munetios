'use strict';
/*
 * Policy inheritance. Order, lowest to highest precedence:
 *   built-in defaults → organization → organizational units (root to the member's unit) → groups → the user
 * Groups apply in alphabetical order by name, so a later group overrides an earlier one, with one exception:
 * app access is granted when any of the member's groups turns the app on (group-based app access).
 * Every resolved field records where its value came from, so the console can show inherited values and overrides.
 */
const { POLICIES, policyDefaults } = require('./catalog');

// units: [{ id, parentId, name }]. Returns the chain from the root down to unitId (inclusive).
function unitChain(units, unitId) {
    const byId = new Map(units.map(unit => [unit.id, unit]));
    const chain = [];
    const seen = new Set();
    let current = byId.get(unitId);
    while (current && !seen.has(current.id)) {
        seen.add(current.id);
        chain.unshift(current);
        current = current.parentId ? byId.get(current.parentId) : null;
    }
    return chain;
}

// rows: [{ scopeType, scopeId, key, value }] for one organization.
function indexRows(rows) {
    const index = new Map();
    for (const row of rows) index.set(`${row.key}|${row.scopeType}|${row.scopeId}`, row.value);
    return index;
}

/**
 * Resolves one policy key.
 *  layers: { units: [unit…], groups: [{ id, name }…], userId } — any part may be omitted.
 * Returns { value, sources: { field: { scopeType, scopeId, name } } }.
 */
function resolvePolicy(key, orgType, index, { units = [], groups = [], userId = null } = {}) {
    const value = { ...policyDefaults(key, orgType) };
    const sources = Object.fromEntries(Object.keys(value).map(field => [field, { scopeType: 'default', scopeId: '', name: '' }]));
    const apply = (scopeType, scopeId, name) => {
        const local = index.get(`${key}|${scopeType}|${scopeId}`);
        if (!local) return;
        for (const [field, fieldValue] of Object.entries(local)) {
            if (!(field in POLICIES[key].fields)) continue;
            value[field] = fieldValue;
            sources[field] = { scopeType, scopeId, name };
        }
    };
    apply('org', '', '');
    for (const unit of units) apply('ou', unit.id, unit.name);
    const ordered = [...groups].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    if (key === 'apps') {
        for (const field of Object.keys(POLICIES.apps.fields)) {
            const setters = ordered.filter(group => typeof index.get(`apps|group|${group.id}`)?.[field] === 'boolean');
            if (!setters.length) continue;
            const granting = setters.find(group => index.get(`apps|group|${group.id}`)[field] === true);
            const decider = granting || setters[setters.length - 1];
            value[field] = Boolean(granting);
            sources[field] = { scopeType: 'group', scopeId: decider.id, name: decider.name };
        }
    } else {
        for (const group of ordered) apply('group', group.id, group.name);
    }
    if (userId) apply('user', String(userId), '');
    return { value, sources };
}

/** The value a scope would show in the console: its own setting plus everything it inherits. */
function resolveScope(key, orgType, index, scopeType, scopeId, { units = [], groups = [], member = null } = {}) {
    if (scopeType === 'org') return resolvePolicy(key, orgType, index);
    if (scopeType === 'ou') return resolvePolicy(key, orgType, index, { units: unitChain(units, scopeId) });
    if (scopeType === 'group') return resolvePolicy(key, orgType, index, { groups: groups.filter(group => group.id === scopeId) });
    if (scopeType === 'user' && member) {
        return resolvePolicy(key, orgType, index, { units: unitChain(units, member.ouId), groups: member.groups || [], userId: scopeId });
    }
    return resolvePolicy(key, orgType, index);
}

module.exports = { unitChain, indexRows, resolvePolicy, resolveScope };
