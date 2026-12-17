'use strict';
// RFC 4180 CSV for user imports and exports.

function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    const source = String(text || '').replace(/^﻿/, '');
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (quoted) {
            if (c === '"' && source[i + 1] === '"') { field += '"'; i++; }
            else if (c === '"') quoted = false;
            else field += c;
        } else if (c === '"' && field === '') quoted = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && source[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.some(value => value.trim() !== '')) rows.push(row);
            row = [];
        } else field += c;
    }
    row.push(field);
    if (row.some(value => value.trim() !== '')) rows.push(row);
    return rows;
}

// Cells that a spreadsheet would run as a formula are prefixed with an apostrophe.
function cell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function toCsv(header, rows) {
    return [header, ...rows].map(values => values.map(cell).join(',')).join('\r\n') + '\r\n';
}

module.exports = { parseCsv, toCsv };
