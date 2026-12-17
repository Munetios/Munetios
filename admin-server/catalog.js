'use strict';
/*
 * Munetios for Business and Munetios for Education: the fixed catalog the Admin Console and its API share.
 *  - Permissions and the built-in administrator roles (custom roles pick from the same permission list).
 *  - Munetios apps an organization can turn on or off, and how each one is enforced.
 *  - Policy definitions: fields, defaults per organization type, validation, and where each field is enforced.
 * Everything here is data; nothing reads the database.
 */

const ORG_TYPES = ['business', 'education'];

// Granular permissions. "*" (super administrator only) implies every permission, including roles.manage.
const PERMISSIONS = [
    'org.read', 'org.settings.manage', 'org.branding.manage',
    'users.read', 'users.create', 'users.update', 'users.suspend', 'users.delete', 'users.password', 'users.sessions',
    'roles.read', 'roles.assign',
    'groups.read', 'groups.manage',
    'ous.read', 'ous.manage',
    'departments.manage',
    'apps.read', 'apps.manage',
    'security.read', 'security.manage',
    'devices.read', 'devices.manage',
    'domains.read', 'domains.manage',
    'data.read', 'data.manage', 'data.export',
    'reports.read', 'audit.read',
    'education.read', 'education.manage',
    'webfilter.manage',
];
// Only a super administrator may create, edit, or delete roles, or hand out the super administrator role.
const SUPER_ONLY = new Set(['roles.manage']);

// Built-in administrator roles. Keys are stable; names are translated in the console.
const SYSTEM_ROLES = [
    { key: 'super_admin', permissions: ['*'] },
    { key: 'org_admin', permissions: [...PERMISSIONS] },
    { key: 'user_admin', permissions: ['org.read', 'users.read', 'users.create', 'users.update', 'users.suspend', 'users.password', 'users.sessions', 'ous.read', 'groups.read', 'roles.read', 'departments.manage', 'education.read'] },
    { key: 'groups_admin', permissions: ['org.read', 'users.read', 'groups.read', 'groups.manage', 'ous.read'] },
    { key: 'apps_admin', permissions: ['org.read', 'users.read', 'ous.read', 'groups.read', 'apps.read', 'apps.manage', 'data.read'] },
    { key: 'security_admin', permissions: ['org.read', 'users.read', 'users.sessions', 'ous.read', 'groups.read', 'security.read', 'security.manage', 'audit.read', 'reports.read', 'domains.read'] },
    { key: 'device_admin', permissions: ['org.read', 'users.read', 'ous.read', 'devices.read', 'devices.manage'] },
    { key: 'reports_viewer', permissions: ['org.read', 'reports.read', 'audit.read'] },
];
// Member roles describe a person, not console access. They come from each member's user type.
const USER_TYPES = { business: ['employee', 'staff'], education: ['student', 'teacher', 'staff'] };
const ALL_USER_TYPES = ['employee', 'staff', 'student', 'teacher'];

// Munetios apps an organization manages. "enforcement" says what turning one off does:
//   api  – the app's server refuses requests from managed accounts (and its launcher entry hides)
//   page – the app has no Munetios API (Search), so its page shows a "turned off" notice to signed-in managed accounts
const APPS = [
    { id: 'mail', enforcement: 'api', education: false },
    { id: 'drive', enforcement: 'api', education: false },
    { id: 'omniwrite', enforcement: 'api', education: false },
    { id: 'sheets', enforcement: 'api', education: false },
    { id: 'calendar', enforcement: 'api', education: false },
    { id: 'supanotes', enforcement: 'api', education: false },
    { id: 'tasks', enforcement: 'api', education: false },
    { id: 'meet', enforcement: 'api', education: false },
    { id: 'classroom', enforcement: 'api', education: true },
    { id: 'webfilter', enforcement: 'api', education: true },
    { id: 'search', enforcement: 'page', education: false },
    { id: 'photos', enforcement: 'api', education: false },
];
const APP_IDS = APPS.map(app => app.id);

// Field types: bool, int (min/max), enum (values), list (domains).
// "enforced" is where the setting actually takes effect, shown next to it in the console:
//   server – checked by the server on every request
//   setup  – applied when a managed user sets or resets their password (the server never sees passwords)
//   record – organization records only (for example the asset tag rule on device inventory)
const POLICIES = {
    apps: {
        scopes: ['org', 'ou', 'group', 'user'],
        fields: Object.fromEntries(APPS.map(app => [app.id, { type: 'bool', enforced: 'server' }])),
        defaults: type => Object.fromEntries(APPS.map(app => [app.id, type === 'education' ? true : !app.education])),
        permission: 'apps',
    },
    security: {
        scopes: ['org', 'ou', 'group', 'user'],
        fields: {
            twoStepRequired: { type: 'bool', enforced: 'server' },
            sessionHours: { type: 'int', min: 1, max: 720, enforced: 'server' },
            passwordMinLength: { type: 'int', min: 12, max: 128, enforced: 'setup' },
        },
        defaults: () => ({ twoStepRequired: false, sessionHours: 720, passwordMinLength: 12 }),
        permission: 'security',
    },
    drive: {
        scopes: ['org', 'ou', 'group', 'user'],
        fields: {
            externalSharing: { type: 'enum', values: ['allowed', 'internal'], enforced: 'server' },
            publicLinks: { type: 'bool', enforced: 'server' },
            transferOnRemoval: { type: 'bool', enforced: 'server' },
        },
        defaults: type => ({ externalSharing: type === 'education' ? 'internal' : 'allowed', publicLinks: type !== 'education', transferOnRemoval: true }),
        permission: 'apps',
    },
    docs: {
        scopes: ['org', 'ou', 'group', 'user'],
        fields: { externalCollaboration: { type: 'enum', values: ['allowed', 'internal'], enforced: 'server' } },
        defaults: type => ({ externalCollaboration: type === 'education' ? 'internal' : 'allowed' }),
        permission: 'apps',
    },
    meet: {
        scopes: ['org', 'ou', 'group', 'user'],
        fields: {
            guestAccess: { type: 'bool', enforced: 'server' },
            whoCanCreate: { type: 'enum', values: ['everyone', 'staff'], enforced: 'server' },
        },
        defaults: type => ({ guestAccess: type !== 'education', whoCanCreate: type === 'education' ? 'staff' : 'everyone' }),
        permission: 'apps',
    },
    classroom: {
        scopes: ['org', 'ou', 'group', 'user'],
        fields: { whoCanCreate: { type: 'enum', values: ['teachers', 'staff', 'everyone'], enforced: 'server' } },
        defaults: type => ({ whoCanCreate: type === 'education' ? 'teachers' : 'everyone' }),
        permission: 'apps',
        education: true,
    },
    students: {
        scopes: ['org', 'ou', 'group', 'user'],
        fields: {
            restrictedMode: { type: 'bool', enforced: 'server' },
            externalSharing: { type: 'bool', enforced: 'server' },
            meetCreation: { type: 'bool', enforced: 'server' },
            directoryVisibility: { type: 'enum', values: ['staff', 'everyone'], enforced: 'server' },
        },
        defaults: () => ({ restrictedMode: false, externalSharing: false, meetCreation: false, directoryVisibility: 'staff' }),
        permission: 'education',
        education: true,
    },
    devices: {
        scopes: ['org', 'ou'],
        fields: {
            requireAssetTag: { type: 'bool', enforced: 'record' },
            staleAfterDays: { type: 'int', min: 7, max: 365, enforced: 'record' },
        },
        defaults: () => ({ requireAssetTag: false, staleAfterDays: 30 }),
        permission: 'devices',
    },
    retention: {
        scopes: ['org'],
        fields: { auditDays: { type: 'int', min: 30, max: 3650, enforced: 'server' } },
        defaults: () => ({ auditDays: 400 }),
        permission: 'data',
    },
};
const POLICY_KEYS = Object.keys(POLICIES);

function policyDefaults(key, type) {
    return POLICIES[key].defaults(type);
}

// Validates a partial policy value. Unknown fields are refused; omitted fields inherit.
function validatePolicy(key, value) {
    const definition = POLICIES[key];
    if (!definition || !value || typeof value !== 'object' || Array.isArray(value)) return null;
    const out = {};
    for (const [field, raw] of Object.entries(value)) {
        const spec = definition.fields[field];
        if (!spec) return null;
        if (spec.type === 'bool') {
            if (typeof raw !== 'boolean') return null;
        } else if (spec.type === 'int') {
            if (!Number.isInteger(raw) || raw < spec.min || raw > spec.max) return null;
        } else if (spec.type === 'enum') {
            if (!spec.values.includes(raw)) return null;
        }
        out[field] = raw;
    }
    return out;
}

function definitionJson(key) {
    const { scopes, fields, permission, education = false } = POLICIES[key];
    return { key, scopes, fields, permission, education };
}

function hasPermission(granted, permission) {
    return granted.includes('*') || granted.includes(permission);
}

module.exports = {
    ORG_TYPES, PERMISSIONS, SUPER_ONLY, SYSTEM_ROLES, USER_TYPES, ALL_USER_TYPES, APPS, APP_IDS,
    POLICIES, POLICY_KEYS, policyDefaults, validatePolicy, definitionJson, hasPermission,
};
