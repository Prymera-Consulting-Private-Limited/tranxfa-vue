import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vitest";
import {readFileSync} from "node:fs";
import {createPinia, setActivePinia} from "pinia";
import {flushPromises, mount} from "@vue/test-utils";
import {createMemoryHistory, createRouter} from "vue-router";
import moment from "moment";
import {fixture, mockApi} from "./fixtures.js";
import {installFakeEcho} from "./helpers.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), delete: vi.fn(), defaults: {}, interceptors: {request: {use: vi.fn()}, response: {use: vi.fn()}}}}));

// Three faults in the filters beside the travel results, each one a place the
// customer lost:
//
//   - Clear all in a filter panel, and Clear filters in the flights' "nothing
//     matches" state, each take themselves away when pressed. Focus went with
//     them to <body>, so a keyboard or screen reader user started again from
//     the top of the page. It now lands on a heading that stays: the panel's
//     own for Clear all, the results heading for Clear filters.
//   - The hotel filter column never stuck. lg:sticky was on the panel inside
//     the <aside>, and the aside, a grid item of a grid with lg:items-start, is
//     only as tall as the panel, so the panel had no room to move. The flight
//     filters hold it on the aside, whose grid area runs the full height of
//     the results; the hotel filters now do the same.
//   - A hotel filter or sort change sent the page to the top. That half is in
//     router-not-found.spec.js, where the router's scrollBehavior is pinned;
//     here is the guard that the results pages leave scrolling to it.
//
// What this cannot judge: jsdom has no layout, so it cannot see a column stick
// or a window scroll. The sticky rule is pinned by its classes and where they
// sit (on the grid item itself), and has to be looked at on staging. Focus is
// real in jsdom once the page is attached to the document, and an element that
// is taken away while focused leaves <body> focused, as a browser does, so the
// focus tests reproduce the fault itself.
//
// The views reach a machine that calls useCustomerStore() at module scope, so
// Pinia is active before anything under src/views is imported.
setActivePinia(createPinia());

const axios = (await import('axios')).default;
const {default: FlightResults} = await import('@/views/Travel/Flights/IndexView.vue');
const {default: FlightFilters} = await import('@/views/Travel/Flights/Partials/FlightFilters.vue');
const {default: HotelResults} = await import('@/views/Travel/Hotels/IndexView.vue');
const {default: HotelFilters} = await import('@/views/Travel/Hotels/Partials/HotelFilters.vue');
const {default: EmptyHotels} = await import('@/views/Travel/Hotels/Partials/EmptyHotels.vue');
const {useCustomerStore} = await import('@/stores/customer.js');
const {default: Customer} = await import('@/models/customer.js');

const read = file => readFileSync(file, 'utf8');

const LAYOUT = {CustomerLayout: {template: '<div><slot /></div>'}};

const blank = {template: '<div />'};

let mounted = [];

const keep = (wrapper) => {
    mounted.push(wrapper);
    return wrapper;
};

// Both search bars lay their calendars out on a media query, which jsdom does
// not have.
beforeAll(() => {
    vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
});

beforeEach(() => {
    installFakeEcho();
    useCustomerStore().reset();
});

afterEach(() => {
    mounted.forEach(wrapper => wrapper.unmount());
    mounted = [];
    vi.clearAllMocks();
    vi.restoreAllMocks();
});

// --- The flight results ------------------------------------------------------

const FLIGHTS = '/client/v1/travel/flights';

const depart = moment().add(14, 'days').format('YYYY-MM-DD');

// The SYD-MEL capture: seven fares, QF439 the one Qantas fare and non-stop.
// It lapsed minutes after it was taken, so it is moved on here.
const flightSearch = () => {
    const answer = fixture('flights-search-syd-mel');
    answer.search.expires_at = moment().add(20, 'minutes').toISOString();

    return answer;
};

async function flightResults(params = '') {
    axios.post.mockImplementation(async (url) => {
        if (url === `${FLIGHTS}/search`) {
            return {status: 200, data: flightSearch()};
        }

        throw Object.assign(new Error('HTTP 404'), {response: {status: 404, data: {}}});
    });
    axios.get.mockImplementation(async () => {
        throw Object.assign(new Error('HTTP 404'), {response: {status: 404, data: {}}});
    });

    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            {path: '/travel/flights', name: 'flights', component: blank},
            {path: '/travel/flights/quote/:id', name: 'flightQuote', component: blank},
        ],
    });
    await router.push(`/travel/flights?from=SYD&to=MEL&depart=${depart}${params}`);
    await router.isReady();

    const wrapper = keep(mount(FlightResults, {
        attachTo: document.body,
        global: {plugins: [router], stubs: {...LAYOUT, VueDatePicker: true}},
    }));
    await flushPromises();

    return {wrapper, router};
}

// --- The hotel results -------------------------------------------------------

const REGION = '01a0a6a5-ee4c-70bd-b0cc-376c185ad81d';

// profile-05 carries a nationality, so the search runs without asking for one.
function loadCustomer() {
    const store = useCustomerStore();
    store.customer.data = Customer.getInstance(fixture('profile-05-onboarded'));
    store.isLoaded = true;
}

// The capture's two hotels: one of two stars, one of five.
async function hotelResults(params = '') {
    mockApi(axios, {
        '/client/v1/countries': 'countries',
        '/client/v1/travel/regions': 'travel-regions-los-angeles',
        '/client/v1/travel/hotels/search/region': 'travel-hotels-search-region',
    });
    loadCustomer();

    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            {path: '/travel/hotels', name: 'hotels', component: blank},
            {path: '/travel/hotel/:id/:slug', name: 'viewHotel', component: blank},
        ],
    });
    await router.push(`/travel/hotels?region=${REGION}&guests=2${params}`);
    await router.isReady();

    const wrapper = keep(mount(HotelResults, {
        attachTo: document.body,
        global: {plugins: [router], stubs: {...LAYOUT, SearchBar: blank}},
    }));
    await flushPromises();

    return {wrapper, router};
}

const buttonSaying = (wrapper, words) => wrapper.findAll('button').find(button => button.text().trim() === words);

/**
 * Focuses the button the way a keyboard user arrives at it, presses it, and
 * waits for the url and the page to settle.
 */
async function press(button) {
    button.element.focus();
    expect(document.activeElement, 'the button could not be focused, so nothing below means anything').toBe(button.element);

    await button.trigger('click');
    await flushPromises();
}

describe('focus after a Clear button takes itself away', () => {
    it('lands on the flight filter panel\'s heading after Clear all', async () => {
        const {wrapper, router} = await flightResults('&airlines=QF');
        const panel = wrapper.findComponent(FlightFilters);

        await press(buttonSaying(panel, 'Clear all'));

        expect(router.currentRoute.value.query.airlines).toBeUndefined();
        expect(buttonSaying(panel, 'Clear all')).toBeUndefined();
        expect(document.activeElement).not.toBe(document.body);
        expect(document.activeElement).toBe(panel.find('h2').element);
        expect(document.activeElement.textContent.trim()).toBe('Filters');
        // A place to read from, out of the tab order.
        expect(document.activeElement.getAttribute('tabindex')).toBe('-1');
    });

    it('lands on the flight results heading after the empty state\'s Clear filters, reading the count it brought back', async () => {
        // Qantas has one fare, and it is non-stop.
        const {wrapper} = await flightResults('&airlines=QF&stops=1');

        expect(wrapper.text()).toContain('No fares match your filters');

        // What a screen reader reads is the heading as it stands at the moment
        // focus arrives, so that is when it is read here too.
        const heading = wrapper.find('h1').element;
        let readOnArrival = null;
        heading.addEventListener('focus', () => {
            readOnArrival = heading.textContent.trim();
        });

        await press(buttonSaying(wrapper, 'Clear filters'));

        expect(buttonSaying(wrapper, 'Clear filters')).toBeUndefined();
        expect(document.activeElement).not.toBe(document.body);
        expect(document.activeElement).toBe(heading);
        expect(readOnArrival, 'focus arrived before the url had landed').toBe('7 fares found');
        expect(document.activeElement.getAttribute('tabindex')).toBe('-1');
    });

    it('lands on the hotel filter panel\'s heading after Clear all', async () => {
        const {wrapper, router} = await hotelResults('&stars=5');
        const panel = wrapper.findComponent(HotelFilters);

        await press(buttonSaying(panel, 'Clear all'));

        expect(router.currentRoute.value.query.stars).toBeUndefined();
        expect(buttonSaying(panel, 'Clear all')).toBeUndefined();
        expect(document.activeElement).not.toBe(document.body);
        expect(document.activeElement).toBe(panel.find('h3').element);
        expect(document.activeElement.textContent.trim()).toBe('Filters');
        expect(document.activeElement.getAttribute('tabindex')).toBe('-1');
    });

    // The hotels' own "no hotels match" state has no button, so there is
    // nothing there to take focus away. Should one be added, it needs the
    // flights' treatment and a test beside the one above.
    it('finds no Clear button in the hotels\' "no hotels match" state', async () => {
        // Two stars and five, so three matches neither.
        const {wrapper} = await hotelResults('&stars=3');
        const results = wrapper.find('aside').element.nextElementSibling;

        expect(wrapper.findComponent(EmptyHotels).text()).toContain('No hotels match your filters');
        expect(results.contains(wrapper.findComponent(EmptyHotels).element)).toBe(true);
        expect(results.querySelectorAll('button')).toHaveLength(0);
    });
});

// --- The sticky column -------------------------------------------------------

// The classes that make the column stick, and its panel scroll on its own.
const STICKY = /^lg:(?:sticky|top-|max-h-|overflow-)/;

/**
 * @param {import('@vue/test-utils').VueWrapper} wrapper
 */
function column(wrapper) {
    const aside = wrapper.find('aside');

    return {
        aside,
        grid: aside.element.parentElement,
        panel: wrapper.find('aside > div'),
    };
}

describe('the filter column stays beside the results', () => {
    it.each([
        ['flight', () => flightResults()],
        ['hotel', () => hotelResults()],
    ])('sticks on the %s results\' grid item itself, which has room to move', async (name, open) => {
        const {wrapper} = await open();
        const {aside, grid, panel} = column(wrapper);

        expect(aside.exists()).toBe(true);
        // The aside is the grid item. lg:items-start leaves it only as tall as
        // its panel, but its grid area runs the full height of the results.
        expect([...grid.classList]).toEqual(expect.arrayContaining(['lg:grid', 'lg:items-start']));
        expect(aside.classes()).toEqual(expect.arrayContaining(['lg:sticky', 'lg:top-6']));
        // Nothing inside it sticks: it would have no room.
        expect(aside.findAll('[class*="sticky"]')).toHaveLength(0);
        // Taller than the window, the panel scrolls itself.
        expect(panel.classes()).toEqual(expect.arrayContaining(['lg:max-h-[calc(100vh-3rem)]', 'lg:overflow-y-auto']));
    });

    // The two products' columns give way, stick and scroll alike, so a change
    // to one offset is a change to both.
    it('sticks the hotel column exactly as the flight column', async () => {
        const flights = column((await flightResults()).wrapper);
        const hotels = column((await hotelResults()).wrapper);
        const stickyOf = ({aside, panel}) => [...aside.classes(), ...panel.classes()].filter(name => STICKY.test(name)).sort();

        expect(stickyOf(hotels)).toEqual(stickyOf(flights));
    });
});

// --- One way to scroll -------------------------------------------------------

// A page turn on the hotel results used to scroll twice: the page smoothly to
// its results, and the router straight to the top as the url landed, each
// cutting the other off. The router's scrollBehavior is now the one mechanism
// (router-not-found.spec.js): it keeps the place on a filter or sort change
// and goes to the top on a new page. This keeps the results pages, and every
// partial they import, from scrolling by themselves again.
//
// Matched called plainly or optionally (PM-014), on a window or an element.
// What it cannot judge: a scroll made through a library or a directive, or by
// a component more than one import below the page.
const RESULTS_PAGES = [
    'src/views/Travel/Hotels/IndexView.vue',
    'src/views/Travel/Flights/IndexView.vue',
];

const SCROLLS = /(?:^|[^\w$])(?:scrollIntoView|scrollTo|scrollBy|scroll)(?:\?\.)?\(|\.scroll(?:Top|Left)\s*=(?!=)/m;

// The page and every view it imports, read from its own imports so that a
// partial added later is covered without anybody listing it.
const partsOf = page => [page, ...[...read(page).matchAll(/from\s+["']@\/(views\/[\w/]+\.vue)["']/g)].map(([, path]) => `src/${path}`)];

describe('the travel results leave scrolling to the router', () => {
    it('reads the partials each page imports', () => {
        expect(partsOf('src/views/Travel/Hotels/IndexView.vue')).toEqual(expect.arrayContaining([
            'src/views/Travel/Hotels/Partials/HotelPagination.vue',
            'src/views/Travel/Hotels/Partials/HotelFilters.vue',
            'src/views/Travel/Hotels/Partials/HotelSort.vue',
        ]));
        expect(partsOf('src/views/Travel/Flights/IndexView.vue')).toEqual(expect.arrayContaining([
            'src/views/Travel/Flights/Partials/FlightFilters.vue',
            'src/views/Travel/Flights/Partials/FlightSort.vue',
        ]));
    });

    it.each(RESULTS_PAGES.flatMap(partsOf))('%s scrolls nothing itself', (file) => {
        expect(read(file)).not.toMatch(SCROLLS);
    });
});
