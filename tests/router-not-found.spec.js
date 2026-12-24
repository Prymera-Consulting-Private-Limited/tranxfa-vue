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
});
