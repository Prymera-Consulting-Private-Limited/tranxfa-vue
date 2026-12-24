import {describe, expect, it} from 'vitest';
import {readdirSync, readFileSync} from 'node:fs';

// SD-1736. Every deployment of this app is a brand's own, and its customers see
// only that brand. A "Powered by RemitSo" line sat in the footer of every
// signed-in page on every brand, and six brands still had "RemitSo" as the page
// title, which is what a shared link's preview and a search result show. A
// client asked for it gone before going live.
//
// This reads what a customer can see: the copy catalogues, the templates and the
// whole of index.html, page title included. It cannot see the two script
// fallbacks (`VITE_APP_NAME || 'RemitSo'` in BrandLogo.vue and the router),
// which only show on a deployment that has not set VITE_APP_NAME. Every live
// brand had it set on 7 Dec 2026; setting it is on the rebrand checklist.
const VENDOR = /remit\s*so/i;

const filesUnder = (dir, extension) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(path, extension);
    return entry.name.endsWith(extension) ? [path] : [];
});

const strings = (node, key = '') => {
    if (typeof node === 'string') return [[key, node]];
    return Object.entries(node).flatMap(([name, value]) => strings(value, key ? `${key}.${name}` : name));
};

// The template only, with its comments taken out: a comment explaining why the
// credit is gone is not something a customer reads.
const templateOf = (file) => {
    const source = readFileSync(file, 'utf8');
    const start = source.indexOf('<template>');
    const end = source.lastIndexOf('</template>');
    if (start === -1 || end === -1) return '';
    return source.slice(start, end).replace(/<!--[\s\S]*?-->/g, '');
};

describe("a brand's customers never see who built the app", () => {
    it.each(filesUnder('src/locales', '.json'))('%s has no string naming RemitSo', (file) => {
        const named = strings(JSON.parse(readFileSync(file, 'utf8')))
            .filter(([, value]) => VENDOR.test(value))
            .map(([key]) => key);

        expect(named).toEqual([]);
    });

    it('no template names RemitSo', () => {
        const named = filesUnder('src', '.vue').filter(file => VENDOR.test(templateOf(file)));

        expect(named).toEqual([]);
    });

    // main ships %VITE_APP_NAME%, so a new brand starts with its own name. A
    // brand whose VITE_APP_NAME is a slug and which typed a better title keeps
    // it: what matters is that the title is the brand's.
    it('has a page title that does not name RemitSo', () => {
        const title = readFileSync('index.html', 'utf8').match(/<title>([^<]*)<\/title>/)?.[1];

        expect(title).toBeTruthy();
        expect(title).not.toMatch(VENDOR);
    });

    // Unlike a template, index.html is served as written: Vite keeps its
    // comments, and anyone who views the page source reads them. The comment
    // that explained the title above named RemitSo and was served on four
    // brands until 9 Dec 2026.
    it('has no comment or tag in index.html naming RemitSo', () => {
        expect(readFileSync('index.html', 'utf8')).not.toMatch(VENDOR);
    });
});

// Every brand's branch is cut from main, so main names no brand: not in a
// comment, a spec, a doc, a template or a fixture, nor in the name of a file
// or a folder. A brand named in main, in a file or in its path, is
// carried onto every other brand's branch, tells anyone who reads a brand's
// source who else runs on this code, and reads as true of every brand when it
// was true of one. Where a comment needs to say where something happened, it
// says "a staging installation", "one brand's production" or "the sister
// white-label", and keeps the date, the ticket and the fact.
//
// The names come from two places. BRANDS is written by hand, with the
// spellings people type. The deploy ledger's brand column is the discovery
// arm: each brand in it is looked for as the ledger spells it, and must also be
// matched by BRANDS or be in NOT_BRANDS with a reason, so a brand added to the
// ledger is never simply not looked for.
//
// What it cannot judge: a brand that neither the ledger nor BRANDS knows; a
// brand's name split across two lines, abbreviated, or in a prefix such as a
// transaction number's; a brand's logo, colour or domain under another name;
// what a binary file such as an image holds, though its path is read; an
// empty folder, which git does not keep either; and a local file .gitignore
// keeps out that SKIPPED does not name, because it walks the working tree
// rather than asking git.

// The files whose job is to name brand branches, and this one.
const MAY_NAME_BRANDS = {
    'docs/deployments.csv': 'the deploy ledger: one line per brand branch deployed',
    'docs/tenant-branches.md': 'the branch map, and how a change is ported onto each brand branch',
    'tests/white-label.spec.js': 'this guard, which has to name what it looks for',
};

const BRANDS = [
    ['adpay', /(?<![a-z0-9])adpay(?:go)?(?![a-z0-9])/i],
    ['bizliimt', /bizli+mt/i],
    ['choice_remit', /choice[\s_.-]?remit/i],
    ['compliant_msb', /compliant[\s_.-]?msb/i],
    ['danca', /(?<![a-z0-9])danca(?![a-z0-9])/i],
    ['famremit', /fam[\s_.-]?remit/i],
    ['fink', /(?<![a-z0-9])fink(?![a-z0-9])/i],
    ['jirehpay', /jireh[\s_.-]?pay/i],
    ['mp-money', /(?<![a-z0-9])mp[\s_.-]?money/i],
    ['nuvendrasl', /nuvendra/i],
    ['payrieo', /payrieo/i],
    // and payvelremit, and the sister white-label's own domain
    ['payvel', /payvel/i],
    ['pekepay', /peke[\s_.-]?pay/i],
    ['quiqsend', /quiq[\s_.-]?send/i],
    ['remit_centre', /remit[\s_.-]?cent(?:re|er)/i],
    ['remitpay', /(?<![a-z0-9])remit[\s_.-]?pay(?![a-z])/i],
    ['s-expressmoney', /(?<![a-z0-9])s[\s_.-]?express[\s_.-]?money/i],
    ['salvtech', /salv[\s_.-]?tech/i],
    ['selamsend', /selam[\s_.-]?send/i],
    ['tuhfapay', /tuhfa[\s_.-]?pay/i],
    // and VeloxPays
    ['velox', /velox/i],
    ['waya', /(?<![a-z0-9])waya(?![a-z0-9])/i],
    // the name one ledger brand trades under
    ['xenvia', /xenvia/i],
    ['ypay', /(?<![a-z0-9])ypay(?![a-z0-9])/i],
];

// Ledger lines that are not a brand this guard should look for.
const NOT_BRANDS = {
    remitso: 'the platform every brand runs on; the block above keeps it from customers',
    remitso_demo: "the platform's own demo installation",
    'remitso_feat_close_button-added': "an ad-hoc work branch off the platform's demo",
    tranxfa: "the repository's own name (tranxfa-vue), in its package, paths and docs",
    feature_edit_email_verification_added: 'an ad-hoc work branch that names no brand',
};

// What .gitignore keeps out of the repository, and Claude Code's local
// settings, which hold a developer's own paths.
const SKIPPED_NAMES = new Set(['node_modules', 'dist', 'dist-ssr', 'coverage', 'logs', '.git', '.idea', '.DS_Store', '.env']);
const SKIPPED_PATHS = new Set(['src/assets/flags', 'src/assets/flags.css', '.claude/settings.local.json']);
const skipped = (path, name) => SKIPPED_NAMES.has(name) || SKIPPED_PATHS.has(path)
    || name.endsWith('.local') || name.endsWith('.log')
    || (path.startsWith('.vscode/') && path !== '.vscode/extensions.json');

const repoFiles = (dir = '.') => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const path = dir === '.' ? entry.name : `${dir}/${entry.name}`;
    if (skipped(path, entry.name)) return [];
    if (entry.isDirectory()) return repoFiles(path);
    return entry.isFile() ? [path] : [];
});

// git's own test: a NUL byte near the start means binary.
const textOf = (file) => {
    const buffer = readFileSync(file);
    return buffer.subarray(0, 8000).includes(0) ? null : buffer.toString('utf8');
};

const ledgerBrands = () => [...new Set(readFileSync('docs/deployments.csv', 'utf8')
    .split('\n')
    .filter(line => line.trim() && !line.startsWith('#') && !line.startsWith('date,'))
    .map(line => line.split(',')[1].trim().toLowerCase()))];

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// As the ledger spells it, with any separator, or none, between its parts.
const ledgerPattern = (slug) => new RegExp(
    `(?<![a-z0-9])${slug.split(/[-_\s]+/).map(escaped).join('[\\s_.-]?')}(?![a-z0-9])`,
    'i',
);

describe('main names no brand', () => {
    it('in any file but the fleet documents', () => {
        const patterns = [
            ...BRANDS,
            ...ledgerBrands().filter(slug => !Object.hasOwn(NOT_BRANDS, slug)).map(slug => [slug, ledgerPattern(slug)]),
        ];

        const brandsIn = (text) => [...new Set(patterns.filter(([, pattern]) => pattern.test(text)).map(([brand]) => brand))];

        const named = repoFiles()
            .filter(file => !Object.hasOwn(MAY_NAME_BRANDS, file))
            .flatMap((file) => {
                const inPath = brandsIn(file);
                const inText = (textOf(file) ?? '').split('\n').flatMap((line, index) => {
                    const brands = brandsIn(line);
                    return brands.length ? [`${file}:${index + 1}: ${brands.join(', ')}`] : [];
                });
                return [...(inPath.length ? [`${file}: path names ${inPath.join(', ')}`] : []), ...inText];
            });

        expect(named, 'say "a staging installation", "one brand\'s production" or "the sister white-label" instead').toEqual([]);
    });

    it('knows every brand the deploy ledger lists, or says why it is not one', () => {
        const unknown = ledgerBrands()
            .filter(slug => !Object.hasOwn(NOT_BRANDS, slug) && !BRANDS.some(([, pattern]) => pattern.test(slug)));

        expect(unknown, 'add it to BRANDS with the spellings people write, or to NOT_BRANDS with a reason').toEqual([]);
    });

    it('excuses only ledger lines that still exist', () => {
        const ledger = new Set(ledgerBrands());

        expect(Object.keys(NOT_BRANDS).filter(slug => !ledger.has(slug))).toEqual([]);
    });

    it('spells every hand-written brand so that it matches its own name', () => {
        expect(BRANDS.filter(([brand, pattern]) => !pattern.test(brand)).map(([brand]) => brand)).toEqual([]);
    });

    // A walk that skips too much is green for the wrong reason.
    it('reads the whole tree, dot-folders included, and allows only files that exist', () => {
        const files = repoFiles();

        expect(files).toEqual(expect.arrayContaining([
            '.env.example',
            '.github/ISSUE_TEMPLATE/bug_report.md',
            '.claude/skills/rebrand-tenant/SKILL.md',
            'DEPLOY.md',
            'src/main.js',
            'tests/fixtures/api/travel-orders-open-payment.json',
        ]));
        expect(files.filter(file => file.startsWith('node_modules/') || file.startsWith('dist/'))).toEqual([]);
        expect(Object.keys(MAY_NAME_BRANDS).filter(file => !files.includes(file))).toEqual([]);
    });
});
