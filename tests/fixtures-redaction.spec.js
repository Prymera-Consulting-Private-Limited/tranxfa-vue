import {describe, expect, it} from 'vitest';
import {readdirSync, readFileSync} from 'node:fs';

// Captures come from staging installations, and a staging installation's
// collecting account is a real bank account: the one that brand's customers
// pay into. The scrub list in tests/fixtures/README.md named the account's
// number, so the number was replaced, and eleven captures kept the rest of the
// account - its BSB and the company's name - and every payment reference as
// captured. A list of fields misses the next field. This names the objects:
//
//   every attribute of a client_payment_account is a placeholder, and
//   every payment_reference, wherever it sits, is a placeholder or null.
//
// A placeholder is the value's shape with every letter X and every digit 0,
// other characters kept (XX0000000, 000-000), or one of the two fixed values
// the README names: Test Collections Pty Ltd for the account's name and
// 123456789 for its number. A failure names the file and the field, never the
// value.
//
// What it cannot judge: a bank detail under any other key (payment_account,
// payment_data, a sentence in instruction_text); a recipient's name and the
// account they are paid into, which the README asks a capture to replace and
// two captures kept until a review found them; the same reference repeated as
// a transaction_number, a shared_reference or a held_by.reference, which the
// README asks a re-capture to replace too and only reading the diff checks; a
// payload written inline in a spec rather than kept here; and a real value that
// happens to be all X and 0.
const jsonUnder = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return jsonUnder(path);
    return entry.name.endsWith('.json') ? [path] : [];
});

const FIXTURES = jsonUnder('tests/fixtures');

const MASKED = /^[X0\s\p{P}]+$/u;
const FIXED = new Set(['Test Collections Pty Ltd', '123456789']);

const isMasked = (value) => typeof value === 'string' && MASKED.test(value);

// Every account attribute and every payment_reference in a payload, each with
// the path it sits at.
const sensitive = (node, path = '$', found = {attributes: [], references: []}) => {
    if (Array.isArray(node)) {
        node.forEach((item, index) => sensitive(item, `${path}[${index}]`, found));
        return found;
    }
    if (!node || typeof node !== 'object') return found;

    for (const [key, value] of Object.entries(node)) {
        const at = `${path}.${key}`;
        if (key === 'payment_reference') found.references.push({at, value});
        if (key === 'client_payment_account' && value && typeof value === 'object') {
            (Array.isArray(value.attributes) ? value.attributes : []).forEach((attribute, index) => {
                found.attributes.push({at: `${at}.attributes[${index}] (${attribute?.key})`, value: attribute?.value});
            });
        }
        sensitive(value, at, found);
    }
    return found;
};

const checked = FIXTURES.map(file => [file, sensitive(JSON.parse(readFileSync(file, 'utf8')))]);

describe('a captured account and payment reference are redacted', () => {
    it.each(checked)('%s keeps no real account detail or payment reference', (file, {attributes, references}) => {
        const unredacted = [
            ...attributes
                .filter(({value}) => value !== null && !FIXED.has(value) && !isMasked(value))
                .map(({at}) => at),
            ...references
                .filter(({value}) => value !== null && !isMasked(value))
                .map(({at}) => at),
        ];

        expect(unredacted, `${file}: replace each with the placeholder tests/fixtures/README.md lists under Sanitisation`).toEqual([]);
    });

    // A guard that finds no account is green for the wrong reason: a renamed
    // key, or a walk that never reached tests/fixtures/api.
    it('finds the accounts and references it checks', () => {
        const attributes = checked.flatMap(([, found]) => found.attributes);
        const references = checked.flatMap(([, found]) => found.references);

        expect(FIXTURES).toContain('tests/fixtures/api/travel-order-view-price-locked.json');
        expect(attributes.length).toBeGreaterThan(0);
        expect(references.filter(({value}) => value !== null).length).toBeGreaterThan(0);
    });
});
