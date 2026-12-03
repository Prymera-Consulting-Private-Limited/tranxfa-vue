import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vitest";
import {mount} from "@vue/test-utils";
import {h} from "vue";
import fs from "node:fs";
import path from "node:path";
import en from "@/locales/en.json";
import es from "@/locales/es.json";

// SD-2078: since SD-2059 the app asked once and remembered the answer for 90
// days, with no way back. Withdrawing consent must be as easy as giving it:
// - "Configuración de cookies", on the sign-in screens and in the footer of
//   every signed-in page, brings the banner back;
// - "Solo esenciales" after "Aceptar todas" withdraws consent: Google, the
//   Pixel and Clarity are told, their cookies go, and the page reloads.

const NOW = new Date('2026-12-03T12:00:00Z');
const DENIED = {
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
};

// Google and Meta write their cookies on xenvia.eu, not only on this host, so
// the page has to be on app.xenvia.eu for a test to see both kinds.
beforeAll(() => window.jsdom.reconfigure({url: 'https://app.xenvia.eu/'}));
afterAll(() => window.jsdom.reconfigure({url: 'http://localhost:3000/'}));

// The module remembers that it has granted, as the page does, so each test
// gets a fresh copy.
async function consent() {
    vi.resetModules();
    return import('@/consent.js');
}

function cookieNames() {
    return document.cookie.split(';').map(part => part.split('=')[0].trim()).filter(Boolean).sort();
}

function store(level) {
    localStorage.setItem('xenvia_cookie_consent', JSON.stringify({level, timestamp: NOW.toISOString()}));
}

beforeEach(() => {
    localStorage.clear();
    window.gtag = vi.fn();
});

afterEach(() => {
    for (const name of cookieNames()) {
        document.cookie = `${name}=; Max-Age=0; path=/`;
        document.cookie = `${name}=; Max-Age=0; path=/; domain=.xenvia.eu`;
    }
    delete window.gtag;
    delete window.fbq;
    delete window._fbq;
    delete window.clarity;
    document.head.querySelectorAll('script[src]').forEach(script => script.remove());
});

describe('"Solo esenciales" after "Aceptar todas"', () => {
    async function withdraw() {
        const {chooseConsent} = await consent();
        const reload = vi.fn();
        chooseConsent('all', NOW, reload);
        window.gtag.mockClear();

        chooseConsent('essential', NOW, reload);

        return reload;
    }

    it('denies Google all four signals again', async () => {
        await withdraw();

        expect(window.gtag).toHaveBeenCalledWith('consent', 'update', DENIED);
    });

    it('tells the Pixel and Clarity, each in its own documented call', async () => {
        await withdraw();

        // Neither library has arrived in a test, so the calls wait in the
        // queues each loader keeps for it.
        expect([...window.fbq.queue].map(args => [...args])).toContainEqual(['consent', 'revoke']);
        expect(window.clarity.q.map(args => [...args])).toContainEqual(['consentv2', {ad_Storage: 'denied', analytics_Storage: 'denied'}]);
    });

    it('clears the tags\' cookies, on this host and on xenvia.eu, and nothing else', async () => {
        document.cookie = '_ga=GA1.1.123; path=/; domain=.xenvia.eu';
        document.cookie = '_ga_09D5GXFFJ7=GS2.1.s1; path=/; domain=.xenvia.eu';
        document.cookie = '_gcl_au=1.1.456; path=/; domain=.xenvia.eu';
        document.cookie = '_fbp=fb.1.789; path=/; domain=.xenvia.eu';
        document.cookie = '_clck=abc; path=/; domain=.xenvia.eu';
        document.cookie = '_clsk=def; path=/';
        document.cookie = 'XSRF-TOKEN=keep; path=/';
        document.cookie = 'site_language=es; path=/; domain=.xenvia.eu';

        await withdraw();

        expect(cookieNames()).toEqual(['XSRF-TOKEN', 'site_language']);
    });

    it('records the new choice, then reloads so nothing that started keeps running', async () => {
        const reload = await withdraw();

        expect(reload).toHaveBeenCalledTimes(1);
        expect(JSON.parse(localStorage.getItem('xenvia_cookie_consent')).level).toBe('essential');

        // The reloaded page starts nothing.
        delete window.fbq;
        delete window.clarity;
        document.head.querySelectorAll('script[src]').forEach(script => script.remove());
        window.gtag.mockClear();
        const {restoreConsent} = await consent();

        expect(restoreConsent()).toBe('essential');
        expect(window.gtag).not.toHaveBeenCalled();
        expect(document.head.querySelectorAll('script[src]')).toHaveLength(0);
    });

    it('works the same for consent given on an earlier visit', async () => {
        store('all');
        const {restoreConsent, chooseConsent} = await consent();
        restoreConsent();
        window.gtag.mockClear();
        const reload = vi.fn();

        chooseConsent('essential', NOW, reload);

        expect(window.gtag).toHaveBeenCalledWith('consent', 'update', DENIED);
        expect(reload).toHaveBeenCalledTimes(1);
    });
});

describe('a choice that withdraws nothing', () => {
    it('"Solo esenciales" again neither tells anyone nor reloads', async () => {
        store('essential');
        const {restoreConsent, chooseConsent} = await consent();
        restoreConsent();
        const reload = vi.fn();

        chooseConsent('essential', NOW, reload);

        expect(window.gtag).not.toHaveBeenCalled();
        expect(reload).not.toHaveBeenCalled();
    });

    it('"Aceptar todas" after essentials starts the tags without a reload', async () => {
        store('essential');
        const {restoreConsent, chooseConsent} = await consent();
        restoreConsent();
        const reload = vi.fn();

        chooseConsent('all', NOW, reload);

        expect(window.gtag).toHaveBeenCalledWith('consent', 'update', expect.objectContaining({ad_storage: 'granted'}));
        expect(typeof window.clarity).toBe('function');
        expect(reload).not.toHaveBeenCalled();
    });
});

describe('"Configuración de cookies"', () => {
    // The link and the banner must share one copy of the open flag, as they do
    // in the app.
    async function mountPage() {
        vi.resetModules();
        const {default: CookieBanner} = await import('@/components/CookieBanner.vue');
        const {default: CookieSettingsLink} = await import('@/components/CookieSettingsLink.vue');

        return mount({render: () => h('div', [h(CookieSettingsLink), h(CookieBanner)])});
    }

    const button = (wrapper, text) => wrapper.findAll('button').find(b => b.text() === text);

    it('brings the banner back for a customer who has already chosen', async () => {
        store('all');
        const wrapper = await mountPage();
        expect(wrapper.find('section').exists()).toBe(false);

        await button(wrapper, 'Cookie settings').trigger('click');

        expect(wrapper.find('section').exists()).toBe(true);
        expect(button(wrapper, 'Essential only').exists()).toBe(true);
        expect(button(wrapper, 'Accept all').exists()).toBe(true);
    });

    it('closes again once they choose', async () => {
        store('essential');
        const wrapper = await mountPage();
        await button(wrapper, 'Cookie settings').trigger('click');

        await button(wrapper, 'Accept all').trigger('click');

        expect(wrapper.find('section').exists()).toBe(false);
        expect(JSON.parse(localStorage.getItem('xenvia_cookie_consent')).level).toBe('all');
    });

    it('reads "Configuración de cookies" in Spanish', () => {
        expect(es.cookies.settings).toBe('Configuración de cookies');
        expect(en.cookies.settings).toBe('Cookie settings');
    });

    // A source check: each screen renders the link. Mounting the four auth views
    // would need the router, the stores and the API, to learn nothing more.
    it.each([
        'src/views/SignInView.vue',
        'src/views/SignUpView.vue',
        'src/views/ForgotPasswordView.vue',
        'src/views/ResetPasswordView.vue',
        'src/components/Footer.vue',
    ])('is on %s', (file) => {
        const source = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');

        expect(source).toContain('import CookieSettingsLink from "@/components/CookieSettingsLink.vue"');
        expect(source).toMatch(/<CookieSettingsLink\s*\/>/);
    });
});
