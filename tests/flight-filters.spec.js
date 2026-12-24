import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vitest";
import {createPinia, setActivePinia} from "pinia";
import {flushPromises, mount} from "@vue/test-utils";
import {createMemoryHistory, createRouter} from "vue-router";
import {readdirSync, readFileSync} from "node:fs";
import moment from "moment";
import {fixture} from "./fixtures.js";
import {installFakeEcho} from "./helpers.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), delete: vi.fn(), defaults: {}, interceptors: {request: {use: vi.fn()}, response: {use: vi.fn()}}}}));

// SD-2450: filter and sort the flight search results, in the browser, from the
// answer already in memory - mirroring the hotel results' filters.
//
// Driven mainly by the real SYD-MEL search captured from a staging
// installation on 23 Dec 2026 (tests/fixtures/README.md): seven one-way fares,
// four non-stop and three with one stop. Return trips, two and more stops, missing
// durations, unreadable times and a schedule are written by hand below, in
// the same shapes, because no capture has them.
//
// The rulings this spec holds:
//   - an offer's stops are the most any direction makes; 2+ is one group;
//   - an airline matches when any flight on the offer is sold by it;
//   - times of day are the outbound journey's, on the airport's own clock;
//   - journey time is the longest direction, connection time the longest wait
//     on the ground; a ceiling drops an offer when any figure it can read is
//     over it, and never on a figure it cannot read;
//   - a connecting airport, once chosen, leaves out every non-stop offer;
//   - the price ceiling is for priced offers only, labelled the way the hotel
//     price filter is, and never offered for a schedule;
//   - options and counts come from the unfiltered results;
//   - the filters and the sort live on the url, exactly as the hotel results'
//     do (ruling of 24 Dec 2026, "match hotels fully"): a refresh, the back
//     button and a shared link keep them; changing one rewrites the url and
//     never asks the api again; a different search, a change of mode included,
//     drops them; the same search asked again keeps them; defaults stay off
//     the url, and nothing read from it is trusted;
//   - sorting is stable: offers that tie keep the api's order.
//
// What it cannot judge: jsdom has no layout, so the column beside the results,
// the sticky panel and the Filters button giving way to it on a wide screen
// are pinned by their classes and have to be looked at on staging. Nor can it
// drag a slider: it sets the values a drag would pass through, firing the
// input events a drag fires and then the change event letting go fires; it
// cannot count the navigations a browser allows, or see where the window is
// scrolled (the router's own spec pins the scroll). Nor can it reload
// the page or press the browser's own back button: a refresh is a fresh mount
// on a url that already has the params, and the back button is the router's
// memory history stepping back, which is the same route change the browser's
// popstate makes.
setActivePinia(createPinia());

const axios = (await import('axios')).default;
const {default: FlightSearch} = await import('@/models/travel/flights/flight_search.js');
const {default: FlightOffer} = await import('@/models/travel/flights/flight_offer.js');
const filtering = await import('@/composables/travel/flights/flight_filters.js');
const {default: SearchView} = await import('@/views/Travel/Flights/IndexView.vue');
const {default: FlightFilters} = await import('@/views/Travel/Flights/Partials/FlightFilters.vue');
const {default: FlightSort} = await import('@/views/Travel/Flights/Partials/FlightSort.vue');
const {default: FareOptions} = await import('@/views/Travel/Flights/Partials/FareOptions.vue');
const {default: FlightSearchBar} = await import('@/views/Travel/Flights/Partials/FlightSearchBar.vue');
const {getCriteria, getQuery} = await import('@/composables/travel/flights/flight_utils.js');

const {getFacets, getFilteredResults, getFilters, getSortedResults, getSortOptions, getDefaultSort, hasFilters, SORT} = filtering;
const {getFiltersFromQuery, getFiltersQuery, getSortFromQuery, getSortQuery} = filtering;

const BASE = '/client/v1/travel/flights';

const read = f => readFileSync(f, 'utf8');

const sourceFiles = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:js|vue)$/.test(entry.name) ? [path] : [];
});

// --- The capture -----------------------------------------------------------

const SEARCH = () => fixture('flights-search-syd-mel');

const MONEY = {currency: 'AUD', decimalPlaces: 2};

const captured = () => FlightSearch.getInstance(SEARCH()).offers;

// An offer by its flights: "VA515+VA734", and "QF1 / JQ2+JQ3" for a return.
const nameOf = offer => offer.itineraries.map(itinerary => itinerary.segments.map(segment => segment.flightNumber).join('+')).join(' / ');
const names = offers => offers.map(nameOf);

// The capture in the api's own order, cheapest first.
const API_ORDER = ['VA800', 'JQ501', 'QF439', 'JQ509', 'VA515+VA734', 'JQ416+JQ451', 'VA658+VA284'];

const NON_STOP = ['VA800', 'JQ501', 'QF439', 'JQ509'];

const filtered = (patch, offers = captured()) => names(getFilteredResults(offers, {...getFilters(), ...patch}));

// --- Hand-made journeys, in the capture's shapes ---------------------------

const money = (key, minor) => ({
    [key]: minor,
    [`${key}_decimal`]: (minor / 100).toFixed(2),
    [`${key}_formatted`]: (minor / 100).toFixed(2),
    [`${key}_currency_prefixed`]: `AUD ${(minor / 100).toFixed(2)}`,
});

const CARRIERS = {VA: 'Virgin Australia', JQ: 'Jetstar', QF: 'Qantas Airways'};

const OUT = '2027-02-24';
const BACK = '2027-03-03';

const seg = (from, to, departs, arrives, carrier, number) => ({
    departure: {iata_code: from, terminal: null, at: departs},
    arrival: {iata_code: to, terminal: null, at: arrives},
    carrier: {code: carrier, name: CARRIERS[carrier] ?? carrier},
    operating_carrier: null,
    flight_number: `${carrier}${number}`,
    aircraft: null,
    duration: null,
    cabin: 'ECONOMY',
});

const leg = (duration, ...segments) => ({duration, stops: segments.length - 1, segments});

const fare = (id, total, ...itineraries) => ({
    id, itineraries, validating_carriers: [], seats_remaining: null, fare: null, bookable: false, breakdown: [], ...money('total', total),
});

const offersOf = (...raw) => FlightOffer.getCollection(raw);

// A return with a non-stop out and one stop back, and a return non-stop both
// ways. Each one's return leaves at the time of day the other's outbound does,
// so a filter that read the return would be caught.
const RETURNS = () => offersOf(
    fare('r1', 30000,
        leg('PT1H35M', seg('SYD', 'MEL', `${OUT}T07:00:00`, `${OUT}T08:35:00`, 'QF', '1')),
        leg('PT4H30M',
            seg('MEL', 'OOL', `${BACK}T19:00:00`, `${BACK}T21:10:00`, 'JQ', '2'),
            seg('OOL', 'SYD', `${BACK}T22:00:00`, `${BACK}T23:30:00`, 'JQ', '3'))),
    fare('r2', 25000,
        leg('PT1H35M', seg('SYD', 'MEL', `${OUT}T18:00:00`, `${OUT}T19:35:00`, 'VA', '4')),
        leg('PT1H35M', seg('MEL', 'SYD', `${BACK}T07:00:00`, `${BACK}T08:35:00`, 'VA', '5'))),
);

// Two stops, three stops, and a non-stop.
const MANY_STOPS = () => offersOf(
    fare('t1', 40000, leg('PT7H10M',
        seg('SYD', 'CBR', `${OUT}T06:00:00`, `${OUT}T07:00:00`, 'VA', '6'),
        seg('CBR', 'ADL', `${OUT}T07:40:00`, `${OUT}T09:30:00`, 'VA', '7'),
        seg('ADL', 'MEL', `${OUT}T11:30:00`, `${OUT}T13:10:00`, 'VA', '8'))),
    fare('t2', 45000, leg('PT12H',
        seg('SYD', 'BNE', `${OUT}T05:00:00`, `${OUT}T06:30:00`, 'QF', '9'),
        seg('BNE', 'CNS', `${OUT}T07:00:00`, `${OUT}T09:30:00`, 'QF', '10'),
        seg('CNS', 'DRW', `${OUT}T10:15:00`, `${OUT}T12:00:00`, 'QF', '11'),
        seg('DRW', 'MEL', `${OUT}T13:00:00`, `${OUT}T17:00:00`, 'QF', '12'))),
    fare('d1', 20000, leg('PT1H35M', seg('SYD', 'MEL', `${OUT}T08:00:00`, `${OUT}T09:35:00`, 'JQ', '13'))),
);

// Durations the supplier did not send, on a one-way and on one direction of a
// return: n3 is known to take at least 2h, out, and n5 at least 4h 30m, back.
const NO_DURATIONS = () => offersOf(
    fare('n1', 10000, leg(null, seg('SYD', 'MEL', `${OUT}T07:00:00`, `${OUT}T08:35:00`, 'VA', '20'))),
    fare('n2', 12000, leg('PT1H35M', seg('SYD', 'MEL', `${OUT}T09:00:00`, `${OUT}T10:35:00`, 'QF', '21'))),
    fare('n3', 11000,
        leg('PT2H', seg('SYD', 'MEL', `${OUT}T10:00:00`, `${OUT}T12:00:00`, 'JQ', '22')),
        leg(null, seg('MEL', 'SYD', `${BACK}T10:00:00`, `${BACK}T12:00:00`, 'JQ', '23'))),
    fare('n4', 13000, leg('PT3H', seg('SYD', 'MEL', `${OUT}T06:00:00`, `${OUT}T09:00:00`, 'VA', '24'))),
    fare('n5', 14000,
        leg(null, seg('SYD', 'MEL', `${OUT}T11:00:00`, `${OUT}T12:35:00`, 'QF', '25')),
        leg('PT4H30M',
            seg('MEL', 'OOL', `${BACK}T19:00:00`, `${BACK}T21:10:00`, 'QF', '26'),
            seg('OOL', 'SYD', `${BACK}T22:00:00`, `${BACK}T23:30:00`, 'QF', '27'))),
);

// A connection with no landing time, a short one, and one overnight.
const CONNECTIONS = () => offersOf(
    fare('c1', 30000, leg('PT4H',
        {...seg('SYD', 'OOL', `${OUT}T06:00:00`, null, 'VA', '40')},
        seg('OOL', 'MEL', `${OUT}T08:00:00`, `${OUT}T10:00:00`, 'VA', '41'))),
    fare('c2', 31000, leg('PT4H',
        seg('SYD', 'CBR', `${OUT}T06:00:00`, `${OUT}T07:00:00`, 'QF', '42'),
        seg('CBR', 'MEL', `${OUT}T07:30:00`, `${OUT}T09:00:00`, 'QF', '43'))),
    fare('c3', 32000, leg('PT9H',
        seg('SYD', 'ADL', `${OUT}T21:00:00`, `${OUT}T23:00:00`, 'JQ', '44'),
        seg('ADL', 'MEL', '2027-02-25T00:30:00', '2027-02-25T02:00:00', 'JQ', '45'))),
);

// Waits read and not, on one offer. p1 waits 40 minutes at CBR and then has
// no landing time at ADL; p2 has no landing time at OOL on the way out and
// waits six hours at OOL on the way back. Each waits at least as long as the
// wait that can be read, wherever the other one falls.
const PART_READ = () => offersOf(
    fare('p1', 33000, leg('PT6H',
        seg('SYD', 'CBR', `${OUT}T06:00:00`, `${OUT}T07:00:00`, 'VA', '60'),
        seg('CBR', 'ADL', `${OUT}T07:40:00`, null, 'VA', '61'),
        seg('ADL', 'MEL', `${OUT}T10:00:00`, `${OUT}T12:00:00`, 'VA', '62'))),
    fare('p2', 34000,
        leg('PT4H30M',
            seg('SYD', 'OOL', `${OUT}T06:00:00`, null, 'JQ', '63'),
            seg('OOL', 'MEL', `${OUT}T09:00:00`, `${OUT}T10:30:00`, 'JQ', '64')),
        leg('PT9H',
            seg('MEL', 'OOL', `${BACK}T06:00:00`, `${BACK}T07:30:00`, 'JQ', '65'),
            seg('OOL', 'SYD', `${BACK}T13:30:00`, `${BACK}T15:00:00`, 'JQ', '66'))),
);

// A Qantas flight that Jetstar flies, beside a Virgin Australia one. The fare
// is sold by Qantas, so it is Qantas the customer looks for.
const CODESHARE = () => offersOf(
    fare('q1', 20000, leg('PT1H35M', {
        ...seg('SYD', 'MEL', `${OUT}T07:00:00`, `${OUT}T08:35:00`, 'QF', '5001'),
        operating_carrier: {code: 'JQ', name: 'Jetstar'},
    })),
    fare('q2', 21000, leg('PT1H35M', seg('SYD', 'MEL', `${OUT}T08:00:00`, `${OUT}T09:35:00`, 'VA', '80'))),
);

// A take-off on each edge of every time-of-day band, each landing on the next
// edge, the last just after midnight. Nothing in the capture leaves before
// six, or within a minute of a band's end.
const EDGES = ['00:00', '05:59', '06:00', '11:59', '12:00', '17:59', '18:00', '23:59'];

const BOUNDARIES = () => offersOf(...EDGES.map((time, index) => fare(`b${index}`, 10000 + index, leg('PT1H',
    seg('SYD', 'MEL', `${OUT}T${time}:00`, index < EDGES.length - 1 ? `${OUT}T${EDGES[index + 1]}:00` : '2027-02-25T00:00:00', 'VA', String(70 + index))))));

// The capture as Flights by Schedule would send it: the same flights, one
// itinerary each at its root, no price.
const scheduleAnswer = () => {
    const answer = SEARCH();

    return {
        search: {...answer.search, expires_at: moment().add(20, 'minutes').toISOString()},
        flights: answer.offers.map(raw => ({id: raw.id, ...raw.itineraries[0]})),
    };
};

// --- Mounting --------------------------------------------------------------

const blank = {template: '<div />'};

const ROUTES = [
    {path: '/travel/flights', name: 'flights', component: blank},
    {path: '/travel/flights/quote/:id', name: 'flightQuote', component: blank},
];

const LAYOUT = {CustomerLayout: {template: '<div><slot /></div>'}};

const depart = moment().add(14, 'days').format('YYYY-MM-DD');

let mounted = [];

const keep = (wrapper) => {
    mounted.push(wrapper);
    return wrapper;
};

beforeAll(() => {
    vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
});

beforeEach(() => {
    installFakeEcho();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    mounted.forEach(wrapper => wrapper.unmount());
    mounted = [];
    vi.clearAllMocks();
    vi.restoreAllMocks();
});

// The capture lapsed minutes after it was taken; it is moved on here, and
// nothing else is touched.
const liveSearch = (patch = {}) => {
    const answer = SEARCH();
    answer.search.expires_at = moment().add(20, 'minutes').toISOString();

    return {...answer, ...patch};
};

async function searchPage({answer = liveSearch, path = `/travel/flights?from=SYD&to=MEL&depart=${depart}`, gets = {}} = {}) {
    axios.post.mockImplementation(async (url) => {
        if (url === `${BASE}/search` || url === `${BASE}/availability`) {
            return {status: 200, data: answer()};
        }

        return {status: 201, data: {id: 'quote-1'}};
    });
    axios.get.mockImplementation(async (url) => {
        if (gets[url] === undefined) {
            throw Object.assign(new Error('HTTP 404'), {response: {status: 404, data: {}}});
        }

        return {status: 200, data: gets[url]};
    });

    const router = createRouter({history: createMemoryHistory(), routes: ROUTES});
    await router.push(path);
    await router.isReady();

    const wrapper = keep(mount(SearchView, {global: {plugins: [router], stubs: {...LAYOUT, VueDatePicker: true}}}));
    await flushPromises();

    return {wrapper, router};
}

// Each card by its price, which the capture makes unique.
const PRICES = {
    'AUD 166.77': 'VA800',
    'AUD 175.26': 'JQ501',
    'AUD 193.74': 'QF439',
    'AUD 228.66': 'JQ509',
    'AUD 258.66': 'VA515+VA734',
    'AUD 261.63': 'JQ416+JQ451',
    'AUD 364.11': 'VA658+VA284',
};

const cards = wrapper => wrapper.findAll('article').map(card => Object.entries(PRICES).find(([price]) => card.text().includes(price))?.[1] ?? card.text());

// A schedule card has no price; its first figure is its take-off.
const takeOffs = wrapper => wrapper.findAll('article').map(card => card.find('p.tabular-nums').text());

const section = (wrapper, key) => wrapper.find(`[data-filter="${key}"]`);

// Each option as the customer reads it: its words and its count.
const optionsIn = (wrapper, key) => section(wrapper, key).findAll('label').map(label => [label.find('span.truncate').text(), label.find('span.shrink-0').text()]);

async function tick(wrapper, key, words) {
    const label = section(wrapper, key).findAll('label').find(option => option.find('span.truncate').text() === words);
    expect(label, `no "${words}" under ${key}`).toBeTruthy();

    const box = label.find('input[type="checkbox"]');
    await box.setValue(!box.element.checked);
    await flushPromises();
}

// A step of a drag: the slider moves and fires an input event, and nothing
// else. setValue() would fire a change event too, which is letting go.
async function dragTo(slider, value) {
    slider.element.value = String(value);
    await slider.trigger('input');
}

// A drag ending at the value, then letting go.
async function slide(wrapper, key, value) {
    const slider = section(wrapper, key).find('input[type="range"]');

    await dragTo(slider, value);
    await slider.trigger('change');
    await flushPromises();
}

async function sortBy(wrapper, value) {
    await wrapper.findComponent(FlightSort).find('select').setValue(value);
    await flushPromises();
}

const heading = wrapper => wrapper.find('h1').text();

const buttonSaying = (wrapper, words) => wrapper.findAll('button').find(button => button.text().includes(words));

// A button's words. Its icon is a Heroicon, an <svg> with no words in the DOM.
const wordsOf = button => button.text().trim();

// The bar's own Search button, not "Search again".
const searchButton = wrapper => wrapper.findComponent(FlightSearchBar).findAll('button').find(button => wordsOf(button) === 'Search');

const swapButton = wrapper => wrapper.find('button[aria-label="Swap where you fly from and to"]');

const sortShown = wrapper => wrapper.findComponent(FlightSort).find('select').element.value;

// The options ticked in a group, by their words.
const ticked = (wrapper, key) => section(wrapper, key).findAll('label')
    .filter(label => label.find('input[type="checkbox"]').element.checked)
    .map(label => label.find('span.truncate').text());

const urlOf = router => router.currentRoute.value.query;

// The search's own params, as the page writes them back beside the filters.
const CRITERIA = {from: 'SYD', to: 'MEL', depart, adults: '1'};

const searchUrl = (params = {}) => `/travel/flights?${new URLSearchParams([['from', 'SYD'], ['to', 'MEL'], ['depart', depart], ...Object.entries(params).flatMap(([key, value]) => [value].flat().map(item => [key, item]))])}`;

// --- The filters, worked out ----------------------------------------------

describe('the options a search offers', () => {
    it('reads the currency and decimal places the answer states', () => {
        const search = FlightSearch.getInstance(SEARCH());

        expect(search.currency).toBe('AUD');
        expect(search.currencyDecimalPlaces).toBe(2);
        expect(FlightSearch.getSchedule(scheduleAnswer()).currency).toBeNull();
    });

    it('counts every option over the captured search', () => {
        expect(getFacets(captured(), MONEY)).toEqual({
            stops: [{value: 0, count: 4}, {value: 1, count: 3}],
            // Most offers first, then by name, each named as the search sent it.
            airlines: [
                {value: 'JQ', label: 'Jetstar', count: 3},
                {value: 'VA', label: 'Virgin Australia', count: 3},
                {value: 'QF', label: 'Qantas Airways', count: 1},
            ],
            // 06:00, 06:00, 11:45, 09:15 and 10:20; 16:50; 18:40. Nothing before six.
            departureTimes: [
                {value: 'morning', start: '06:00', end: '11:59', count: 5},
                {value: 'afternoon', start: '12:00', end: '17:59', count: 1},
                {value: 'evening', start: '18:00', end: '23:59', count: 1},
            ],
            // 07:35, 07:35, 10:50; 13:20, 14:50; 23:50, 20:10.
            arrivalTimes: [
                {value: 'morning', start: '06:00', end: '11:59', count: 3},
                {value: 'afternoon', start: '12:00', end: '17:59', count: 2},
                {value: 'evening', start: '18:00', end: '23:59', count: 2},
            ],
            // 1h 35m to the Jetstar one-stop's 5h 10m.
            duration: {min: 95, max: 310},
            // 50 minutes at OOL (VA), 65 at CBR, 95 at OOL (JQ).
            connection: {min: 50, max: 95},
            connections: [
                {value: 'OOL', label: 'OOL', count: 2},
                {value: 'CBR', label: 'CBR', count: 1},
            ],
            price: {currency: 'AUD', min: 16677, max: 36411},
        });
    });

    it('takes a return trip\'s stops from its busier direction and its times from the outbound', () => {
        const facets = getFacets(RETURNS(), MONEY);

        expect(facets.stops).toEqual([{value: 0, count: 1}, {value: 1, count: 1}]);
        // r1 leaves at 07:00 and comes back at 19:00; r2 leaves at 18:00 and
        // comes back at 07:00. Only the outbound times are counted.
        expect(facets.departureTimes.map(band => [band.value, band.count])).toEqual([['morning', 1], ['evening', 1]]);
        expect(facets.arrivalTimes.map(band => [band.value, band.count])).toEqual([['morning', 1], ['evening', 1]]);
        expect(facets.duration).toEqual({min: 95, max: 270});
        expect(facets.connection).toEqual({min: 50, max: 50});
        expect(facets.airlines.map(option => [option.value, option.count])).toEqual([['JQ', 1], ['QF', 1], ['VA', 1]]);
        // r1 changes planes at OOL only on the way home.
        expect(facets.connections).toEqual([{value: 'OOL', label: 'OOL', count: 1}]);
    });

    it('lists the airline that sells a flight, not the one that flies it', () => {
        expect(getFacets(CODESHARE(), MONEY).airlines).toEqual([
            {value: 'QF', label: 'Qantas Airways', count: 1},
            {value: 'VA', label: 'Virgin Australia', count: 1},
        ]);
    });

    it('files two stops and more together, and waits longest where any wait is longest', () => {
        const facets = getFacets(MANY_STOPS(), MONEY);

        expect(facets.stops).toEqual([{value: 0, count: 1}, {value: 2, count: 2}]);
        // t1 waits 40 and 120 minutes, t2 30, 45 and 60.
        expect(facets.connection).toEqual({min: 60, max: 120});
        expect(facets.connections.map(option => option.value)).toEqual(['ADL', 'BNE', 'CBR', 'CNS', 'DRW']);
    });

    // n5 is known to take at least 4h 30m, but not how long: the range is made
    // of journeys timed in full, or its top would be a guess.
    it('leaves a journey with no duration out of the journey time range', () => {
        expect(getFacets(NO_DURATIONS(), MONEY).duration).toEqual({min: 95, max: 180});
    });

    it('leaves a connection it cannot read out of the connection range, and counts one past midnight', () => {
        expect(getFacets(CONNECTIONS(), MONEY).connection).toEqual({min: 30, max: 90});
    });

    // p1's 40 minutes and p2's six hours are the least they wait, not how
    // long, so neither is a figure on the slider.
    it('leaves an offer with any wait it cannot read out of the connection range', () => {
        expect(getFacets(PART_READ(), MONEY).connection).toEqual({min: 0, max: 0});
        expect(getFacets([...CONNECTIONS(), ...PART_READ()], MONEY).connection).toEqual({min: 30, max: 90});
    });

    it('has no price range for a schedule, which has no prices', () => {
        const schedule = FlightSearch.getSchedule(scheduleAnswer());

        expect(schedule.offers.every(offer => !offer.isPriced)).toBe(true);
        expect(getFacets(schedule.offers, {currency: '', decimalPlaces: null}).price).toEqual({currency: '', min: 0, max: 0});
        // Its decimal places are not what keeps it out: it has nothing to range over.
        expect(getFacets(schedule.offers, MONEY).price).toEqual({currency: 'AUD', min: 0, max: 0});
    });

    // The slider's label is the one amount the app formats itself, and 23000
    // is 230.00 in AUD but 23000 in JPY. Without the answer's own places it is
    // not offered rather than guessed.
    it('has no price range when the answer does not state its decimal places', () => {
        const answer = SEARCH();
        delete answer.currency_decimal_places;
        const search = FlightSearch.getInstance(answer);

        expect(search.currencyDecimalPlaces).toBeNull();
        expect(getFacets(search.offers, {currency: 'AUD', decimalPlaces: search.currencyDecimalPlaces}).price).toEqual({currency: 'AUD', min: 0, max: 0});
    });
});

describe('each filter on its own', () => {
    it('starts with nothing chosen and every offer shown', () => {
        expect(hasFilters(getFilters())).toBe(false);
        expect(filtered({})).toEqual(API_ORDER);
    });

    it('keeps the stop groups chosen, any of them', () => {
        expect(filtered({stops: [0]})).toEqual(NON_STOP);
        expect(filtered({stops: [1]})).toEqual(['VA515+VA734', 'JQ416+JQ451', 'VA658+VA284']);
        expect(filtered({stops: [0, 1]})).toEqual(API_ORDER);
        expect(filtered({stops: [2]})).toEqual([]);
    });

    it('treats a return as its busier direction, and three stops as 2+', () => {
        expect(filtered({stops: [0]}, RETURNS())).toEqual(['VA4 / VA5']);
        expect(filtered({stops: [1]}, RETURNS())).toEqual(['QF1 / JQ2+JQ3']);
        expect(filtered({stops: [2]}, MANY_STOPS())).toEqual(['VA6+VA7+VA8', 'QF9+QF10+QF11+QF12']);
    });

    it('keeps an offer when any of its flights is sold by an airline chosen', () => {
        expect(filtered({airlines: ['QF']})).toEqual(['QF439']);
        expect(filtered({airlines: ['VA']})).toEqual(['VA800', 'VA515+VA734', 'VA658+VA284']);
        expect(filtered({airlines: ['VA', 'QF']})).toEqual(['VA800', 'QF439', 'VA515+VA734', 'VA658+VA284']);
        // r1 flies Qantas out and Jetstar back.
        expect(filtered({airlines: ['JQ']}, RETURNS())).toEqual(['QF1 / JQ2+JQ3']);
        expect(filtered({airlines: ['QF']}, RETURNS())).toEqual(['QF1 / JQ2+JQ3']);
    });

    // QF5001 is flown by Jetstar, and sold by Qantas.
    it('keeps a flight under the airline that sells it, not the one that flies it', () => {
        expect(filtered({airlines: ['QF']}, CODESHARE())).toEqual(['QF5001']);
        expect(filtered({airlines: ['JQ']}, CODESHARE())).toEqual([]);
    });

    it('keeps the outbound take-off times chosen', () => {
        expect(filtered({departureTimes: ['afternoon']})).toEqual(['VA658+VA284']);
        expect(filtered({departureTimes: ['morning', 'evening']})).toEqual(['VA800', 'JQ501', 'QF439', 'JQ509', 'VA515+VA734', 'JQ416+JQ451']);
        expect(filtered({departureTimes: ['early']})).toEqual([]);
        // r1's return leaves in the evening; only r2 leaves in the evening.
        expect(filtered({departureTimes: ['evening']}, RETURNS())).toEqual(['VA4 / VA5']);
    });

    // Early morning 00:00-05:59, morning 06:00-11:59, afternoon 12:00-17:59,
    // evening 18:00-23:59, by the airport's clock, each edge on its own side.
    it('files a time on each edge of a band in the band the panel says', () => {
        expect(getFacets(BOUNDARIES(), MONEY).departureTimes).toEqual([
            {value: 'early', start: '00:00', end: '05:59', count: 2},
            {value: 'morning', start: '06:00', end: '11:59', count: 2},
            {value: 'afternoon', start: '12:00', end: '17:59', count: 2},
            {value: 'evening', start: '18:00', end: '23:59', count: 2},
        ]);
        expect(getFacets(BOUNDARIES(), MONEY).arrivalTimes.map(band => [band.value, band.count])).toEqual([['early', 2], ['morning', 2], ['afternoon', 2], ['evening', 2]]);

        expect(filtered({departureTimes: ['early']}, BOUNDARIES())).toEqual(['VA70', 'VA71']);
        expect(filtered({departureTimes: ['morning']}, BOUNDARIES())).toEqual(['VA72', 'VA73']);
        expect(filtered({departureTimes: ['afternoon']}, BOUNDARIES())).toEqual(['VA74', 'VA75']);
        expect(filtered({departureTimes: ['evening']}, BOUNDARIES())).toEqual(['VA76', 'VA77']);

        // Landing at 05:59 and at 00:00 the next day; 06:00 and 11:59; 12:00
        // and 17:59; 18:00 and 23:59.
        expect(filtered({arrivalTimes: ['early']}, BOUNDARIES())).toEqual(['VA70', 'VA77']);
        expect(filtered({arrivalTimes: ['morning']}, BOUNDARIES())).toEqual(['VA71', 'VA72']);
        expect(filtered({arrivalTimes: ['afternoon']}, BOUNDARIES())).toEqual(['VA73', 'VA74']);
        expect(filtered({arrivalTimes: ['evening']}, BOUNDARIES())).toEqual(['VA75', 'VA76']);
    });

    it('keeps the outbound landing times chosen', () => {
        expect(filtered({arrivalTimes: ['evening']})).toEqual(['JQ416+JQ451', 'VA658+VA284']);
        expect(filtered({arrivalTimes: ['afternoon']})).toEqual(['QF439', 'VA515+VA734']);
        // r1 lands home at 23:30, but its outbound lands at 08:35.
        expect(filtered({arrivalTimes: ['morning']}, RETURNS())).toEqual(['QF1 / JQ2+JQ3']);
    });

    it('drops a journey longer than the ceiling, its longest direction counting', () => {
        expect(filtered({maxDuration: 200})).toEqual([...NON_STOP, 'VA658+VA284']);
        expect(filtered({maxDuration: 95})).toEqual(NON_STOP);
        expect(filtered({maxDuration: 200}, RETURNS())).toEqual(['VA4 / VA5']);
    });

    // n1 cannot be timed at all, so no ceiling drops it. n3 and n5 are timed
    // one way only, and take at least that long: a ceiling under it drops
    // them, and one at or over it keeps them, since the other way may be as
    // quick.
    it('never drops a journey whose duration it cannot read, but drops one a direction it can read puts over', () => {
        expect(filtered({maxDuration: 95}, NO_DURATIONS())).toEqual(['VA20', 'QF21']);
        expect(filtered({maxDuration: 120}, NO_DURATIONS())).toEqual(['VA20', 'QF21', 'JQ22 / JQ23']);
        expect(filtered({maxDuration: 270}, NO_DURATIONS())).toEqual(['VA20', 'QF21', 'JQ22 / JQ23', 'VA24', 'QF25 / QF26+QF27']);
    });

    it('drops an offer whose longest connection is over the ceiling, and keeps every non-stop', () => {
        expect(filtered({maxConnection: 60})).toEqual([...NON_STOP, 'VA515+VA734']);
        expect(filtered({maxConnection: 50})).toEqual([...NON_STOP, 'VA515+VA734']);
        expect(filtered({maxConnection: 90}, MANY_STOPS())).toEqual(['QF9+QF10+QF11+QF12', 'JQ13']);
    });

    it('never drops a connection it cannot read', () => {
        expect(filtered({maxConnection: 30}, CONNECTIONS())).toEqual(['VA40+VA41', 'QF42+QF43']);
    });

    // A wait that can be read over the ceiling drops the offer, whichever side
    // of it the unreadable one is; one within it keeps the offer, since the
    // unreadable wait may be as short.
    it('drops an offer on a wait it can read, beside one it cannot', () => {
        expect(filtered({maxConnection: 30}, PART_READ())).toEqual([]);
        expect(filtered({maxConnection: 60}, PART_READ())).toEqual(['VA60+VA61+VA62']);
        expect(filtered({maxConnection: 360}, PART_READ())).toEqual(['VA60+VA61+VA62', 'JQ63+JQ64 / JQ65+JQ66']);
    });

    it('keeps offers that connect at an airport chosen, and no non-stop', () => {
        expect(filtered({connections: ['CBR']})).toEqual(['VA658+VA284']);
        expect(filtered({connections: ['OOL']})).toEqual(['VA515+VA734', 'JQ416+JQ451']);
        expect(filtered({connections: ['OOL', 'CBR']})).toEqual(['VA515+VA734', 'JQ416+JQ451', 'VA658+VA284']);
        expect(filtered({connections: ['DRW']}, MANY_STOPS())).toEqual(['QF9+QF10+QF11+QF12']);
        // r1 changes at OOL on the way home, and is non-stop on the way out.
        expect(filtered({connections: ['OOL']}, RETURNS())).toEqual(['QF1 / JQ2+JQ3']);
    });

    it('drops a fare over the price ceiling, comparing minor units', () => {
        expect(filtered({maxPrice: 22866})).toEqual(NON_STOP);
        expect(filtered({maxPrice: 22865})).toEqual(['VA800', 'JQ501', 'QF439']);
    });

    it('has no price to judge a scheduled flight by, so a ceiling never drops one', () => {
        const schedule = FlightSearch.getSchedule(scheduleAnswer()).offers;

        expect(filtered({maxPrice: 1}, schedule)).toEqual(API_ORDER);
    });
});

describe('filters together', () => {
    it('must all agree, each group allowing any of its own choices', () => {
        expect(filtered({stops: [1], airlines: ['VA']})).toEqual(['VA515+VA734', 'VA658+VA284']);
        expect(filtered({stops: [1], airlines: ['VA'], maxConnection: 60})).toEqual(['VA515+VA734']);
        expect(filtered({airlines: ['JQ'], departureTimes: ['morning']})).toEqual(['JQ501', 'JQ509']);
        expect(filtered({airlines: ['JQ', 'QF'], arrivalTimes: ['afternoon', 'evening'], maxPrice: 30000})).toEqual(['QF439', 'JQ416+JQ451']);
        expect(filtered({airlines: ['QF'], stops: [1]})).toEqual([]);
    });

    it('says when any is set', () => {
        for (const patch of [{stops: [0]}, {airlines: ['VA']}, {departureTimes: ['morning']}, {arrivalTimes: ['evening']},
            {maxDuration: 100}, {maxConnection: 60}, {connections: ['OOL']}, {maxPrice: 20000}]) {
            expect(hasFilters({...getFilters(), ...patch}), JSON.stringify(patch)).toBe(true);
        }
    });
});

describe('sorting', () => {
    it('offers cheapest first for fares, and no cheapest for a schedule', () => {
        expect(getSortOptions(false)).toEqual([SORT.CHEAPEST, SORT.FASTEST, SORT.EARLIEST, SORT.LATEST]);
        expect(getDefaultSort(false)).toBe(SORT.CHEAPEST);
        expect(getSortOptions(true)).toEqual([SORT.EARLIEST, SORT.FASTEST, SORT.LATEST]);
        expect(getDefaultSort(true)).toBe(SORT.EARLIEST);
    });

    it('keeps the api\'s order for cheapest', () => {
        expect(names(getSortedResults(captured(), SORT.CHEAPEST))).toEqual(API_ORDER);
    });

    // The four non-stops all take 1h 35m, and keep the api's order.
    it('puts the shortest journey first, ties in the api\'s order', () => {
        expect(names(getSortedResults(captured(), SORT.FASTEST))).toEqual([...NON_STOP, 'VA658+VA284', 'VA515+VA734', 'JQ416+JQ451']);
    });

    it('goes by the longest direction of a return', () => {
        expect(names(getSortedResults(RETURNS(), SORT.FASTEST))).toEqual(['VA4 / VA5', 'QF1 / JQ2+JQ3']);
    });

    it('puts a journey it cannot time after every one it can, in the api\'s order', () => {
        expect(names(getSortedResults(NO_DURATIONS(), SORT.FASTEST))).toEqual(['QF21', 'VA24', 'VA20', 'JQ22 / JQ23', 'QF25 / QF26+QF27']);
    });

    // VA800 and JQ501 both leave at 06:00, and VA800 comes first from the api
    // whichever way the list is sorted. A latest-first made by reversing the
    // earliest-first list would put JQ501 first.
    it('sorts by outbound take-off either way, ties in the api\'s order', () => {
        expect(names(getSortedResults(captured(), SORT.EARLIEST))).toEqual(['VA800', 'JQ501', 'JQ509', 'VA515+VA734', 'QF439', 'VA658+VA284', 'JQ416+JQ451']);
        expect(names(getSortedResults(captured(), SORT.LATEST))).toEqual(['JQ416+JQ451', 'VA658+VA284', 'QF439', 'VA515+VA734', 'JQ509', 'VA800', 'JQ501']);
        // r2's return leaves at 07:00, but it is r1 that leaves first.
        expect(names(getSortedResults(RETURNS(), SORT.EARLIEST))).toEqual(['QF1 / JQ2+JQ3', 'VA4 / VA5']);
    });

    it('never reorders the list it was given', () => {
        const offers = captured();
        getSortedResults(offers, SORT.LATEST);

        expect(names(offers)).toEqual(API_ORDER);
    });
});

// The airports' own clocks, never the browser's (localTime in flight_utils).
// New York's clocks jump from 02:00 to 03:00 on 14 Mar 2027, so a time read in
// that zone loses the hour between, and a 90-minute wait at an Australian
// airport would read as 30.
describe('a flight time, wherever the browser is', () => {
    it('is read off the airport\'s clock, even across the browser\'s daylight-saving change', () => {
        const zone = process.env.TZ;
        process.env.TZ = 'America/New_York';

        try {
            // The trap is real in this zone, or the test proves nothing.
            expect(moment('2027-03-14T03:00:00').diff(moment('2027-03-14T01:30:00'), 'minutes')).toBe(30);

            const [overnight] = offersOf(fare('dst', 30000, leg('PT5H',
                seg('PER', 'ADL', '2027-03-13T21:00:00', '2027-03-14T01:30:00', 'QF', '50'),
                seg('ADL', 'MEL', '2027-03-14T03:00:00', '2027-03-14T04:50:00', 'QF', '51'))));

            expect(getFacets([overnight], MONEY).connection).toEqual({min: 90, max: 90});
            expect(names(getFilteredResults([overnight], {...getFilters(), maxConnection: 60}))).toEqual([]);
        } finally {
            if (zone === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = zone;
            }
        }
    });
});

// --- The panel -------------------------------------------------------------

describe('the filter panel', () => {
    const panel = (offers, props = {}) => keep(mount(FlightFilters, {props: {
        facets: getFacets(offers, MONEY),
        filters: getFilters(),
        money: MONEY,
        matchCount: offers.length,
        totalCount: offers.length,
        origin: 'SYD',
        destination: 'MEL',
        ...props,
    }}));

    it('offers a group only where a choice in it could leave a fare out', () => {
        const nonStops = captured().filter(offer => offer.itineraries[0].stops === 0);
        const wrapper = panel(nonStops);
        const offered = wrapper.findAll('[data-filter]').map(found => found.attributes('data-filter'));

        // Every one non-stop, 1h 35m and leaving in the morning, with nowhere
        // to connect. They land in the morning and the afternoon.
        expect(offered).toEqual(['maxPrice', 'airlines', 'arrivalTimes']);
    });

    it('offers every group for the captured search, in order', () => {
        const offered = panel(captured()).findAll('[data-filter]').map(found => found.attributes('data-filter'));

        expect(offered).toEqual(['stops', 'maxPrice', 'airlines', 'departureTimes', 'arrivalTimes', 'maxDuration', 'maxConnection', 'connections']);
    });

    it('names the times by the outbound journey\'s own airports', () => {
        const wrapper = panel(captured());

        expect(section(wrapper, 'departureTimes').find('h3').text()).toBe('Leaving SYD');
        expect(section(wrapper, 'arrivalTimes').find('h3').text()).toBe('Arriving MEL');
        expect(optionsIn(wrapper, 'departureTimes')).toEqual([['Morning', '5'], ['Afternoon', '1'], ['Evening', '1']]);
        expect(section(wrapper, 'departureTimes').findAll('label').map(label => label.findAll('span.block')[1].text()))
            .toEqual(['06:00 to 11:59', '12:00 to 17:59', '18:00 to 23:59']);
    });

    it('names all four bands and their hours, early morning first', () => {
        const wrapper = panel(BOUNDARIES());

        for (const key of ['departureTimes', 'arrivalTimes']) {
            expect(optionsIn(wrapper, key)).toEqual([['Early morning', '2'], ['Morning', '2'], ['Afternoon', '2'], ['Evening', '2']]);
            expect(section(wrapper, key).findAll('label').map(label => label.findAll('span.block')[1].text()))
                .toEqual(['00:00 to 05:59', '06:00 to 11:59', '12:00 to 17:59', '18:00 to 23:59']);
        }
    });

    it('names the stop groups and the ceilings in words', () => {
        const wrapper = panel([...captured(), ...MANY_STOPS()]);

        expect(optionsIn(wrapper, 'stops')).toEqual([['Non-stop', '5'], ['1 stop', '3'], ['2+ stops', '2']]);
        expect(section(wrapper, 'maxDuration').text()).toContain('up to 12h 0m');
        expect(section(wrapper, 'maxConnection').find('input').attributes('aria-label')).toBe('Longest connection time');
    });

    // A screen reader is told the words the slider's label shows, not its
    // value: bare minutes, or minor units a hundred times the amount.
    it('tells a screen reader each ceiling in the label\'s own words', () => {
        const wrapper = panel([...captured(), ...MANY_STOPS()], {filters: {...getFilters(), maxPrice: 22866}});
        const said = key => section(wrapper, key).find('input[type="range"]').attributes('aria-valuetext');

        expect(said('maxPrice')).toBe('up to AUD 228.66');
        expect(said('maxDuration')).toBe('up to 12h 0m');
        expect(said('maxConnection')).toBe('up to 2h 0m');
    });

    // The hotel price filter's label, copied exactly: the answer's currency,
    // and the amount through formatMoney with the answer's decimal places.
    it('labels the price ceiling the way the hotel price filter does', () => {
        const wrapper = panel(captured(), {filters: {...getFilters(), maxPrice: 22866}});
        const price = section(wrapper, 'maxPrice');

        expect(price.find('h3').text()).toBe('Price');
        expect(price.find('p').text()).toBe('up to AUD 228.66');
        expect(price.findAll('span').map(end => end.text())).toEqual(['166.77', '364.11']);
        expect(price.find('input').attributes()).toMatchObject({min: '16677', max: '36411', 'aria-label': 'Highest price'});
    });

    it('lifts a ceiling dragged to the top of its range', async () => {
        const wrapper = panel(captured(), {filters: {...getFilters(), maxPrice: 22866}});

        await slide(wrapper, 'maxPrice', 36411);
        expect(wrapper.emitted('update:filters').at(-1)[0].maxPrice).toBeNull();

        await slide(wrapper, 'maxPrice', 20000);
        expect(wrapper.emitted('update:filters').at(-1)[0].maxPrice).toBe(20000);
    });

    // Every ceiling handed on is a navigation, and a browser lets a page make
    // only so many: Safari throws after 100 in ten seconds, and vue-router
    // then reloads the page, which searches again. A drag fires an input event
    // at every step, so the panel waits for the slider to be let go.
    it('follows a drag in its label, and hands the ceiling on only when the slider is let go', async () => {
        const wrapper = panel(captured());
        const slider = () => section(wrapper, 'maxPrice').find('input');

        for (const value of ['30000', '25000', '22866']) {
            await dragTo(slider(), value);
        }

        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 228.66');
        expect(slider().attributes('aria-valuetext')).toBe('up to AUD 228.66');
        expect(slider().element.value).toBe('22866');
        expect(wrapper.emitted('update:filters')).toBeUndefined();

        await slider().trigger('change');

        expect(wrapper.emitted('update:filters')).toHaveLength(1);
        expect(wrapper.emitted('update:filters')[0][0].maxPrice).toBe(22866);
    });

    it('shows the filters it is handed once a drag is over, a cleared one too', async () => {
        const wrapper = panel(captured());

        await slide(wrapper, 'maxPrice', 22866);
        await wrapper.setProps({filters: wrapper.emitted('update:filters').at(-1)[0]});
        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 228.66');

        // Clear all, from the panel or from the page.
        await wrapper.setProps({filters: getFilters()});

        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 364.11');
        expect(section(wrapper, 'maxPrice').find('input').element.value).toBe('36411');
    });

    it('cuts a long list short, never hiding an option that is ticked', async () => {
        const many = offersOf(...['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG', 'HH'].map((code, index) => (
            fare(`a${index}`, 10000 + index, leg('PT1H35M', seg('SYD', 'MEL', `${OUT}T07:00:00`, `${OUT}T08:35:00`, code, String(index))))
        )));
        const wrapper = panel(many, {filters: {...getFilters(), airlines: ['HH']}});
        const airlines = () => section(wrapper, 'airlines').findAll('label').map(label => label.find('span.truncate').text());

        expect(airlines()).toEqual(['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'HH']);

        await buttonSaying(wrapper, 'Show all 8').trigger('click');
        expect(airlines()).toEqual(['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG', 'HH']);

        await buttonSaying(wrapper, 'Show fewer').trigger('click');
        expect(airlines()).toHaveLength(7);
    });

    // From lg, as the hotel results' filters (HotelFilters.vue), so the two
    // travel products give way to a column at the same width.
    it('sits behind a Filters button until there is room beside the results', async () => {
        const wrapper = panel(captured(), {matchCount: 2});
        const button = wrapper.find('aside > button');
        const body = () => wrapper.find('aside > div');

        expect(button.classes()).toContain('lg:hidden');
        expect(button.text()).toContain('Filters');
        expect(button.text()).toContain('2 of 7');
        expect(button.attributes('aria-expanded')).toBe('false');
        expect(body().classes()).toContain('hidden');
        expect(body().classes()).toContain('lg:block');

        await button.trigger('click');

        expect(button.attributes('aria-expanded')).toBe('true');
        expect(body().classes()).not.toContain('hidden');
        expect(wrapper.find('aside').classes()).toEqual(expect.arrayContaining(['lg:sticky', 'lg:top-6']));
    });
});

// --- The search page ---------------------------------------------------------

describe('filtering the captured search on the page', () => {
    it('shows the filters and the sort beside the results', async () => {
        const {wrapper} = await searchPage();

        expect(wrapper.findComponent(FlightFilters).exists()).toBe(true);
        expect(wrapper.findComponent(FlightSort).exists()).toBe(true);
        expect(heading(wrapper)).toBe('7 fares found');
        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(wrapper.find('.lg\\:grid-cols-4').exists()).toBe(true);
    });

    it('narrows the results and says how many of how many are shown', async () => {
        const {wrapper} = await searchPage();

        await tick(wrapper, 'airlines', 'Qantas Airways');

        expect(cards(wrapper)).toEqual(['QF439']);
        expect(heading(wrapper)).toBe('Showing 1 of 7 fares');
        expect(wrapper.findComponent(FlightFilters).text()).toContain('1 of 7 fares');

        await tick(wrapper, 'airlines', 'Virgin Australia');

        expect(cards(wrapper)).toEqual(['VA800', 'QF439', 'VA515+VA734', 'VA658+VA284']);
        expect(heading(wrapper)).toBe('Showing 4 of 7 fares');
    });

    // Built from the filtered list, the 1-stop option would vanish the moment
    // Qantas was ticked, and the airline counts would shrink to one.
    it('keeps every option and its count from the whole search while filtering', async () => {
        const {wrapper} = await searchPage();
        const before = ['stops', 'airlines', 'departureTimes', 'arrivalTimes', 'connections'].map(key => optionsIn(wrapper, key));

        await tick(wrapper, 'airlines', 'Qantas Airways');
        await slide(wrapper, 'maxPrice', 19374);

        expect(cards(wrapper)).toEqual(['QF439']);
        expect(['stops', 'airlines', 'departureTimes', 'arrivalTimes', 'connections'].map(key => optionsIn(wrapper, key))).toEqual(before);
        expect(optionsIn(wrapper, 'stops')).toEqual([['Non-stop', '4'], ['1 stop', '3']]);
        expect(optionsIn(wrapper, 'airlines')).toEqual([['Jetstar', '3'], ['Virgin Australia', '3'], ['Qantas Airways', '1']]);
        expect(section(wrapper, 'maxPrice').find('input').attributes('max')).toBe('36411');
    });

    it('moves the price ceiling and says it', async () => {
        const {wrapper} = await searchPage();

        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 364.11');

        await slide(wrapper, 'maxPrice', 22866);

        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 228.66');
        expect(cards(wrapper)).toEqual(NON_STOP);
    });

    it('filters by journey time, connection time and connecting airport', async () => {
        const {wrapper} = await searchPage();

        await slide(wrapper, 'maxDuration', 200);
        expect(cards(wrapper)).toEqual([...NON_STOP, 'VA658+VA284']);
        expect(section(wrapper, 'maxDuration').find('p').text()).toBe('up to 3h 20m');
        expect(section(wrapper, 'maxDuration').find('input').attributes('aria-valuetext')).toBe('up to 3h 20m');

        await slide(wrapper, 'maxDuration', 310);
        await slide(wrapper, 'maxConnection', 60);
        expect(cards(wrapper)).toEqual([...NON_STOP, 'VA515+VA734']);
        expect(section(wrapper, 'maxConnection').find('p').text()).toBe('up to 1h 0m');

        await slide(wrapper, 'maxConnection', 95);
        await tick(wrapper, 'connections', 'CBR');
        expect(cards(wrapper)).toEqual(['VA658+VA284']);
    });

    it('filters by stops and the outbound times', async () => {
        const {wrapper} = await searchPage();

        await tick(wrapper, 'stops', '1 stop');
        expect(cards(wrapper)).toEqual(['VA515+VA734', 'JQ416+JQ451', 'VA658+VA284']);

        await tick(wrapper, 'departureTimes', 'Morning');
        expect(cards(wrapper)).toEqual(['VA515+VA734']);

        await tick(wrapper, 'departureTimes', 'Morning');
        await tick(wrapper, 'arrivalTimes', 'Evening');
        expect(cards(wrapper)).toEqual(['JQ416+JQ451', 'VA658+VA284']);
    });

    it('says when nothing is left, and clears the filters from there', async () => {
        const {wrapper} = await searchPage();

        await tick(wrapper, 'airlines', 'Qantas Airways');
        await tick(wrapper, 'stops', '1 stop');

        expect(wrapper.findAll('article')).toHaveLength(0);
        expect(wrapper.text()).toContain('No fares match your filters');
        expect(wrapper.text()).toContain('Try clearing a filter or raising a limit.');
        expect(heading(wrapper)).toBe('Showing 0 of 7 fares');
        // Not the empty search: plenty flies that day.
        expect(wrapper.text()).not.toContain('No flights that day');

        await buttonSaying(wrapper, 'Clear filters').trigger('click');
        await flushPromises();

        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(heading(wrapper)).toBe('7 fares found');
        expect(section(wrapper, 'airlines').findAll('input:checked')).toHaveLength(0);
    });

    it('clears everything from the panel', async () => {
        const {wrapper} = await searchPage();

        expect(buttonSaying(wrapper.findComponent(FlightFilters), 'Clear all')).toBeUndefined();

        await tick(wrapper, 'stops', 'Non-stop');
        await slide(wrapper, 'maxPrice', 19374);
        expect(cards(wrapper)).toEqual(['VA800', 'JQ501', 'QF439']);

        await buttonSaying(wrapper.findComponent(FlightFilters), 'Clear all').trigger('click');
        await flushPromises();

        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 364.11');
    });

    it('sorts the results, and the hint stops promising cheapest first', async () => {
        const {wrapper} = await searchPage();

        expect(wrapper.findComponent(FlightSort).findAll('option').map(option => option.text()))
            .toEqual(['Cheapest', 'Fastest', 'Earliest departure', 'Latest departure']);
        expect(wrapper.text()).toContain('Cheapest first.');

        await sortBy(wrapper, SORT.FASTEST);
        expect(cards(wrapper)).toEqual([...NON_STOP, 'VA658+VA284', 'VA515+VA734', 'JQ416+JQ451']);
        expect(wrapper.text()).not.toContain('Cheapest first.');
        expect(wrapper.text()).toContain('The airline confirms the price when you choose.');

        await sortBy(wrapper, SORT.LATEST);
        expect(cards(wrapper)).toEqual(['JQ416+JQ451', 'VA658+VA284', 'QF439', 'VA515+VA734', 'JQ509', 'VA800', 'JQ501']);

        await sortBy(wrapper, SORT.CHEAPEST);
        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(wrapper.text()).toContain('Cheapest first.');
    });

    it('sorts what the filters leave', async () => {
        const {wrapper} = await searchPage();

        await tick(wrapper, 'stops', '1 stop');
        await sortBy(wrapper, SORT.EARLIEST);

        expect(cards(wrapper)).toEqual(['VA515+VA734', 'VA658+VA284', 'JQ416+JQ451']);
    });

    // These two replace the SD-2450 tests that pinned "every search, even the
    // same one, starts them again", deliberately: on 24 Dec 2026 the filters
    // and the sort moved onto the url, as the hotel results' are, and only a
    // different search drops them.
    it('starts the filters and the sort again on a different search', async () => {
        const {wrapper, router} = await searchPage();

        await tick(wrapper, 'airlines', 'Qantas Airways');
        await sortBy(wrapper, SORT.LATEST);
        expect(cards(wrapper)).toEqual(['QF439']);
        expect(urlOf(router)).toEqual({...CRITERIA, airlines: ['QF'], sort: SORT.LATEST});

        await swapButton(wrapper).trigger('click');
        await searchButton(wrapper).trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/search`, expect.objectContaining({origin: 'MEL', destination: 'SYD'}));
        expect(urlOf(router)).toEqual({...CRITERIA, from: 'MEL', to: 'SYD'});
        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(heading(wrapper)).toBe('7 fares found');
        expect(ticked(wrapper, 'airlines')).toEqual([]);
        expect(sortShown(wrapper)).toBe(SORT.CHEAPEST);
    });

    it('keeps them when the same search is asked again from the bar', async () => {
        const {wrapper, router} = await searchPage();

        // Non-stops leaving at 11:45, 09:15 and two at 06:00.
        const latestNonStops = ['QF439', 'JQ509', 'VA800', 'JQ501'];

        await tick(wrapper, 'stops', 'Non-stop');
        await sortBy(wrapper, SORT.LATEST);
        expect(cards(wrapper)).toEqual(latestNonStops);
        const url = urlOf(router);

        await searchButton(wrapper).trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(urlOf(router)).toEqual(url);
        expect(cards(wrapper)).toEqual(latestNonStops);
        expect(ticked(wrapper, 'stops')).toEqual(['Non-stop']);
        expect(sortShown(wrapper)).toBe(SORT.LATEST);
    });

    it('keeps them when the fares have lapsed and the search is asked again', async () => {
        const {wrapper, router} = await searchPage({answer: () => liveSearch({search: {...SEARCH().search, expires_at: moment().subtract(1, 'minute').toISOString()}})});

        await tick(wrapper, 'stops', 'Non-stop');
        await sortBy(wrapper, SORT.FASTEST);
        expect(cards(wrapper)).toEqual(NON_STOP);
        const url = urlOf(router);

        await buttonSaying(wrapper, 'Search again').trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(urlOf(router)).toEqual(url);
        expect(cards(wrapper)).toEqual(NON_STOP);
        expect(heading(wrapper)).toBe('Showing 4 of 7 fares');
        expect(sortShown(wrapper)).toBe(SORT.FASTEST);
    });

    // The filters narrow the list and nothing else: the fare options are the
    // airline's for the offer chosen, whatever the price ceiling says.
    it('leaves the fare options alone, and keeps the filters for the way back', async () => {
        const vaOneStop = '01a2a43b-e171-72d1-8470-263e3043a232';
        const {wrapper} = await searchPage({gets: {[`${BASE}/offer/${vaOneStop}/branded-fares`]: fixture('flights-branded-fares-va-one-stop')}});

        await tick(wrapper, 'airlines', 'Virgin Australia');
        await tick(wrapper, 'stops', '1 stop');
        await slide(wrapper, 'maxPrice', 30000);
        expect(cards(wrapper)).toEqual(['VA515+VA734']);

        await wrapper.findAll('article')[0].findAll('button').find(button => button.text() === 'Choose').trigger('click');
        await flushPromises();

        const options = wrapper.findComponent(FareOptions);
        expect(options.exists()).toBe(true);
        // All five, the dearer ones above the ceiling too.
        expect(options.findAll('ul.grid > li')).toHaveLength(5);
        expect(options.text()).toContain('AUD 393.70');
        // Nothing here narrows or orders the fare options.
        expect(wrapper.findComponent(FlightFilters).exists()).toBe(false);
        expect(wrapper.findComponent(FlightSort).exists()).toBe(false);

        await buttonSaying(options, 'Back to results').trigger('click');
        await flushPromises();

        expect(cards(wrapper)).toEqual(['VA515+VA734']);
        expect(section(wrapper, 'airlines').findAll('input:checked')).toHaveLength(1);
    });

    it('offers neither filters nor a sort for a single fare', async () => {
        const one = () => liveSearch({offers: [SEARCH().offers[0]]});
        const {wrapper} = await searchPage({answer: one});

        expect(wrapper.findAll('article')).toHaveLength(1);
        expect(wrapper.findComponent(FlightFilters).exists()).toBe(false);
        expect(wrapper.findComponent(FlightSort).exists()).toBe(false);
    });
});

describe('filtering a schedule on the page', () => {
    const schedulePage = () => searchPage({
        answer: scheduleAnswer,
        path: `/travel/flights?mode=schedule&from=SYD&to=MEL&depart=${depart}`,
    });

    it('offers no price ceiling and no cheapest, and lists the earliest first', async () => {
        const {wrapper} = await schedulePage();

        expect(axios.post).toHaveBeenCalledWith(`${BASE}/availability`, expect.any(Object));
        expect(heading(wrapper)).toBe('7 flights found');
        expect(section(wrapper, 'maxPrice').exists()).toBe(false);
        expect(section(wrapper, 'stops').exists()).toBe(true);
        expect(wrapper.findComponent(FlightSort).findAll('option').map(option => option.text()))
            .toEqual(['Earliest departure', 'Fastest', 'Latest departure']);
        expect(wrapper.findComponent(FlightSort).find('select').element.value).toBe(SORT.EARLIEST);
        expect(takeOffs(wrapper)).toEqual(['06:00', '06:00', '09:15', '10:20', '11:45', '16:50', '18:40']);
        expect(wrapper.text()).toContain('By departure time.');
    });

    it('narrows and counts flights, not fares', async () => {
        const {wrapper} = await schedulePage();

        await tick(wrapper, 'connections', 'OOL');

        expect(takeOffs(wrapper)).toEqual(['10:20', '18:40']);
        expect(heading(wrapper)).toBe('Showing 2 of 7 flights');
        expect(wrapper.findComponent(FlightFilters).text()).toContain('2 of 7 flights');

        await tick(wrapper, 'connections', 'OOL');
        await tick(wrapper, 'airlines', 'Qantas Airways');
        await tick(wrapper, 'stops', '1 stop');

        expect(wrapper.text()).toContain('No flights match your filters');
    });

    it('sorts the latest first', async () => {
        const {wrapper} = await schedulePage();

        await sortBy(wrapper, SORT.LATEST);

        expect(takeOffs(wrapper)).toEqual(['18:40', '16:50', '11:45', '10:20', '09:15', '06:00', '06:00']);
        expect(wrapper.text()).toContain('Each flight is priced when you choose it.');
        expect(wrapper.text()).not.toContain('By departure time.');
    });
});

// --- The url -----------------------------------------------------------------

// Every filter at a value that is not its default, and the params it is
// written as. The keys must be getFilters()'s own, which the first test below
// checks: a filter added there and not here is one nobody checks reaches the url.
const EVERY_FILTER = {
    stops: [0, 2],
    airlines: ['QF', 'VA'],
    departureTimes: ['early', 'evening'],
    arrivalTimes: ['morning'],
    maxDuration: 200,
    maxConnection: 60,
    connections: ['OOL', 'CBR'],
    maxPrice: 22866,
};

const EVERY_PARAM = {
    stops: ['0', '2'],
    airlines: ['QF', 'VA'],
    departure_times: ['early', 'evening'],
    arrival_times: ['morning'],
    max_duration: '200',
    max_connection: '60',
    connections: ['OOL', 'CBR'],
    max_price: '22866',
};

// What the router keeps of a query: a param left undefined is no param.
const written = query => JSON.parse(JSON.stringify(query));

describe('the filters and the sort, written to the url and read back', () => {
    it('has a param for every filter there is', () => {
        expect(Object.keys(EVERY_FILTER).sort(), 'a filter in getFilters() with no value here is never checked against the url')
            .toEqual(Object.keys(getFilters()).sort());
        expect(getFiltersQuery(EVERY_FILTER)).toEqual(EVERY_PARAM);
    });

    it.each(Object.keys(EVERY_FILTER))('carries %s there and back on its own', (key) => {
        const filters = {...getFilters(), [key]: EVERY_FILTER[key]};
        const query = written(getFiltersQuery(filters));

        expect(Object.keys(query)).toHaveLength(1);
        expect(getFiltersFromQuery(query)).toEqual(filters);
    });

    // A refresh reads the url as text, where a list of one is a plain string.
    it('carries every filter at once there and back, through the url as text', async () => {
        const router = createRouter({history: createMemoryHistory(), routes: ROUTES});
        await router.push({name: 'flights', query: {...getQuery(getCriteria(CRITERIA)), ...getFiltersQuery(EVERY_FILTER), sort: getSortQuery(SORT.FASTEST, false)}});

        expect(router.currentRoute.value.fullPath).toBe(`/travel/flights?from=SYD&to=MEL&depart=${depart}&adults=1`
            + '&stops=0&stops=2&airlines=QF&airlines=VA&departure_times=early&departure_times=evening&arrival_times=morning'
            + '&max_duration=200&max_connection=60&connections=OOL&connections=CBR&max_price=22866&sort=fastest');

        const reread = router.resolve(router.currentRoute.value.fullPath).query;

        expect(reread.arrival_times).toBe('morning');
        expect(getFiltersFromQuery(reread)).toEqual(EVERY_FILTER);
        expect(getSortFromQuery(reread, false)).toBe(SORT.FASTEST);
        expect(getCriteria(reread)).toEqual(getCriteria(CRITERIA));
    });

    it.each([['fares', false], ['a schedule', true]])('carries every sort %s offers there and back', (kind, isSchedule) => {
        for (const sort of getSortOptions(isSchedule)) {
            const param = getSortQuery(sort, isSchedule);

            expect(param, sort).toBe(sort === getDefaultSort(isSchedule) ? undefined : sort);
            expect(getSortFromQuery({sort: param}, isSchedule), sort).toBe(sort);
        }
    });

    it('keeps every default off the url, as the criteria do', () => {
        expect(written(getFiltersQuery(getFilters()))).toEqual({});
        expect(getSortQuery(SORT.CHEAPEST, false)).toBeUndefined();
        expect(getSortQuery(SORT.EARLIEST, true)).toBeUndefined();
        // Earliest is a choice on fares, and a schedule's own first order.
        expect(getSortQuery(SORT.EARLIEST, false)).toBe(SORT.EARLIEST);
        expect(getFiltersFromQuery({})).toEqual(getFilters());
        expect(getSortFromQuery({}, false)).toBe(SORT.CHEAPEST);
        expect(getSortFromQuery({}, true)).toBe(SORT.EARLIEST);
    });

    it('never writes a sort the mode does not offer', () => {
        expect(getSortQuery(SORT.CHEAPEST, true)).toBeUndefined();
        expect(getSortQuery('price_asc', false)).toBeUndefined();
    });

    // Both lists are discovered: getQuery answers every criterion's key, set or
    // not, and getFiltersQuery every filter's.
    it('shares no name with the search\'s own params', () => {
        const criteria = Object.keys(getQuery(getCriteria({})));
        const ours = [...Object.keys(getFiltersQuery(getFilters())), 'sort'];

        expect(criteria).toEqual(['mode', 'from', 'to', 'depart', 'return', 'time', 'adults', 'children', 'infants', 'cabin']);
        expect(ours).toHaveLength(Object.keys(getFilters()).length + 1);
        expect(ours.filter(name => criteria.includes(name))).toEqual([]);
    });

    it('drops every value a filter does not take', () => {
        expect(getFiltersFromQuery({
            stops: ['x', '-1', '1.5', '', ' 1', '1e0', '0x1'],
            airlines: ['Q', 'QFAX', 'Q!', 'Q F', '<b>', 'Qantas'],
            departure_times: ['noon', 'Morning', 'EARLY', '6'],
            arrival_times: 'midnight',
            connections: ['SYDNEY', 'S1D', 'SY', '__proto__'],
        })).toEqual(getFilters());
    });

    it('reads a repeated param as a list, each value once, and a bare one as nothing', () => {
        expect(getFiltersFromQuery({
            stops: ['1', '0', '1', null],
            airlines: ['qf', 'QF', 'va'],
            departure_times: ['morning', 'morning'],
            arrival_times: null,
            connections: ['ool', 'OOL', 'cbr'],
        })).toEqual({...getFilters(), stops: [1, 0], airlines: ['QF', 'VA'], departureTimes: ['morning'], connections: ['OOL', 'CBR']});
    });

    it('files three stops and more under 2+, as the panel does', () => {
        expect(getFiltersFromQuery({stops: ['3', '7', '2', '99999999999999999999']}).stops).toEqual([2]);
    });

    it('ignores a ceiling that is not a whole number', () => {
        for (const value of ['abc', '12.5', '-5', '+5', '1e3', '0x10', ' 12', '12 ', '', 'Infinity', 'NaN', '9'.repeat(30), ['100', '200'], null]) {
            const filters = getFiltersFromQuery({max_duration: value, max_connection: value, max_price: value});

            expect([filters.maxDuration, filters.maxConnection, filters.maxPrice], JSON.stringify(value)).toEqual([null, null, null]);
        }

        expect(getFiltersFromQuery({max_duration: '0', max_connection: '0012', max_price: '22866'}))
            .toMatchObject({maxDuration: 0, maxConnection: 12, maxPrice: 22866});
    });

    it('reads no price ceiling for a schedule, which has no prices', () => {
        expect(getFiltersFromQuery({max_price: '22866'}, true).maxPrice).toBeNull();
        expect(getFiltersFromQuery({max_price: '22866'}, false).maxPrice).toBe(22866);
    });

    it('reads a sort the mode does not offer as the mode\'s own first order', () => {
        expect(getSortFromQuery({sort: SORT.CHEAPEST}, true)).toBe(SORT.EARLIEST);
        expect(getSortFromQuery({sort: 'price_asc'}, false)).toBe(SORT.CHEAPEST);
        expect(getSortFromQuery({sort: 'Fastest'}, false)).toBe(SORT.CHEAPEST);
        expect(getSortFromQuery({sort: [SORT.FASTEST, SORT.LATEST]}, false)).toBe(SORT.CHEAPEST);
        expect(getSortFromQuery({sort: null}, true)).toBe(SORT.EARLIEST);
    });
});

describe('the filters and the sort on the search page\'s url', () => {
    async function mountAt(path) {
        const router = createRouter({history: createMemoryHistory(), routes: ROUTES});
        await router.push(path);
        await router.isReady();

        const wrapper = keep(mount(SearchView, {global: {plugins: [router], stubs: {...LAYOUT, VueDatePicker: true}}}));
        await flushPromises();

        return {wrapper, router};
    }

    // The schedule answer for Flights by Schedule, the fares for Search Flights.
    const answerBoth = () => axios.post.mockImplementation(async url => ({status: 200, data: url === `${BASE}/availability` ? scheduleAnswer() : liveSearch()}));

    it('writes each filter and the sort to the url, and never asks the api again', async () => {
        const {wrapper, router} = await searchPage();

        // Nothing is written on arrival.
        expect(urlOf(router)).toEqual({from: 'SYD', to: 'MEL', depart});

        await tick(wrapper, 'stops', '1 stop');
        expect(urlOf(router)).toEqual({...CRITERIA, stops: ['1']});

        await tick(wrapper, 'airlines', 'Virgin Australia');
        await tick(wrapper, 'departureTimes', 'Morning');
        await tick(wrapper, 'arrivalTimes', 'Afternoon');
        await slide(wrapper, 'maxDuration', 300);
        await slide(wrapper, 'maxConnection', 60);
        await tick(wrapper, 'connections', 'OOL');
        await slide(wrapper, 'maxPrice', 30000);
        await sortBy(wrapper, SORT.FASTEST);

        expect(urlOf(router)).toEqual({
            ...CRITERIA,
            stops: ['1'],
            airlines: ['VA'],
            departure_times: ['morning'],
            arrival_times: ['afternoon'],
            max_duration: '300',
            max_connection: '60',
            connections: ['OOL'],
            max_price: '30000',
            sort: SORT.FASTEST,
        });
        expect(cards(wrapper)).toEqual(['VA515+VA734']);
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    // One navigation per ceiling chosen, not one per step of the drag: see
    // the panel's own test of the same rule.
    it('writes a slider to the url once, as it is let go, and not at each step of the drag', async () => {
        const {wrapper, router} = await searchPage();
        const replace = vi.spyOn(router, 'replace');
        const slider = section(wrapper, 'maxPrice').find('input');

        for (const value of ['35000', '30000', '25000', '22866']) {
            await dragTo(slider, value);
            await flushPromises();
        }

        expect(replace).not.toHaveBeenCalled();
        expect(urlOf(router)).toEqual({from: 'SYD', to: 'MEL', depart});
        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 228.66');
        // The fares narrow as the slider is let go.
        expect(cards(wrapper)).toEqual(API_ORDER);

        await slider.trigger('change');
        await flushPromises();

        expect(replace).toHaveBeenCalledTimes(1);
        expect(urlOf(router)).toEqual({...CRITERIA, max_price: '22866'});
        expect(cards(wrapper)).toEqual(NON_STOP);
        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 228.66');
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    it('takes them off the url again as they are cleared, still without searching', async () => {
        const {wrapper, router} = await searchPage({path: searchUrl({stops: '0', max_price: '19374', sort: SORT.LATEST})});

        expect(cards(wrapper)).toEqual(['QF439', 'VA800', 'JQ501']);

        await buttonSaying(wrapper.findComponent(FlightFilters), 'Clear all').trigger('click');
        await flushPromises();

        expect(urlOf(router)).toEqual({...CRITERIA, sort: SORT.LATEST});

        await sortBy(wrapper, SORT.CHEAPEST);

        expect(urlOf(router)).toEqual(CRITERIA);
        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    // A refresh, a shared link, or coming back from a fare's price.
    it('restores the filters and the sort on a fresh page once the results arrive', async () => {
        let arrive;
        axios.post.mockImplementation(() => new Promise((resolve) => {
            arrive = () => resolve({status: 200, data: liveSearch()});
        }));

        const {wrapper, router} = await mountAt(searchUrl({
            stops: '0',
            airlines: ['QF', 'VA'],
            departure_times: 'morning',
            arrival_times: ['morning', 'afternoon'],
            max_duration: '200',
            max_connection: '60',
            max_price: '22866',
            sort: SORT.LATEST,
        }));

        // Still searching: nothing to filter yet.
        expect(heading(wrapper)).toBe('Searching flights…');
        expect(wrapper.findComponent(FlightFilters).exists()).toBe(false);

        arrive();
        await flushPromises();

        expect(cards(wrapper)).toEqual(['QF439', 'VA800']);
        expect(heading(wrapper)).toBe('Showing 2 of 7 fares');
        expect(ticked(wrapper, 'stops')).toEqual(['Non-stop']);
        expect(ticked(wrapper, 'airlines')).toEqual(['Virgin Australia', 'Qantas Airways']);
        expect(ticked(wrapper, 'departureTimes')).toEqual(['Morning']);
        expect(ticked(wrapper, 'arrivalTimes')).toEqual(['Morning', 'Afternoon']);
        expect(section(wrapper, 'maxPrice').find('p').text()).toBe('up to AUD 228.66');
        expect(section(wrapper, 'maxPrice').find('input').element.value).toBe('22866');
        expect(section(wrapper, 'maxDuration').find('p').text()).toBe('up to 3h 20m');
        expect(section(wrapper, 'maxConnection').find('p').text()).toBe('up to 1h 0m');
        expect(sortShown(wrapper)).toBe(SORT.LATEST);
        // One search, asked with the criteria and nothing of the filters.
        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post.mock.calls[0][1]).toEqual({origin: 'SYD', destination: 'MEL', departure_date: depart, adults: 1, children: 0, infants: 0});
        // Read, not rewritten.
        expect(urlOf(router)).toMatchObject({stops: '0', sort: SORT.LATEST});
    });

    it('restores a schedule\'s filters and sort from its url', async () => {
        answerBoth();
        const {wrapper} = await mountAt(`${searchUrl({connections: 'OOL', sort: SORT.LATEST})}&mode=schedule`);

        expect(axios.post).toHaveBeenCalledWith(`${BASE}/availability`, expect.any(Object));
        expect(takeOffs(wrapper)).toEqual(['18:40', '10:20']);
        expect(heading(wrapper)).toBe('Showing 2 of 7 flights');
        expect(sortShown(wrapper)).toBe(SORT.LATEST);
    });

    // A schedule is made for economy when its link names no cabin, and the
    // bar shows economy and sends it, so its Search asks the same search: a
    // link without the cabin, older or trimmed by hand, keeps its filters as
    // one the app wrote does.
    it('keeps a schedule\'s filters and sort when the bar asks the same search again on a link with no cabin', async () => {
        answerBoth();
        const {wrapper, router} = await mountAt(`${searchUrl({connections: 'OOL', sort: SORT.LATEST})}&mode=schedule`);
        const url = urlOf(router);

        expect(url.cabin).toBeUndefined();
        expect(takeOffs(wrapper)).toEqual(['18:40', '10:20']);

        await searchButton(wrapper).trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(axios.post.mock.calls[1]).toEqual(axios.post.mock.calls[0]);
        expect(urlOf(router)).toEqual(url);
        expect(takeOffs(wrapper)).toEqual(['18:40', '10:20']);
        expect(ticked(wrapper, 'connections')).toEqual(['OOL']);
        expect(sortShown(wrapper)).toBe(SORT.LATEST);
    });

    // Only a schedule reads a missing cabin as economy. A price search with
    // no cabin asks every cabin, so economy there is a different search.
    it('drops them when a price search that named no cabin is asked for economy', async () => {
        const {wrapper, router} = await searchPage({path: searchUrl({stops: '0', sort: SORT.LATEST})});
        const bar = wrapper.findComponent(FlightSearchBar);

        await bar.findAll('button').find(button => button.text().includes('Travellers and cabin')).trigger('click');
        await bar.find('select').setValue('ECONOMY');
        await searchButton(wrapper).trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/search`, expect.objectContaining({travel_class: 'ECONOMY'}));
        expect(urlOf(router)).toEqual({...CRITERIA, cabin: 'ECONOMY'});
        expect(ticked(wrapper, 'stops')).toEqual([]);
        expect(sortShown(wrapper)).toBe(SORT.CHEAPEST);
    });

    // A schedule has no prices, so a price ceiling on its link is not read,
    // and so never written back by the next change.
    it('reads no price ceiling from a schedule\'s link, and never writes one back', async () => {
        answerBoth();
        const {wrapper, router} = await mountAt(`${searchUrl({max_price: '22866'})}&mode=schedule`);

        expect(heading(wrapper)).toBe('7 flights found');
        expect(buttonSaying(wrapper.findComponent(FlightFilters), 'Clear all')).toBeUndefined();

        await tick(wrapper, 'stops', 'Non-stop');

        expect(urlOf(router)).toEqual({mode: 'schedule', ...CRITERIA, stops: ['0']});
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    // Replaced, as the hotel filters are: each of these takes the place of the
    // url it changes, so the back button leaves the results rather than
    // stepping back through every tick, slider and sort. The back-button tests
    // below build their history by hand; this one checks the page adds none.
    it('adds nothing to the history for a filter, a slider, the sort or a different search', async () => {
        const steps = {
            'a filter': wrapper => tick(wrapper, 'stops', 'Non-stop'),
            'a slider': wrapper => slide(wrapper, 'maxPrice', 22866),
            'the sort': wrapper => sortBy(wrapper, SORT.LATEST),
            'a different search': async (wrapper) => {
                await swapButton(wrapper).trigger('click');
                await searchButton(wrapper).trigger('click');
                await flushPromises();
            },
        };

        for (const [step, take] of Object.entries(steps)) {
            axios.post.mockImplementation(async () => ({status: 200, data: liveSearch()}));

            const router = createRouter({history: createMemoryHistory(), routes: ROUTES});
            await router.push('/travel/flights/quote/earlier');
            await router.push(searchUrl());

            const wrapper = keep(mount(SearchView, {global: {plugins: [router], stubs: {...LAYOUT, VueDatePicker: true}}}));
            await flushPromises();

            await take(wrapper);
            expect(urlOf(router), `${step} changed nothing`).not.toEqual({from: 'SYD', to: 'MEL', depart});

            router.back();
            await flushPromises();

            expect(router.currentRoute.value.name, `${step} left a step of its own to go back to`).toBe('flightQuote');
        }
    });

    it('drops them on a different search, a change of mode included', async () => {
        const {wrapper, router} = await searchPage({path: searchUrl({stops: '0', max_price: '22866', sort: SORT.LATEST})});
        answerBoth();

        expect(cards(wrapper)).toEqual(['QF439', 'JQ509', 'VA800', 'JQ501']);

        await buttonSaying(wrapper.findComponent(FlightSearchBar), 'By schedule').trigger('click');
        await searchButton(wrapper).trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/availability`, expect.any(Object));
        expect(urlOf(router)).toEqual({mode: 'schedule', ...CRITERIA, cabin: 'ECONOMY'});
        expect(heading(wrapper)).toBe('7 flights found');
        expect(ticked(wrapper, 'stops')).toEqual([]);
        expect(sortShown(wrapper)).toBe(SORT.EARLIEST);
        expect(takeOffs(wrapper)).toEqual(['06:00', '06:00', '09:15', '10:20', '11:45', '16:50', '18:40']);
    });

    it('reads a sort the new mode lacks as its own first order when a link changes the mode', async () => {
        answerBoth();
        const {wrapper, router} = await mountAt(searchUrl({sort: SORT.CHEAPEST}));

        expect(sortShown(wrapper)).toBe(SORT.CHEAPEST);

        await router.push({query: {...urlOf(router), mode: 'schedule'}});
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/availability`, expect.any(Object));
        expect(sortShown(wrapper)).toBe(SORT.EARLIEST);
        expect(wrapper.findComponent(FlightSort).findAll('option').map(option => option.element.value)).toEqual([SORT.EARLIEST, SORT.FASTEST, SORT.LATEST]);
        expect(takeOffs(wrapper)).toEqual(['06:00', '06:00', '09:15', '10:20', '11:45', '16:50', '18:40']);

        // The next change writes the url without it.
        await tick(wrapper, 'stops', 'Non-stop');

        expect(urlOf(router)).toEqual({mode: 'schedule', ...CRITERIA, stops: ['0']});
        expect(axios.post).toHaveBeenCalledTimes(2);
    });

    it('restores what was on screen when the back button returns to the same search, without searching again', async () => {
        const {wrapper, router} = await searchPage();

        await tick(wrapper, 'airlines', 'Qantas Airways');
        // A history entry the page itself never makes, since its filters
        // replace the url: a link followed to the same search, say.
        await router.push({query: {...urlOf(router), airlines: ['VA'], sort: SORT.LATEST}});
        await flushPromises();

        expect(cards(wrapper)).toEqual(['VA658+VA284', 'VA515+VA734', 'VA800']);
        expect(sortShown(wrapper)).toBe(SORT.LATEST);

        router.back();
        await flushPromises();

        expect(urlOf(router)).toEqual({...CRITERIA, airlines: 'QF'});
        expect(cards(wrapper)).toEqual(['QF439']);
        expect(ticked(wrapper, 'airlines')).toEqual(['Qantas Airways']);
        expect(sortShown(wrapper)).toBe(SORT.CHEAPEST);
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    it('searches again and restores its filters when the back button returns to an earlier search', async () => {
        const {wrapper, router} = await searchPage({path: searchUrl({airlines: 'VA', sort: SORT.LATEST})});
        const later = moment().add(15, 'days').format('YYYY-MM-DD');

        expect(cards(wrapper)).toEqual(['VA658+VA284', 'VA515+VA734', 'VA800']);

        await router.push({query: {...CRITERIA, depart: later}});
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(2);
        expect(cards(wrapper)).toEqual(API_ORDER);

        router.back();
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(3);
        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/search`, expect.objectContaining({departure_date: depart}));
        expect(cards(wrapper)).toEqual(['VA658+VA284', 'VA515+VA734', 'VA800']);
        expect(ticked(wrapper, 'airlines')).toEqual(['Virgin Australia']);
        expect(sortShown(wrapper)).toBe(SORT.LATEST);
    });

    it('shrugs off a url it cannot read: every fare, the first order, one search', async () => {
        const {wrapper, router} = await searchPage({path: searchUrl({
            stops: ['x', '-1'],
            airlines: '<b>',
            departure_times: 'noon',
            arrival_times: ['', 'dawn'],
            max_duration: 'abc',
            max_connection: '1.5',
            connections: 'SYDNEY',
            max_price: '-100',
            sort: [SORT.FASTEST, SORT.LATEST],
        })});

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(heading(wrapper)).toBe('7 fares found');
        expect(sortShown(wrapper)).toBe(SORT.CHEAPEST);
        expect(buttonSaying(wrapper.findComponent(FlightFilters), 'Clear all')).toBeUndefined();

        // The next change writes only what was read.
        await tick(wrapper, 'stops', 'Non-stop');

        expect(urlOf(router)).toEqual({...CRITERIA, stops: ['0']});
    });

    // The hotel page keeps an amenity no hotel in its answer has: the list
    // narrows by what the link asked, and clearing the filters is the way out.
    // A flight code no offer has is kept the same way.
    it('keeps a well-formed code no offer has, as the hotel page keeps an amenity, and clears it', async () => {
        const {wrapper, router} = await searchPage({path: searchUrl({airlines: 'ZZ'})});

        expect(wrapper.findAll('article')).toHaveLength(0);
        expect(heading(wrapper)).toBe('Showing 0 of 7 fares');
        expect(wrapper.text()).toContain('No fares match your filters');
        expect(ticked(wrapper, 'airlines')).toEqual([]);

        await buttonSaying(wrapper, 'Clear filters').trigger('click');
        await flushPromises();

        expect(urlOf(router)).toEqual(CRITERIA);
        expect(cards(wrapper)).toEqual(API_ORDER);
        expect(axios.post).toHaveBeenCalledTimes(1);
    });

    it('does no harm beside a code the offers do have', async () => {
        const airline = await searchPage({path: searchUrl({airlines: ['QF', 'ZZ']})});

        expect(cards(airline.wrapper)).toEqual(['QF439']);
        expect(ticked(airline.wrapper, 'airlines')).toEqual(['Qantas Airways']);

        const airport = await searchPage({path: searchUrl({connections: ['XXX', 'CBR']})});

        expect(cards(airport.wrapper)).toEqual(['VA658+VA284']);
        expect(ticked(airport.wrapper, 'connections')).toEqual(['CBR']);
    });
});

// --- Guards ------------------------------------------------------------------

// The house rule is that the app never adds up or divides money to show it.
// The one exception is a price slider's label, a figure between two prices no
// answer carries a string for; formatMoney in hotel_utils is that one place,
// and the flight price filter copies the hotel filter in using it. These keep
// it that way.
//
// What they cannot judge: an amount added up with a plain `+`, or divided by a
// variable, reads like any other arithmetic, so they look for the shapes a
// formatter takes rather than for every sum.
describe('the flight filters show no amount of their own making', () => {
    // Called plainly or optionally (PM-014): the first version of this rule
    // read `formatMoney(` and let `formatMoney?.(` through.
    it('format an amount only for a price slider, through formatMoney', () => {
        const callers = sourceFiles('src').filter(file => /\bformatMoney(?:\?\.)?\(/.test(read(file))).sort();

        expect(callers, 'formatMoney is for a price slider\'s label and nothing else').toEqual([
            'src/composables/travel/hotels/hotel_utils.js',
            'src/views/Travel/Flights/Partials/FlightFilters.vue',
            'src/views/Travel/Hotels/Partials/HotelFilters.vue',
        ]);
    });

    it.each([
        'src/composables/travel/flights/flight_filters.js',
        'src/views/Travel/Flights/Partials/FlightFilters.vue',
        'src/views/Travel/Flights/Partials/FlightSort.vue',
        'src/views/Travel/Flights/IndexView.vue',
    ])('%s divides, rounds and sums no amount', (file) => {
        const source = read(file);

        // Called plainly or optionally, as the time guard below learned.
        expect(source).not.toMatch(/\b10\s*\*\*|Math\.pow(?:\?\.)?\(\s*10|\.(?:toFixed|toLocaleString|reduce)(?:\?\.)?\(|Intl\.NumberFormat/);
    });
});

// A flight time is the airport's wall clock. The time-zone test above is the
// proof; this keeps the module from growing a second way to read a time. A
// method is matched called plainly or optionally: the first version of this
// rule read `.tz(` and missed `.tz?.(`, as the analytics rule once missed
// `fbq?.(`.
describe('the flight filters read a time only as the airline wrote it', () => {
    it('never reads one in the browser\'s zone', () => {
        const source = read('src/composables/travel/flights/flight_filters.js');

        expect(source).not.toMatch(/(?<![.\w])moment(?:\?\.)?\(|new Date\(|Date\.parse(?:\?\.)?\(|\.(?:local|tz|utcOffset)(?:\?\.)?\(/);
        expect(source).toContain('localTime(value)');
    });

    // A result's details say the wait the connection filter judges it by.
    // Subtracting two localTime() moments works it out in the browser's zone
    // instead, where a clock change moves it by an hour (the zone test in
    // flight-details.spec). What this cannot judge: a wait worked out some
    // other way than diff(), such as subtracting valueOf().
    it('lets a flight\'s details work out a wait only the way the filter does', () => {
        const source = read('src/views/Travel/Flights/Partials/FlightSegments.vue');

        expect(source).not.toMatch(/\.diff(?:\?\.)?\(/);
        expect(source).toContain('groundMinutes(');
    });
});
