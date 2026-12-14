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
