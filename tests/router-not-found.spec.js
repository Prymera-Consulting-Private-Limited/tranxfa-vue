import {describe, expect, it} from "vitest";
import en from '@/locales/en.json';
import router from "@/router/index.js";

// An unknown address rendered an empty RouterView with the tab titled
// "Default Title". Seen live on staging.
describe('an address nothing matches', () => {
    it('lands on the not-found page', () => {
        const resolved = router.resolve('/this-page-does-not-exist');

        expect(resolved.name).toBe('notFound');
        // SD-1103: the tab title is copy, so the route names a key and the
        // words live in the catalogue.
        expect(resolved.meta.titleKey).toBe('routes.pageNotFound');
        expect(en.routes.pageNotFound).toBe('Page not found');
    });

    it('still lets the real routes through', () => {
        expect(router.resolve('/dashboard').name).toBe('dashboard');
        expect(router.resolve('/transaction/abc').name).toBe('viewTransaction');
    });
});

describe('scrolling between pages', () => {
    const behave = (to, from, saved) => router.options.scrollBehavior(to, from, saved);

    it('starts a new page at the top', () => {
        expect(behave({hash: ''}, {}, null)).toEqual({top: 0});
    });

    it('restores the position on back and forward', () => {
        expect(behave({hash: ''}, {}, {left: 0, top: 420})).toEqual({left: 0, top: 420});
    });

    it('goes to the anchor the link asked for', () => {
        expect(behave({hash: '#send-money'}, {}, null)).toMatchObject({el: '#send-money'});
    });

    // SD-2450: the flight results keep their filters and sort on the url, so
    // every tick, slider and sort is a navigation of the page to itself. Sent
    // to the top each time, the customer lost their place in the panel.
    it('leaves the flight results where they are when only their url changes', () => {
        const from = router.resolve('/travel/flights?from=SYD&to=MEL&depart=2027-02-24');
        const to = router.resolve('/travel/flights?from=SYD&to=MEL&depart=2027-02-24&airlines=QF');

        expect(to.name).toBe('flights');
        expect(behave(to, from, null)).toBe(false);
        // Back and forward still put the customer back where they were.
        expect(behave(to, from, {left: 0, top: 420})).toEqual({left: 0, top: 420});
    });

    it('still starts the flight results at the top when they are arrived at from another page', () => {
        expect(behave(router.resolve('/travel/flights?from=SYD'), router.resolve('/dashboard'), null)).toEqual({top: 0});
    });

    // Their pages are new pages: the customer pressed Next at the foot of one.
    it('still starts a list that pages through its url at the top', () => {
        const to = router.resolve('/travel/bookings?page=2');

        expect(to.name).toBe('travelBookings');
        expect(behave(to, router.resolve('/travel/bookings'), null)).toEqual({top: 0});
    });

    // The flights have no page, so nothing about the page rule reaches them:
    // the sort keeps their place as a filter does.
    it('leaves the flight results where they are when the sort changes', () => {
        const from = router.resolve('/travel/flights?from=SYD&to=MEL&depart=2027-02-24&airlines=QF');
        const to = router.resolve('/travel/flights?from=SYD&to=MEL&depart=2027-02-24&airlines=QF&sort=fastest');

        expect(behave(to, from, null)).toBe(false);
    });
});

// The hotel results keep their filters, sort and page on the url as the flight
// results do, and every one of those was a navigation that sent the customer
// back to the top: a ticked star rating lost their place in the results. A page
// turn is the exception, since Next sits at the foot of the list.
describe('scrolling the hotel results', () => {
    const behave = (to, from, saved) => router.options.scrollBehavior(to, from, saved);

    const SEARCH = '/travel/hotels?region=01a0a6a5-ee4c-70bd-b0cc-376c185ad81d&checkin=2027-02-24&checkout=2027-02-27&guests=2';
    const at = (params = '') => router.resolve(`${SEARCH}${params}`);

    it('leaves them where they are when a filter or the sort changes', () => {
        expect(at().name).toBe('hotels');
        expect(behave(at('&stars=5'), at(), null)).toBe(false);
        expect(behave(at('&stars=5&amenities=garden'), at('&stars=5'), null)).toBe(false);
        expect(behave(at('&stars=5&sort=price_asc'), at('&stars=5'), null)).toBe(false);
    });

    // A filter, the sort and Clear all each go back to the first page, so on a
    // later page the url loses its page as well. That is not a page turn.
    it('leaves them where they are on a later page too, though the change goes back to the first', () => {
        expect(behave(at('&stars=5'), at('&page=3'), null)).toBe(false);
        expect(behave(at('&sort=price_asc'), at('&page=2'), null)).toBe(false);
        expect(behave(at(), at('&stars=5&page=2'), null)).toBe(false);
    });

    it('starts a new page at the top', () => {
        expect(behave(at('&page=2'), at(), null)).toEqual({top: 0});
        expect(behave(at('&stars=5&page=3'), at('&stars=5&page=2'), null)).toEqual({top: 0});
        // Back to the first page, whose url carries no page at all.
        expect(behave(at('&stars=5'), at('&stars=5&page=2'), null)).toEqual({top: 0});
        // Next on a url just opened: the one star reads off it as text, and the
        // view writes its stars as a list.
        const next = router.resolve({path: '/travel/hotels', query: {...at('&stars=5').query, stars: ['5'], page: '2'}});
        expect(behave(next, at('&stars=5'), null)).toEqual({top: 0});
    });

    it('starts them at the top when they are arrived at from another page', () => {
        expect(behave(at('&page=2'), router.resolve('/dashboard'), null)).toEqual({top: 0});
        expect(behave(at(), router.resolve('/travel/hotel/abc/conrad-los-angeles'), null)).toEqual({top: 0});
    });

    it('still restores the position on back and forward, a page turn included', () => {
        expect(behave(at('&stars=5'), at(), {left: 0, top: 420})).toEqual({left: 0, top: 420});
        expect(behave(at('&page=2'), at(), {left: 0, top: 420})).toEqual({left: 0, top: 420});
    });

    it('still goes to the anchor the link asked for', () => {
        expect(behave(at('&stars=5#results'), at(), null)).toMatchObject({el: '#results'});
    });
});
