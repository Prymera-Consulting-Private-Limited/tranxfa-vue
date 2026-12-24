import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vitest";
import {createPinia, setActivePinia} from "pinia";
import {flushPromises, mount} from "@vue/test-utils";
import {createMemoryHistory, createRouter} from "vue-router";
import {readdirSync, readFileSync} from "node:fs";
import moment from "moment";
import {fixture} from "./fixtures.js";
import {installFakeEcho} from "./helpers.js";
import en from '@/locales/en.json';
import {
    ArrowPathIcon,
    BriefcaseIcon,
    InformationCircleIcon,
    NoSymbolIcon,
    ReceiptRefundIcon,
} from '@heroicons/vue/24/outline';

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), delete: vi.fn(), defaults: {}, interceptors: {request: {use: vi.fn()}, response: {use: vi.fn()}}}}));

// SD-2438: say what each fare is. The Client API sends a `fare` on every
// flight fare - search offers, fare options, the quote, the Book answer and
// the order - and the app says, from it, the fare's name, its checked bag,
// and how the airline marked changes and refunds.
//
// The search and fare-option answers here are real, captured from a staging
// installation on 23 Dec 2026, and one quote is real too: made there the same
// day from the VA one-stop's Fl fare option (tests/fixtures/README.md). No
// order with a fare was captured, so the order payloads below are written by
// hand to the handout's shapes, as are the quotes the guards and the edge
// cases need, each carrying a captured fare object verbatim.
//
// Four rules this spec holds, from the backend's handout:
//   1. NOT_STATED is not a no: no line, and never "Non-refundable". A marking
//      the app does not know reads the same way.
//   2. FEE has no amount, and none is shown.
//   3. These are the airline's markings, in the handout's own words.
//   4. A quote or order made before SD-2438 has no fare and draws nothing.
//
// What it cannot judge: jsdom has no layout, so the side-by-side grid is
// pinned by its classes, not by where the cards land on a phone or a laptop,
// and nothing here sees whether a long fare name with no spaces wraps inside
// its card. Those have to be looked at on staging.
setActivePinia(createPinia());

const axios = (await import('axios')).default;
const {default: FlightFare} = await import('@/models/travel/flights/flight_fare.js');
const {default: FlightSearch} = await import('@/models/travel/flights/flight_search.js');
const {default: FlightOffer} = await import('@/models/travel/flights/flight_offer.js');
const {default: FlightQuote} = await import('@/models/travel/flights/flight_quote.js');
const {default: FlightBooking} = await import('@/models/travel/flights/flight_booking.js');
const {default: FlightOrder} = await import('@/models/travel/flights/flight_order.js');
const lines = await import('@/composables/travel/flights/fare_lines.js');
const {default: FlightFareSummary} = await import('@/views/Travel/Flights/Partials/FlightFareSummary.vue');
const {default: FareOptions} = await import('@/views/Travel/Flights/Partials/FareOptions.vue');
const {default: FlightDetails} = await import('@/views/Travel/Flights/Partials/FlightDetails.vue');
const {default: FlightOfferCard} = await import('@/views/Travel/Flights/Partials/FlightOfferCard.vue');
const {default: SearchView} = await import('@/views/Travel/Flights/IndexView.vue');
const {default: QuoteView} = await import('@/views/Travel/Flights/QuoteView.vue');
const {default: BookingView} = await import('@/views/Travel/Flights/Bookings/ItemView.vue');

const BASE = '/client/v1/travel/flights';

const read = f => readFileSync(f, 'utf8');

const sourceFiles = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:js|vue)$/.test(entry.name) ? [path] : [];
});

// --- The captures ----------------------------------------------------------

const SEARCH = () => fixture('flights-search-syd-mel');
const VA = () => fixture('flights-branded-fares-va-one-stop');
const QF = () => fixture('flights-branded-fares-qf-non-stop');

// The quote made from VA's Fl option. Its hold lapsed 15 minutes after it was
// made, so the page would draw it as lapsed; it is moved on here, as the
// search is below, and nothing else is touched.
const QUOTE = () => ({...fixture('flights-quote-va-fl'), expires_at: moment().add(10, 'minutes').toISOString()});

// The VA515 + VA734 one-stop via OOL, whose fare options are VA's capture,
// and QF439, whose are QF's.
const VA_ONE_STOP = '01a2a43b-e171-72d1-8470-263e3043a232';
const QF_NON_STOP = '01a2a43b-e13a-732e-97b9-519cc8dad5b0';

const searchOffers = () => FlightSearch.getInstance(SEARCH()).offers;
const searchOffer = id => searchOffers().find(offer => offer.id === id);
const vaFares = () => FlightOffer.getCollection(VA().fares);
const qfFares = () => FlightOffer.getCollection(QF().fares);

// Every fare in every capture, with the raw object it was read from.
const everyCapturedFare = () => [
    ...SEARCH().offers.map(raw => ['search', raw]),
    ...VA().fares.map(raw => ['VA options', raw]),
    ...QF().fares.map(raw => ['QF options', raw]),
].map(([source, raw]) => ({source, raw, offer: FlightOffer.getInstance(raw)}));

// What each captured fare says, in the handout's words. Refund and change are
// NOT_STATED on every search offer, so none of them has a line for either.
const SAYS = {
    // search
    '01a2a43b-e105-73af-b349-dc50df4eb6bf': {title: 'Lite', lines: ['No checked bag']},
    '01a2a43b-e127-729a-97b9-e446e694a515': {title: 'Economy', lines: ['No checked bag']},
    [QF_NON_STOP]: {title: 'Red Edeal', lines: ['1 checked bag']},
    '01a2a43b-e159-717f-8c90-27aaf6c96db4': {title: 'Economy', lines: ['20 kg checked bag']},
    [VA_ONE_STOP]: {title: 'Lite', lines: ['No checked bag']},
    '01a2a43b-e177-720a-9c6a-245b2fb7fc7d': {title: 'Economy', lines: ['No checked bag']},
    '01a2a43b-e1a5-702e-b2d1-1a4fcea5e058': {title: 'Choice', lines: ['1 checked bag', 'Fare shown is for the first flight']},
    // VA's options
    '01a2a43c-88b9-7032-99c2-8a0d64e5f62f': {title: 'Lt', lines: ['No checked bag', 'Changes for a fee']},
    '01a2a43c-88bf-70a3-b00f-4b4c48b4e9fb': {title: 'Ch', lines: ['1 checked bag', 'Changes for a fee']},
    '01a2a43c-88c4-70f6-897f-f5d7bae80063': {title: 'Fl', lines: ['1 checked bag', 'Free changes', 'Refundable for a fee']},
    '01a2a43c-88c9-73f1-9676-c7afb9d24e1d': {title: 'Bu', lines: ['2 checked bags', 'Free changes', 'Refundable']},
    // QF's options
    '01a2a43c-7efe-7141-9be7-2f7bc16e8318': {title: 'Flex', lines: ['1 checked bag', 'Free changes', 'Refundable for a fee']},
    '01a2a43c-7f04-70c2-94e3-003753871fc8': {title: 'Bus', lines: ['2 checked bags', 'Free changes', 'Refundable']},
    '01a2a43c-7f09-717d-b551-e10a92173988': {title: 'Jflx', lines: ['2 checked bags', 'Free changes', 'Refundable']},
};

// The icon each line wears, by what the line says. Heroicons has no suitcase,
// so a bag is a briefcase and no bag is the "none" mark.
const ICONS = {ArrowPathIcon, BriefcaseIcon, InformationCircleIcon, NoSymbolIcon, ReceiptRefundIcon};

const ICON_FOR = {
    'No checked bag': 'NoSymbolIcon',
    '1 checked bag': 'BriefcaseIcon',
    '2 checked bags': 'BriefcaseIcon',
    '20 kg checked bag': 'BriefcaseIcon',
    'Free changes': 'ArrowPathIcon',
    'Changes for a fee': 'ArrowPathIcon',
    'Refundable': 'ReceiptRefundIcon',
    'Refundable for a fee': 'ReceiptRefundIcon',
    'Fare shown is for the first flight': 'InformationCircleIcon',
};

// What no fare line may ever say: NOT_STATED is not a no (rule 1), and these
// are the airline's markings, not a promise of ours (rule 3).
const NEVER_SAID = /non-?refundable|not refundable|no refunds?\b|no changes|not changeable|guarantee/i;

// A captured answer as sent, or with its refund and change both forced to one
// marking: NOT_STATED, or a value the app has never seen.
const MARKINGS = ['as sent', 'NOT_STATED', 'UNKNOWN_FUTURE_VALUE'];
const marked = (raw, marking) => marking === 'as sent' ? raw : {...raw, fare: {...raw.fare, refund: marking, change: marking}};

// Every screen that draws a fare, which the guards below read whole.
// SD-2450: a result's flight details, opened from its card on the results.
const FARE_SCREENS = [
    'src/views/Travel/Flights/Bookings/ItemView.vue',
    'src/views/Travel/Flights/Partials/FareOptions.vue',
    'src/views/Travel/Flights/Partials/FlightDetails.vue',
    'src/views/Travel/Flights/QuoteView.vue',
];

// --- Hand-written payloads, captured fares -------------------------------

const money = (key, minor) => ({
    [key]: minor,
    [`${key}_decimal`]: (minor / 100).toFixed(2),
    [`${key}_formatted`]: (minor / 100).toFixed(2),
    [`${key}_currency_prefixed`]: `AUD ${(minor / 100).toFixed(2)}`,
});

const soon = (amount, unit) => moment().add(amount, unit).toISOString();

const priceLines = () => [
    {key: 'fare', label: 'Fare', ...money('amount', 20000)},
    {key: 'taxes_and_fees', label: 'Taxes and fees', ...money('amount', 8000)},
];

// The quote and order carry the flights of the fare they were made from.
const quote = (fare, itineraries) => ({
    id: 'quote-1',
    reference: 'VQ-1',
    expires_at: soon(10, 'minutes'),
    currency: 'AUD',
    passengers: {adults: 1, children: 0, infants: 0},
    itineraries,
    validating_carrier: 'VA',
    bookable: true,
    travel_document_required: false,
    contact_phone_required: false,
    fare,
    breakdown: priceLines(),
    ...money('total', 28000),
});

const order = (fare, itineraries) => ({
    id: 'order-1',
    reference: 'VO-1',
    state: 'CONFIRMED',
    state_label: 'Order Confirmed',
    state_description: 'Your order has been confirmed and is being prepared for delivery.',
    is_paid: true,
    pay_by: null,
    next_step: null,
    flight: {record_locator: 'ABC123', route: 'SYD to MEL', departs_at: '2027-02-24T10:20:00+00:00', travellers: 1},
    is_ticketed: false,
    ticketed_at: null,
    tickets: [],
    itineraries,
    fare,
    travellers: [{name: 'Ada Lovelace', type: 'ADULT'}],
    contact: {email: 'traveller@example.test', phone: null},
    confirmation: {last_ticketing_at: soon(2, 'days')},
    breakdown: priceLines(),
    payments: [],
    open_payment: null,
    cancellation: {can_cancel_now: false, quote: null, requested: null},
    ...money('total', 28000),
});

const vaRaw = index => VA().fares[index];
const qfRaw = index => QF().fares[index];
const searchRaw = id => SEARCH().offers.find(raw => raw.id === id);

// --- Mounting --------------------------------------------------------------

const blank = {template: '<div />'};

const ROUTES = [
    {path: '/travel/flights', name: 'flights', component: blank},
    {path: '/travel/flights/quote/:id', name: 'flightQuote', component: blank},
    {path: '/travel/flights/bookings', name: 'flightBookings', component: blank},
    {path: '/travel/flights/booking/:id/payment', name: 'flightPaymentStatus', component: blank},
    {path: '/travel/flights/booking/:id/pay', name: 'flightBookingPayment', component: blank},
    {path: '/travel/flights/booking/:id', name: 'flightBooking', component: blank},
];

const LAYOUT = {CustomerLayout: {template: '<div><slot /></div>'}};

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

async function routerAt(path) {
    const router = createRouter({history: createMemoryHistory(), routes: ROUTES});
    await router.push(path);
    await router.isReady();

    return router;
}

function answerGets(answers) {
    axios.get.mockImplementation(async (url) => {
        if (answers[url] === undefined) {
            throw Object.assign(new Error('HTTP 404'), {response: {status: 404, data: {}}});
        }

        return {status: 200, data: answers[url]};
    });
}

const drawn = (offer) => keep(mount(FlightFareSummary, {
    props: {fare: offer.fare, cabin: lines.firstCabin(offer.itineraries), showsCabin: true},
}));

const options = (offer, fares, busyId = null) => keep(mount(FareOptions, {props: {offer, fares, busyId}}));

const details = offer => keep(mount(FlightDetails, {props: {offer}}));

async function review(data) {
    answerGets({[`${BASE}/quote/${data.id}`]: data, '/client/v1/countries': {data: []}});

    const router = await routerAt(`/travel/flights/quote/${data.id}`);
    const wrapper = keep(mount(QuoteView, {props: {quoteId: data.id}, global: {plugins: [router], stubs: LAYOUT}}));
    await flushPromises();

    return wrapper;
}

async function booking(data) {
    answerGets({[`${BASE}/order/${data.id}`]: data});

    const router = await routerAt(`/travel/flights/booking/${data.id}`);
    const wrapper = keep(mount(BookingView, {props: {orderId: data.id}, global: {plugins: [router], stubs: LAYOUT}}));
    await flushPromises();

    return wrapper;
}

// Every piece of text as the DOM holds it. textContent runs neighbouring
// elements together - "Lt" beside "LT" reads "LtLT", "No refund" above the
// first-flight note reads "No refundFare shown..." - which hides a word from
// a \b.
const textNodes = (wrapper) => {
    const walker = document.createTreeWalker(wrapper.element, NodeFilter.SHOW_TEXT);
    const found = [];
    while (walker.nextNode()) found.push(walker.currentNode.textContent);
    return found;
};

// What a guard reads: the whole text, and each piece on its own.
const everythingSaid = wrapper => [wrapper.text(), ...textNodes(wrapper)];

// The fare's name: the one line in a summary that breaks a long word to wrap.
const TITLE = 'p.break-words';
const titleOf = summary => summary.find(TITLE).text();
const linesOf = summary => summary.findAll('li').map(line => line.find('span').text());

// A Heroicon is an <svg> with no name in the DOM, so it is told by what it
// draws: each one's paths, rendered once and looked up.
let drawings = null;
const iconOf = (svg) => {
    drawings ??= new Map(Object.entries(ICONS).map(([name, icon]) => {
        const wrapper = mount(icon);
        const drawing = wrapper.element.innerHTML;
        wrapper.unmount();

        return [drawing, name];
    }));

    return drawings.get(svg.element.innerHTML) ?? 'an icon not in ICONS';
};
const iconsOf = summary => summary.findAll('li').map(line => iconOf(line.find('svg')));

// The brand codes of these answers that a wrapper draws as a word, read in
// the whole text and in each text node (PM-013).
const codesDrawn = (wrapper, raws) => {
    const said = everythingSaid(wrapper);

    return raws.map(raw => raw.fare?.brand_code).filter(Boolean).flatMap((code) => {
        const word = new RegExp(`\\b${code}\\b`);
        return said.filter(text => word.test(text)).map(text => `${code} in "${text}"`);
    });
};

// --- The model -------------------------------------------------------------

describe('a fare, read from the api', () => {
    it('is on every captured search offer, exactly as sent', () => {
        const raws = SEARCH().offers;
        const offers = searchOffers();

        expect(offers).toHaveLength(7);

        offers.forEach((offer, index) => {
            const raw = raws[index].fare;

            expect(offer.fare, offer.id).toBeInstanceOf(FlightFare);
            expect(offer.fare, offer.id).toEqual(Object.assign(new FlightFare(), {
                name: raw.name,
                cabin: raw.cabin,
                checkedBags: {pieces: raw.checked_bags.pieces, weight: raw.checked_bags.weight, weightUnit: raw.checked_bags.weight_unit},
                refund: raw.refund,
                change: raw.change,
                variesByFlight: raw.varies_by_flight,
            }));
        });
    });

    it('is on every captured fare option, VA and QF alike', () => {
        for (const [raws, fares] of [[VA().fares, vaFares()], [QF().fares, qfFares()]]) {
            fares.forEach((fare, index) => {
                const raw = raws[index].fare;

                expect(fare.fare.name).toBe(raw.name);
                expect(fare.fare.cabin).toBe(raw.cabin);
                expect(fare.fare.checkedBags.pieces).toBe(raw.checked_bags.pieces);
                expect(fare.fare.refund).toBe(raw.refund);
                expect(fare.fare.change).toBe(raw.change);
                expect(fare.fare.variesByFlight).toBe(false);
                expect(fare.total.currencyPrefixed).toBe(raws[index].total_currency_prefixed);
            });
        }

        expect(vaFares().map(fare => fare.fare.name)).toEqual(['Lt', 'Ch', 'Fl', 'Bu']);
        expect(qfFares().map(fare => fare.fare.name)).toEqual(['Flex', 'Bus', 'Jflx']);
        expect(FlightOffer.getCollection(fixture('flights-branded-fares-none').fares)).toEqual([]);
    });

    it('reads a weight with its unit, and a count with no weight', () => {
        const jetstar = searchOffer('01a2a43b-e159-717f-8c90-27aaf6c96db4').fare;
        const qantas = searchOffer(QF_NON_STOP).fare;

        expect(jetstar.checkedBags).toEqual({pieces: null, weight: 20, weightUnit: 'KG'});
        expect(qantas.checkedBags).toEqual({pieces: 1, weight: null, weightUnit: null});
    });

    // brand_code is the airline's own code and is never shown, so it is never
    // read: a field that is not on the model cannot reach a screen.
    it('never reads the brand code', () => {
        const fare = searchOffer(QF_NON_STOP).fare;

        expect(Object.keys(fare).sort()).toEqual(['cabin', 'change', 'checkedBags', 'name', 'refund', 'variesByFlight']);
        expect(JSON.stringify(fare)).not.toContain('EDEAL');
    });

    // Rule 4: quotes and orders made before SD-2438 carry no fare.
    it.each([null, undefined, 'Lite', 42, [], true])('reads %s as no fare, without throwing', (value) => {
        expect(FlightFare.getInstance(value)).toBeNull();
    });

    it('reads bags with neither a count nor a weight as no word on bags', () => {
        expect(FlightFare.getInstance({checked_bags: {pieces: null, weight: null, weight_unit: null}}).checkedBags).toBeNull();
        expect(FlightFare.getInstance({checked_bags: null}).checkedBags).toBeNull();
        expect(FlightFare.getInstance({}).checkedBags).toBeNull();
    });

    it('is carried by the quote, the Book answer and the order, and by none made before SD-2438', () => {
        const fare = vaRaw(2).fare;
        const flights = vaRaw(2).itineraries;

        // The quote is the one captured, made from VA's Fl option: that
        // option's fare, read the same way.
        expect(FlightQuote.getInstance(QUOTE()).fare).toEqual(Object.assign(new FlightFare(), {
            name: 'Fl',
            cabin: 'ECONOMY',
            checkedBags: {pieces: 1, weight: null, weightUnit: null},
            refund: 'FEE',
            change: 'NO_FEE',
            variesByFlight: false,
        }));
        expect(FlightQuote.getInstance(QUOTE()).fare).toEqual(FlightOffer.getInstance(vaRaw(2)).fare);
        expect(FlightOrder.getInstance(order(fare, flights)).fare.name).toBe('Fl');
        expect(FlightBooking.getInstance({order: {id: 'order-1'}, booking: {state: 'PNR-CREATED', fare}}).fare.name).toBe('Fl');

        expect(FlightQuote.getInstance(quote(null, flights)).fare).toBeNull();
        expect(FlightOrder.getInstance(order(null, flights)).fare).toBeNull();
        expect(FlightBooking.getInstance({order: {id: 'order-1'}, booking: {state: 'PNR-CREATED', fare: null}}).fare).toBeNull();
        expect(FlightBooking.getInstance({order: {id: 'order-1'}, booking: {state: 'PNR-CREATED'}}).fare).toBeNull();
    });

    it('is not on a flight chosen by schedule, which has no fare until quoted', () => {
        const scheduled = FlightOffer.getScheduled({id: 'flight-1', ...searchRaw(QF_NON_STOP).itineraries[0]});

        expect(scheduled.fare).toBeNull();
    });
});

// --- The words -------------------------------------------------------------

describe('the words for a fare', () => {
    const bags = (pieces, weight = null, weightUnit = null) => ({pieces, weight, weightUnit});

    it('counts checked bags', () => {
        expect(lines.bagLine(bags(0))).toBe('No checked bag');
        expect(lines.bagLine(bags(1))).toBe('1 checked bag');
        expect(lines.bagLine(bags(2))).toBe('2 checked bags');
        expect(lines.bagLine(bags(3))).toBe('3 checked bags');
    });

    it('weighs a checked bag in kg or lb, and any other unit as sent', () => {
        expect(lines.bagLine(bags(null, 20, 'KG'))).toBe('20 kg checked bag');
        expect(lines.bagLine(bags(null, 50, 'LB'))).toBe('50 lb checked bag');
        expect(lines.bagLine(bags(null, 15, 'PC'))).toBe('15 PC checked bag');
    });

    it('says nothing of bags the airline said nothing about', () => {
        expect(lines.bagLine(null)).toBeNull();
        expect(lines.bagLine(bags(null, 20, null))).toBeNull();
    });

    it('says changes and refunds in the handout\'s own words', () => {
        expect(lines.changeLine('NO_FEE')).toBe('Free changes');
        expect(lines.changeLine('FEE')).toBe('Changes for a fee');
        expect(lines.refundLine('NO_FEE')).toBe('Refundable');
        expect(lines.refundLine('FEE')).toBe('Refundable for a fee');
    });

    // Rule 1. NOT_STATED is not a no, and a marking added later says nothing
    // until the app is told what it means.
    it.each(['NOT_STATED', 'NONE', 'NON_REFUNDABLE', 'not_stated', '', null, undefined])('says nothing for a change or refund marked %s', (marking) => {
        expect(lines.changeLine(marking)).toBeNull();
        expect(lines.refundLine(marking)).toBeNull();
    });

    // Rule 2. The api sends no amount for a fee, and nothing invents one.
    it('names a fee without an amount', () => {
        for (const text of [lines.changeLine('FEE'), lines.refundLine('FEE')]) {
            expect(text).not.toMatch(/\d|AUD|\$|€|£/);
        }
    });

    it('reads bag, change, refund, then the first-flight note, each only when it says something', () => {
        const fare = FlightFare.getInstance({
            name: 'Fl', cabin: 'ECONOMY', refund: 'FEE', change: 'NO_FEE', varies_by_flight: true,
            checked_bags: {pieces: 1, weight: null, weight_unit: null},
        });

        expect(lines.fareLines(fare).map(line => line.text)).toEqual(['1 checked bag', 'Free changes', 'Refundable for a fee', 'Fare shown is for the first flight']);
        expect(lines.fareLines(FlightFare.getInstance({refund: 'NOT_STATED', change: 'NOT_STATED'}))).toEqual([]);
        // The note stands on its own: a fare with nothing else to say still
        // says it is the first flight's.
        expect(lines.fareLines(FlightFare.getInstance({refund: 'NOT_STATED', change: 'NOT_STATED', varies_by_flight: true})).map(line => line.text)).toEqual(['Fare shown is for the first flight']);
        expect(lines.fareLines(null)).toEqual([]);
    });

    it('titles a fare by its name as sent, or by its cabin when it has none', () => {
        expect(lines.fareTitle(FlightFare.getInstance({name: 'Ecoflx', cabin: 'ECONOMY'}))).toBe('Ecoflx');
        expect(lines.fareTitle(FlightFare.getInstance({name: null, cabin: 'BUSINESS'}))).toBe('Business');
        expect(lines.fareTitle(FlightFare.getInstance({name: null, cabin: null}), 'PREMIUM_ECONOMY')).toBe('Premium economy');
        expect(lines.fareTitle(FlightFare.getInstance({name: '  ', cabin: 'FIRST'}))).toBe('First');
        expect(lines.fareTitle(null, null)).toBeNull();
    });

    it.each(Object.keys(SAYS))('draws captured fare %s as the handout words it, each line with its icon', (id) => {
        const {offer} = everyCapturedFare().find(entry => entry.offer.id === id);
        const summary = drawn(offer);

        expect(titleOf(summary)).toContain(SAYS[id].title);
        expect(linesOf(summary)).toEqual(SAYS[id].lines);
        expect(iconsOf(summary)).toEqual(SAYS[id].lines.map(text => ICON_FOR[text]));
        // The words say it; the icon is decoration and is not read out. What
        // this cannot judge: Heroicons draws every icon aria-hidden itself, so
        // it pins what a screen reader is given, not the attribute written in
        // FlightFareSummary.vue. Dropping that attribute stays green.
        expect(summary.findAll('li svg').map(svg => svg.attributes('aria-hidden'))).toEqual(SAYS[id].lines.map(() => 'true'));
    });

    it('covers every captured fare in that table', () => {
        expect(Object.keys(SAYS).sort()).toEqual(everyCapturedFare().map(entry => entry.offer.id).sort());
    });
});

// --- The rules as guards ----------------------------------------------------

describe('a fare never says more than the airline marked', () => {
    // Rule 1 over every real answer, and again with every marking forced to
    // NOT_STATED and to a value the app has never seen.
    it.each(MARKINGS)('says no "non-refundable" or "no changes" for any captured fare, marked %s', (marking) => {
        for (const {source, raw} of everyCapturedFare()) {
            const said = everythingSaid(drawn(FlightOffer.getInstance(marked(raw, marking))));

            expect(said.filter(text => NEVER_SAID.test(text)), `${source} ${raw.id}`).toEqual([]);

            if (marking !== 'as sent') {
                expect(said.filter(text => /refund|change/i.test(text)), `${source} ${raw.id}`).toEqual([]);
            }
        }
    });

    // The same over the whole of every screen that draws a fare, so a refusal
    // written beside the summary - on a card, the review or the booking - is
    // caught whichever catalogue key it was read from. What these cannot
    // judge: a fare they were not given (they are given every capture), and a
    // screen that draws a fare's words without FlightFareSummary, which the
    // list check after them cannot see either.
    it.each(MARKINGS)('says neither on the fare options, marked %s', (marking) => {
        for (const chosen of SEARCH().offers) {
            for (const [source, raws] of [['VA options', VA().fares], ['QF options', QF().fares]]) {
                const wrapper = options(FlightOffer.getInstance(marked(chosen, marking)), FlightOffer.getCollection(raws.map(raw => marked(raw, marking))));

                expect(everythingSaid(wrapper).filter(text => NEVER_SAID.test(text)), `${chosen.id} with ${source}`).toEqual([]);
            }
        }
    });

    // The captured quote first, then every captured fare on a quote written
    // around it.
    it.each(MARKINGS)('says neither on the review, marked %s', async (marking) => {
        expect(everythingSaid(await review(marked(QUOTE(), marking))).filter(text => NEVER_SAID.test(text)), 'the captured quote').toEqual([]);

        for (const {source, raw} of everyCapturedFare()) {
            const {fare, itineraries} = marked(raw, marking);
            const wrapper = await review(quote(fare, itineraries));

            expect(everythingSaid(wrapper).filter(text => NEVER_SAID.test(text)), `${source} ${raw.id}`).toEqual([]);
        }
    });

    it.each(MARKINGS)('says neither on the booking, marked %s', async (marking) => {
        for (const {source, raw} of everyCapturedFare()) {
            const {fare, itineraries} = marked(raw, marking);
            const wrapper = await booking(order(fare, itineraries));

            expect(everythingSaid(wrapper).filter(text => NEVER_SAID.test(text)), `${source} ${raw.id}`).toEqual([]);
        }
    });

    // SD-2450: a result's flight details. Only search offers open there, but
    // every captured fare is given, as on the other screens.
    it.each(MARKINGS)('says neither in a result\'s flight details, marked %s', (marking) => {
        for (const {source, raw} of everyCapturedFare()) {
            const wrapper = details(FlightOffer.getInstance(marked(raw, marking)));

            expect(everythingSaid(wrapper).filter(text => NEVER_SAID.test(text)), `${source} ${raw.id}`).toEqual([]);
        }
    });

    // FARE_SCREENS is written by hand, so this keeps it whole: a screen that
    // starts drawing a fare - the payment page, the results under SD-2450 -
    // joins the list, and the guards above, or this fails.
    it('reads every screen that draws a fare', () => {
        const drawing = sourceFiles('src').filter(file => file.endsWith('.vue') && /<FlightFareSummary\b/.test(read(file)));

        expect(drawing.sort(), 'these draw a fare that the guards above never read').toEqual(FARE_SCREENS);
    });

    // This reads en.flights alone, on purpose. Hotels say "Non-refundable" of a
    // rate the supplier marked so (HotelCancellationBadge.vue), which is a
    // hotel's word and not a flight's. A flight screen that borrowed such copy
    // is caught by the screen guards above, not here.
    it('has no catalogue wording that says a fare cannot be refunded or changed', () => {
        const flat = (node, prefix = '') => Object.entries(node).flatMap(([key, value]) =>
            typeof value === 'string' ? [[prefix + key, value]] : flat(value, `${prefix}${key}.`));

        const offenders = flat(en.flights, 'flights.').filter(([, value]) => NEVER_SAID.test(value));

        expect(offenders, 'a flight message reads as a refusal the airline never made').toEqual([]);
    });

    // The airline's own code is not the customer's: the capture names "Lt" and
    // codes it "LT". Each piece of text is read on its own as well as the
    // whole (PM-013): textContent runs neighbouring elements together, so a
    // code drawn in a span beside the name read "LtLT" and slipped past the
    // word boundary, while a code split across two elements, "(<b>L</b>T)",
    // is a word only in the whole text. The probes found both.
    it('never draws a brand code', () => {
        for (const {source, raw, offer} of everyCapturedFare()) {
            expect(codesDrawn(drawn(offer), [raw]), `${source} ${raw.id}`).toEqual([]);
        }
    });

    it('never draws a brand code on the fare options', () => {
        for (const chosen of SEARCH().offers) {
            for (const [source, raws] of [['VA options', VA().fares], ['QF options', QF().fares]]) {
                const wrapper = options(FlightOffer.getInstance(chosen), FlightOffer.getCollection(raws));

                expect(codesDrawn(wrapper, [chosen, ...raws]), `${chosen.id} with ${source}`).toEqual([]);
            }
        }
    });

    it('never draws a brand code on the review', async () => {
        expect(codesDrawn(await review(QUOTE()), [QUOTE()]), 'the captured quote').toEqual([]);

        for (const {source, raw} of everyCapturedFare()) {
            expect(codesDrawn(await review(quote(raw.fare, raw.itineraries)), [raw]), `${source} ${raw.id}`).toEqual([]);
        }
    });

    it('never draws a brand code on the booking', async () => {
        for (const {source, raw} of everyCapturedFare()) {
            expect(codesDrawn(await booking(order(raw.fare, raw.itineraries)), [raw]), `${source} ${raw.id}`).toEqual([]);
        }
    });

    it('never draws a brand code in a result\'s flight details', () => {
        for (const {source, raw, offer} of everyCapturedFare()) {
            expect(codesDrawn(details(offer), [raw]), `${source} ${raw.id}`).toEqual([]);
        }
    });

    // One place says what a fare is. A screen that spelled the lines out for
    // itself would drift from the others, which is what the quote-time copy is
    // there to stop. It reads keys written whole; one assembled from pieces
    // ('flights.' + 'fare') is beyond it, as it is beyond the catalogue guard.
    it('takes its words from fare_lines.js and nowhere else', () => {
        const KEYS = /['"`]flights\.fare\.(?!yourFare['"`])[\w$]/;

        const elsewhere = sourceFiles('src')
            .filter(file => file !== 'src/composables/travel/flights/fare_lines.js')
            .filter(file => KEYS.test(read(file)));

        expect(elsewhere, 'these spell a fare line out for themselves').toEqual([]);
    });
});

// Rule 4 on its own: no fare, no box.
describe('no fare', () => {
    it('draws nothing at all', () => {
        const summary = keep(mount(FlightFareSummary, {props: {fare: null, label: 'Your fare', showsCabin: true}}));

        expect(summary.text()).toBe('');
        expect(summary.find('div').exists()).toBe(false);
    });

    it('draws the flights\' cabin where they name one, with no lines', () => {
        const summary = keep(mount(FlightFareSummary, {props: {fare: null, cabin: 'ECONOMY'}}));

        expect(titleOf(summary)).toBe('Economy');
        expect(summary.findAll('li')).toHaveLength(0);
    });
});

// --- The fare options --------------------------------------------------------

describe('the fare options, side by side', () => {
    const groups = wrapper => wrapper.findAll('ul.grid').map(list => list.element.closest('section'));
    const headings = wrapper => wrapper.findAll('h3').map(heading => heading.text());
    const cards = wrapper => wrapper.findAll('ul.grid > li');
    const cardTitle = card => card.findComponent(FlightFareSummary).find(TITLE).text();
    const cardLines = card => linesOf(card.findComponent(FlightFareSummary));
    const cardPrice = card => card.find('p.tabular-nums').text();
    const choose = card => card.findAll('button').find(button => ['Choose', 'Checking the price…'].includes(button.text()));

    it('puts the chosen fare first, from that offer\'s own fare, then VA\'s options in cabin groups', () => {
        const wrapper = options(searchOffer(VA_ONE_STOP), vaFares());

        expect(headings(wrapper)).toEqual(['Economy', 'Business']);
        expect(groups(wrapper)).toHaveLength(2);
        expect(cards(wrapper).map(cardTitle)).toEqual(['Lite', 'Lt', 'Ch', 'Fl', 'Bu']);

        const [chosen, ...others] = cards(wrapper);
        expect(chosen.text()).toContain('Your choice');
        expect(cardLines(chosen)).toEqual(['No checked bag']);
        expect(others.some(card => card.text().includes('Your choice'))).toBe(false);
        expect(wrapper.text().match(/Your choice/g)).toHaveLength(1);
    });

    // The search's "Lite" at 258.66 and the option "Lt" at 252.37 are two
    // fares as far as the api says, so both are shown.
    it('keeps the chosen fare and a look-alike option apart', () => {
        const wrapper = options(searchOffer(VA_ONE_STOP), vaFares());

        expect(cards(wrapper)).toHaveLength(5);
        expect(cardPrice(cards(wrapper)[0])).toBe('AUD 258.66');
        expect(cardPrice(cards(wrapper)[1])).toBe('AUD 252.37');
    });

    it('shows each price as the api wrote it, with the travellers it covers', () => {
        const wrapper = options(searchOffer(VA_ONE_STOP), vaFares());

        expect(cards(wrapper).map(cardPrice)).toEqual([
            searchRaw(VA_ONE_STOP).total_currency_prefixed,
            ...VA().fares.map(raw => raw.total_currency_prefixed),
        ]);
        expect(cards(wrapper).map(cardPrice)).toEqual(['AUD 258.66', 'AUD 252.37', 'AUD 272.79', 'AUD 393.70', 'AUD 1,018.65']);
        expect(cards(wrapper).every(card => card.text().includes('Total for all travellers'))).toBe(true);
    });

    it('draws each option\'s own lines', () => {
        const wrapper = options(searchOffer(VA_ONE_STOP), vaFares());
        const byTitle = Object.fromEntries(cards(wrapper).map(card => [cardTitle(card), cardLines(card)]));

        expect(byTitle.Lt).toEqual(['No checked bag', 'Changes for a fee']);
        expect(byTitle.Fl).toEqual(['1 checked bag', 'Free changes', 'Refundable for a fee']);
        expect(byTitle.Bu).toEqual(['2 checked bags', 'Free changes', 'Refundable']);
    });

    it('groups QF\'s options the same way', () => {
        const wrapper = options(searchOffer(QF_NON_STOP), qfFares());

        expect(headings(wrapper)).toEqual(['Economy', 'Business']);
        expect(cards(wrapper).map(cardTitle)).toEqual(['Red Edeal', 'Flex', 'Bus', 'Jflx']);
        expect(cards(wrapper).map(cardPrice)).toEqual(['AUD 193.74', 'AUD 413.58', 'AUD 503.08', 'AUD 1,362.00']);
    });

    // Ruled 23 Dec: the cabin is named even when it is the only one, because
    // the fares' own names ("Lt", "Ch", "Fl") do not say it.
    it('names the cabin when every fare is in one cabin', () => {
        const wrapper = options(searchOffer(VA_ONE_STOP), vaFares().slice(0, 3));

        expect(headings(wrapper)).toEqual(['Economy']);
        expect(cards(wrapper).map(cardTitle)).toEqual(['Lite', 'Lt', 'Ch', 'Fl']);
    });

    it('gives fares with no cabin at all no heading when they are the only group', () => {
        const raw = vaRaw(0);
        const strip = data => ({
            ...data,
            fare: null,
            itineraries: data.itineraries.map(itinerary => ({...itinerary, segments: itinerary.segments.map(segment => ({...segment, cabin: null}))})),
        });
        const chosen = FlightOffer.getInstance(strip({...raw, id: 'chosen-nothing'}));
        const other = FlightOffer.getInstance(strip({...raw, id: 'other-nothing'}));
        const wrapper = options(chosen, [other]);

        expect(headings(wrapper)).toEqual([]);
        expect(cards(wrapper).map(cardTitle)).toEqual(['Option 1', 'Option 2']);
    });

    // The cabins keep their order wherever the chosen fare sits.
    it('orders the cabins economy first even when the chosen fare is business', () => {
        const [lt, , , bu] = vaFares();
        const wrapper = options(bu, [lt]);

        expect(headings(wrapper)).toEqual(['Economy', 'Business']);
        expect(cards(wrapper).map(cardTitle)).toEqual(['Lt', 'Bu']);
        expect(cards(wrapper)[1].text()).toContain('Your choice');
    });

    it('falls back to the flights\' cabin, and puts fares with no cabin at all last', () => {
        const raw = vaRaw(3);
        const noFare = FlightOffer.getInstance({...raw, id: 'no-fare', fare: null});
        const nothing = FlightOffer.getInstance({
            ...raw,
            id: 'nothing',
            fare: null,
            itineraries: raw.itineraries.map(itinerary => ({...itinerary, segments: itinerary.segments.map(segment => ({...segment, cabin: null}))})),
        });
        const wrapper = options(searchOffer(VA_ONE_STOP), [nothing, noFare]);

        expect(headings(wrapper)).toEqual(['Economy', 'Business', 'Other fares']);
        expect(cards(wrapper).map(cardTitle)).toEqual(['Lite', 'Business', 'Option 2']);
    });

    // The fare's own cabin comes before its flights'. Every capture has the
    // two agree, so this case is put together from two of them: Bu's business
    // fare on Lt's economy flights, named and unnamed.
    it('groups and titles a fare by its own cabin before its flights\'', () => {
        const economy = vaRaw(0).itineraries;
        const bu = FlightOffer.getInstance({...vaRaw(3), itineraries: economy});
        const unnamed = FlightOffer.getInstance({...vaRaw(3), id: 'unnamed', itineraries: economy, fare: {...vaRaw(3).fare, name: null}});

        expect(lines.firstCabin(bu.itineraries)).toBe('ECONOMY');
        expect(lines.fareCabin(bu)).toBe('BUSINESS');

        const wrapper = options(searchOffer(VA_ONE_STOP), [bu, unnamed]);

        expect(headings(wrapper)).toEqual(['Economy', 'Business']);
        expect(cards(wrapper).map(cardTitle)).toEqual(['Lite', 'Bu', 'Business']);
    });

    it('ranks the cabins economy, premium economy, business, first, any other, then none', () => {
        const offer = cabin => ({fare: FlightFare.getInstance({cabin}), itineraries: []});
        const ranked = lines.groupByCabin([null, 'FIRST', 'W', 'ECONOMY', 'BUSINESS', 'PREMIUM_ECONOMY', 'ECONOMY'].map(offer))
            .map(group => [group.cabin, group.items.length]);

        expect(ranked).toEqual([['ECONOMY', 2], ['PREMIUM_ECONOMY', 1], ['BUSINESS', 1], ['FIRST', 1], ['W', 1], [null, 1]]);
    });

    // The results page is max-w-3xl until lg and max-w-7xl from it, so the
    // viewport is a poor guide to the room a card gets. Each column is at
    // least 15rem, which keeps "Checking the price…" on one line, and there
    // are as many as fit: one on a phone, two from about 570px, three at
    // 1024px and four from about 1110px.
    it('lays the cards out as many to a row as their room allows, one on a phone', () => {
        const wrapper = options(searchOffer(VA_ONE_STOP), vaFares());

        for (const list of wrapper.findAll('ul.grid')) {
            expect(list.classes()).toContain('grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))]');
            expect(list.classes().filter(name => /(?:^|:)grid-cols-\d/.test(name))).toEqual([]);
        }
    });

    it('chooses the fare on the card pressed', async () => {
        const offer = searchOffer(VA_ONE_STOP);
        const fares = vaFares();
        const wrapper = options(offer, fares);

        await choose(cards(wrapper)[3]).trigger('click');
        await choose(cards(wrapper)[0]).trigger('click');

        // Props come back through Vue's reactive proxy, so the fare emitted is
        // the same fare rather than the same object.
        const [[flexible], [chosen]] = wrapper.emitted('select');
        expect(flexible).toBeInstanceOf(FlightOffer);
        expect(flexible).toEqual(fares[2]);
        expect(flexible.id).toBe('01a2a43c-88c4-70f6-897f-f5d7bae80063');
        expect(chosen).toEqual(offer);
        expect(chosen.id).toBe(VA_ONE_STOP);
    });

    it('waits on the card being priced and holds every other choice', async () => {
        const fares = vaFares();
        const wrapper = options(searchOffer(VA_ONE_STOP), fares, fares[3].id);
        const buttons = cards(wrapper).map(choose);

        expect(buttons.map(button => button.text())).toEqual(['Choose', 'Choose', 'Choose', 'Choose', 'Checking the price…']);
        expect(buttons.every(button => button.attributes('disabled') !== undefined)).toBe(true);

        await wrapper.setProps({busyId: null});
        expect(cards(wrapper).map(choose).every(button => button.attributes('disabled') === undefined)).toBe(true);
    });

    it('goes back to the results', async () => {
        const wrapper = options(searchOffer(VA_ONE_STOP), vaFares());

        await wrapper.findAll('button').find(button => button.text().endsWith('Back to results')).trigger('click');

        expect(wrapper.emitted('back')).toHaveLength(1);
    });
});

// --- The search page, through the captures ------------------------------------

describe('choosing a captured fare from the results', () => {
    const depart = moment().add(14, 'days').format('YYYY-MM-DD');

    // The capture's search lapsed minutes after it was taken. Every offer id
    // dies with it, so the results would offer nothing; it is moved on here
    // and nothing else is touched.
    const liveSearch = () => {
        const answer = SEARCH();
        answer.search.expires_at = soon(20, 'minutes');

        return answer;
    };

    async function results(brandedFares) {
        axios.post.mockImplementation(async (url) => {
            if (url === `${BASE}/search`) {
                return {status: 200, data: liveSearch()};
            }

            return {status: 201, data: {id: 'quote-1'}};
        });
        answerGets(brandedFares);

        const router = await routerAt(`/travel/flights?from=SYD&to=MEL&depart=${depart}`);
        const wrapper = keep(mount(SearchView, {global: {plugins: [router], stubs: {...LAYOUT, VueDatePicker: true}}}));
        await flushPromises();

        return {wrapper, router};
    }

    const chooseCardPriced = async (wrapper, price) => {
        const card = wrapper.findAll('article').find(article => article.text().includes(price));
        await card.findAll('button').find(button => button.text() === 'Choose').trigger('click');
        await flushPromises();
    };

    it('shows VA\'s fare options as cards and quotes the one chosen', async () => {
        const {wrapper, router} = await results({[`${BASE}/offer/${VA_ONE_STOP}/branded-fares`]: VA()});

        await chooseCardPriced(wrapper, 'AUD 258.66');

        const options = wrapper.findComponent(FareOptions);
        expect(options.exists()).toBe(true);
        expect(options.findAll('h3').map(heading => heading.text())).toEqual(['Economy', 'Business']);
        expect(options.findAll('ul.grid > li')).toHaveLength(5);

        const flexible = options.findAll('ul.grid > li').find(card => card.text().includes('AUD 393.70'));
        await flexible.findAll('button').find(button => button.text() === 'Choose').trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/quote/01a2a43c-88c4-70f6-897f-f5d7bae80063`);
        expect(router.currentRoute.value.name).toBe('flightQuote');
    });

    it('goes straight to the price where the airline offers none, as Jetstar does', async () => {
        const jetstar = '01a2a43b-e127-729a-97b9-e446e694a515';
        const {wrapper, router} = await results({[`${BASE}/offer/${jetstar}/branded-fares`]: fixture('flights-branded-fares-none')});

        await chooseCardPriced(wrapper, 'AUD 175.26');

        expect(wrapper.findComponent(FareOptions).exists()).toBe(false);
        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/quote/${jetstar}`);
        expect(router.currentRoute.value.name).toBe('flightQuote');
    });

    // The button under each card that opens its flight details.
    const detailsToggles = wrapper => wrapper.findAll('article button[aria-controls]');

    // SD-2450 draws each fare in its card's flight details, which stay closed
    // until asked for, and draw nothing until then. A closed card carries no
    // fare lines, so the results read as journeys and prices. The words are
    // read as well as the component, so a card that drew fareLines() itself
    // is caught too.
    it('draws no fare lines on a closed result card', async () => {
        const {wrapper} = await results({});

        expect(wrapper.findAll('article')).toHaveLength(7);
        expect(detailsToggles(wrapper).map(toggle => toggle.attributes('aria-expanded'))).toEqual(Array(7).fill('false'));
        expect(wrapper.findAllComponents(FlightFareSummary)).toHaveLength(0);
        expect(wrapper.text()).not.toMatch(/checked bag|free changes|changes for a fee|refundable|first flight/i);
    });

    // Opened, each card says its own fare as its fare options card would: the
    // name and the bag, and on the Choice fare the first-flight note. Every
    // search offer's refund and change are NOT_STATED, so nothing is said of
    // either - least of all a refusal.
    it('draws each fare\'s name and bag in its opened flight details, and no refusal', async () => {
        const {wrapper} = await results({});

        for (const toggle of detailsToggles(wrapper)) {
            await toggle.trigger('click');
        }

        const cards = wrapper.findAllComponents(FlightOfferCard);
        expect(cards.map(card => card.props('offer').id)).toEqual(SEARCH().offers.map(raw => raw.id));

        for (const card of cards) {
            const id = card.props('offer').id;
            const summary = card.findComponent(FlightFareSummary);

            expect(summary.text(), id).toContain('Fare');
            expect(titleOf(summary), id).toBe(SAYS[id].title);
            expect(linesOf(summary), id).toEqual(SAYS[id].lines);
            expect(linesOf(summary).filter(line => /refund|change/i.test(line)), id).toEqual([]);
        }

        expect(everythingSaid(wrapper).filter(text => NEVER_SAID.test(text))).toEqual([]);
    });
});

// --- The review and the booking ------------------------------------------------

describe('the fare on the review', () => {
    // The captured quote, made from VA's Fl option: that option card's name
    // and lines, with the cabin now said beside the name.
    it('says the quoted fare\'s name beside its cabin, and its lines', async () => {
        const wrapper = await review(QUOTE());
        const summary = wrapper.findComponent(FlightFareSummary);

        expect(summary.text()).toContain('Your fare');
        expect(titleOf(summary)).toBe('Fl · Economy');
        expect(linesOf(summary)).toEqual(['1 checked bag', 'Free changes', 'Refundable for a fee']);
    });

    it('titles a fare with no name by its cabin alone', async () => {
        const jetstar = searchRaw('01a2a43b-e159-717f-8c90-27aaf6c96db4');
        const wrapper = await review(quote(jetstar.fare, jetstar.itineraries));
        const summary = wrapper.findComponent(FlightFareSummary);

        expect(titleOf(summary)).toBe('Economy');
        expect(linesOf(summary)).toEqual(['20 kg checked bag']);
    });

    // The fare's cabin, not its flights', is said beside its name. Bu's
    // business fare on Lt's economy flights, as on the fare options.
    it('says the fare\'s own cabin beside its name before its flights\'', async () => {
        const wrapper = await review(quote(vaRaw(3).fare, vaRaw(0).itineraries));

        expect(titleOf(wrapper.findComponent(FlightFareSummary))).toBe('Bu · Business');
    });

    // Every captured fare names its cabin, so this is the captured quote with
    // its fare's cabin taken off: the flights' economy is said in its place,
    // beside the name or as the title.
    it('takes its flights\' cabin for a fare that names none', async () => {
        const captured = QUOTE();

        const named = await review({...captured, fare: {...captured.fare, cabin: null}});
        expect(titleOf(named.findComponent(FlightFareSummary))).toBe('Fl · Economy');

        const unnamed = await review({...captured, fare: {...captured.fare, name: null, cabin: null}});
        expect(titleOf(unnamed.findComponent(FlightFareSummary))).toBe('Economy');
    });

    // The handout lets a fare name neither itself nor its cabin, and a flight
    // can name no cabin either. The lines are still the fare's, and say so.
    it('heads the lines "Your fare" when nothing names the fare', async () => {
        const flights = vaRaw(2).itineraries.map(itinerary => ({...itinerary, segments: itinerary.segments.map(segment => ({...segment, cabin: null}))}));
        const wrapper = await review(quote({...vaRaw(2).fare, name: null, cabin: null}, flights));
        const summary = wrapper.findComponent(FlightFareSummary);

        expect(summary.find(TITLE).exists()).toBe(false);
        expect(summary.text()).toMatch(/^Your fare/);
        expect(linesOf(summary)).toEqual(['1 checked bag', 'Free changes', 'Refundable for a fee']);
    });

    it('draws the page without a fare on a quote made before SD-2438', async () => {
        const wrapper = await review(quote(null, vaRaw(2).itineraries));

        expect(wrapper.find('h1').text()).toBe('Your flight');
        expect(wrapper.text()).toContain('AUD 280.00');
        expect(wrapper.text()).not.toContain('Your fare');
        expect(wrapper.text()).not.toMatch(/checked bag|changes|refundable/i);
    });
});

describe('the fare on the booking', () => {
    it('says the same fare the quote did', async () => {
        const wrapper = await booking(order(qfRaw(2).fare, qfRaw(2).itineraries));
        const summary = wrapper.findComponent(FlightFareSummary);

        expect(summary.text()).toContain('Your fare');
        expect(titleOf(summary)).toBe('Jflx · Business');
        expect(linesOf(summary)).toEqual(['2 checked bags', 'Free changes', 'Refundable']);
    });

    // As on the review: Jflx with its cabin taken off, on its business flights.
    it('takes its flights\' cabin for a fare that names none', async () => {
        const named = await booking(order({...qfRaw(2).fare, cabin: null}, qfRaw(2).itineraries));
        expect(titleOf(named.findComponent(FlightFareSummary))).toBe('Jflx · Business');

        const unnamed = await booking(order({...qfRaw(2).fare, name: null, cabin: null}, qfRaw(2).itineraries));
        expect(titleOf(unnamed.findComponent(FlightFareSummary))).toBe('Business');
    });

    it('says the first-flight note on a journey sold on different fares', async () => {
        const choice = searchRaw('01a2a43b-e1a5-702e-b2d1-1a4fcea5e058');
        const wrapper = await booking(order(choice.fare, choice.itineraries));

        expect(linesOf(wrapper.findComponent(FlightFareSummary))).toEqual(['1 checked bag', 'Fare shown is for the first flight']);
    });

    // The capture of an order made before the deploy reads "fare": null.
    it('draws the page without a fare on an order made before SD-2438', async () => {
        const wrapper = await booking(order(null, qfRaw(2).itineraries));

        expect(wrapper.text()).toContain('Your flights');
        expect(wrapper.text()).toContain('Ada Lovelace');
        expect(wrapper.text()).not.toContain('Your fare');
        expect(wrapper.text()).not.toMatch(/checked bag|free changes|refundable/i);
    });
});
