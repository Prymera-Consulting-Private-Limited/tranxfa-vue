import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from "vitest";
import {createPinia, setActivePinia} from "pinia";
import {flushPromises, mount} from "@vue/test-utils";
import {createMemoryHistory, createRouter} from "vue-router";
import moment from "moment";
import {installFakeEcho} from "./helpers.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), delete: vi.fn(), defaults: {}, interceptors: {request: {use: vi.fn()}, response: {use: vi.fn()}}}}));

// SD-2397: the flight journey, search to cancel.
//
// No installation is licensed for flights yet, so nothing here could be
// captured: every payload below is written by hand to the shapes in the
// console's flights handout of 17 Dec 2026 (client api v1). Replace them with
// captures, as tests/fixtures/README.md describes, once a staging installation
// sells flights. Until then these prove the screens against the handout, not
// against the api.
setActivePinia(createPinia());

const axios = (await import('axios')).default;
const utils = await import('@/composables/travel/flights/flight_utils.js');
const {default: FlightOrder} = await import('@/models/travel/flights/flight_order.js');
const {default: FlightOffer} = await import('@/models/travel/flights/flight_offer.js');
const {default: FlightCancellation} = await import('@/models/travel/flights/flight_cancellation.js');
const {default: FlightCancellationQuote} = await import('@/models/travel/flights/flight_cancellation_quote.js');
const {default: SearchView} = await import('@/views/Travel/Flights/IndexView.vue');
const {default: QuoteView} = await import('@/views/Travel/Flights/QuoteView.vue');
const {default: BookingView} = await import('@/views/Travel/Flights/Bookings/ItemView.vue');
const {default: PaymentView} = await import('@/views/Travel/Bookings/PaymentView.vue');
const {default: PaymentStatusView} = await import('@/views/Travel/Bookings/PaymentStatusView.vue');
const {default: FlightOrderCard} = await import('@/views/Travel/Flights/Partials/FlightOrderCard.vue');
const {PRODUCT} = await import('@/licensed_products.js');

const BASE = '/client/v1/travel/flights';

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

// --- The handout's shapes --------------------------------------------------

const money = (key, minor) => ({
    [key]: minor,
    [`${key}_decimal`]: (minor / 100).toFixed(2),
    [`${key}_formatted`]: (minor / 100).toFixed(2),
    [`${key}_currency_prefixed`]: `AUD ${(minor / 100).toFixed(2)}`,
});

const lines = () => [
    {key: 'fare', label: 'Fare', ...money('amount', 20000)},
    {key: 'taxes_and_fees', label: 'Taxes and fees', ...money('amount', 8000)},
];

// Times are the airports' own, with no zone.
const segment = (overrides = {}) => ({
    departure: {iata_code: 'SYD', terminal: '1', at: '2027-03-10T22:00:00'},
    arrival: {iata_code: 'SIN', terminal: null, at: '2027-03-11T04:30:00'},
    carrier: {code: 'QF', name: 'Qantas'},
    operating_carrier: null,
    flight_number: 'QF1',
    aircraft: null,
    duration: 'PT8H30M',
    cabin: 'ECONOMY',
    ...overrides,
});

const itinerary = (overrides = {}) => ({duration: 'PT8H30M', stops: 0, segments: [segment()], ...overrides});

const soon = (amount, unit) => moment().add(amount, unit).toISOString();

const quote = (overrides = {}) => ({
    id: 'quote-1',
    reference: 'VQ-1',
    expires_at: soon(10, 'minutes'),
    ticketing_deadline: soon(2, 'days'),
    currency: 'AUD',
    passengers: {adults: 1, children: 0, infants: 0},
    itineraries: [itinerary()],
    validating_carrier: 'QF',
    bookable: true,
    travel_document_required: false,
    contact_phone_required: false,
    breakdown: lines(),
    ...money('total', 28000),
    ...overrides,
});

// Held and unpaid, as a staging installation reads one: the api's label and
// description are its words for every kind of order (19 Dec). pay_by is
// SD-2408's, fifteen minutes after the airline held the seats; the
// confirmation's last_ticketing_at is the airline's own deadline, days away.
const order = (overrides = {}) => ({
    id: 'order-1',
    reference: 'VO-1',
    state: 'CONFIRMED',
    state_label: 'Order Confirmed',
    state_description: 'Your order has been confirmed and is being prepared for delivery.',
    is_paid: false,
    pay_by: soon(10, 'minutes'),
    next_step: null,
    // The list's departs_at carries an offset that is not true. The airline
    // reference is null until the booking is paid (SD-2375).
    flight: {record_locator: null, route: 'SYD to SIN', departs_at: '2027-03-10T22:00:00+00:00', travellers: 1},
    is_ticketed: false,
    ticketed_at: null,
    tickets: [],
    itineraries: [itinerary()],
    travellers: [{name: 'Ada Lovelace', type: 'ADULT'}],
    contact: {email: 'traveller@example.test', phone: null},
    confirmation: {last_ticketing_at: soon(2, 'days')},
    breakdown: lines(),
    payments: [],
    open_payment: null,
    cancellation: {can_cancel_now: true, quote: null, requested: null},
    ...money('total', 28000),
    ...overrides,
});

const rejection = (status, data = {}) => Object.assign(new Error(`HTTP ${status}`), {response: {status, data}});

// --- Mounting -------------------------------------------------------------

let mounted = [];

const keep = (wrapper) => {
    mounted.push(wrapper);
    return wrapper;
};

let listeners = {};

beforeAll(() => {
    vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
});

beforeEach(() => {
    listeners = installFakeEcho();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    mounted.forEach(wrapper => wrapper.unmount());
    mounted = [];
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.restoreAllMocks();
});

async function routerAt(path) {
    const router = createRouter({history: createMemoryHistory(), routes: ROUTES});
    await router.push(path);
    await router.isReady();

    return router;
}

/**
 * Answers GETs by url, so the page and whatever it opens can each have theirs.
 *
 * @param {Record<string, object|Function>} answers
 */
function answerGets(answers) {
    axios.get.mockImplementation(async (url) => {
        const answer = answers[url];

        if (answer === undefined) {
            throw rejection(404);
        }

        return {status: 200, data: typeof answer === 'function' ? answer() : answer};
    });
}

// --- The url and the api ---------------------------------------------------

describe('a flight search read from the url', () => {
    const tomorrow = moment().add(1, 'day').format('YYYY-MM-DD');
    const nextWeek = moment().add(7, 'days').format('YYYY-MM-DD');

    it('keeps the party inside what the api accepts', () => {
        expect(utils.getCriteria({adults: '2', infants: '5'})).toMatchObject({adults: 2, infants: 2});
        expect(utils.getCriteria({adults: '6', children: '6'})).toMatchObject({adults: 6, children: 3});

        const crowded = utils.getCriteria({adults: '9', children: '9', infants: '9'});
        expect(crowded.adults + crowded.children + crowded.infants).toBeLessThanOrEqual(9);
        expect(crowded.infants).toBeLessThanOrEqual(crowded.adults);

        expect(utils.getCriteria({adults: '0'}).adults).toBe(1);
    });

    it('drops a date in the past, a return before departure, and a return by schedule', () => {
        expect(utils.getCriteria({depart: '2020-01-01'}).departureDate).toBeNull();
        expect(utils.getCriteria({depart: nextWeek, return: tomorrow}).returnDate).toBeNull();
        expect(utils.getCriteria({mode: 'schedule', depart: tomorrow, return: nextWeek}).returnDate).toBeNull();
    });

    it('writes back the url it was read from', () => {
        const query = {from: 'SYD', to: 'SIN', depart: tomorrow, return: nextWeek, adults: '2', children: '1', cabin: 'BUSINESS'};

        expect(utils.getQuery(utils.getCriteria(query))).toEqual({
            mode: undefined, time: undefined, infants: undefined, ...query,
        });
    });

    it('asks every cabin and one way by leaving the fields out, not by sending null', () => {
        const payload = utils.getSearchPayload(utils.getCriteria({from: 'syd', to: 'sin', depart: tomorrow}));

        expect(payload).toEqual({
            origin: 'SYD', destination: 'SIN', departure_date: tomorrow, return_date: undefined,
            adults: 1, children: 0, infants: 0, travel_class: undefined,
        });
    });

    it('asks a schedule from a time', () => {
        const payload = utils.getAvailabilityPayload(utils.getCriteria({mode: 'schedule', from: 'SYD', to: 'SIN', depart: tomorrow, time: '06:30'}));

        expect(payload.departure_time).toBe('06:30');
        expect(payload).not.toHaveProperty('return_date');
    });
});

describe('a flight time', () => {
    // A segment's time is the airport's own. Converting it would move a 22:00
    // departure in Sydney to wherever the phone happens to be.
    it('is shown as the airline wrote it, whatever offset is stamped on it', () => {
        expect(utils.localTime('2027-03-10T22:00:00').format('HH:mm')).toBe('22:00');
        expect(utils.localTime('2027-03-10T22:00:00+00:00').format('HH:mm')).toBe('22:00');
        expect(utils.localTime('2027-03-10T22:00:00-08:00').format('D MMM HH:mm')).toBe('10 Mar 22:00');
        expect(utils.localTime(null)).toBeNull();
    });

    it('reads a duration the way the api writes it', () => {
        expect(utils.getDuration('PT7H55M')).toEqual({hours: 7, minutes: 55});
        expect(utils.getDuration('P1DT2H')).toEqual({hours: 26, minutes: 0});
        expect(utils.getDuration(null)).toBeNull();
    });

    it('names a cabin it knows, and shows one it does not as it came', () => {
        expect(utils.cabinLabel('PREMIUM_ECONOMY')).toBe('Premium economy');
        expect(utils.cabinLabel('W')).toBe('W');
        expect(utils.cabinLabel(null)).toBeNull();
    });
});

// --- The models ------------------------------------------------------------

describe('a flight order', () => {
    const read = overrides => FlightOrder.getInstance(order(overrides));

    // The order call does not send the booking's state, so "the airline has
    // not answered" is read from the order: CREATED with no confirmation.
    it('is pending while the airline has not answered, and offers no payment', () => {
        const pending = read({state: 'CREATED', confirmation: null});

        expect(pending.isAwaitingConfirmation).toBe(true);
        expect(pending.canPay()).toBe(false);
    });

    it('is awaiting payment, and can be paid, while its seats are held and pay_by has not passed', () => {
        expect(read().isAwaitingPayment).toBe(true);
        expect(read().isPastPayBy()).toBe(false);
        expect(read().canPay()).toBe(true);
        expect(read().isReleased()).toBe(false);
    });

    // SD-2408: the airline's deadline is days away and is not a time to pay.
    it('counts to pay_by, never to the airline deadline', () => {
        expect(read({confirmation: {last_ticketing_at: soon(-1, 'hour')}}).canPay()).toBe(true);
        expect(read({pay_by: soon(-1, 'minute'), confirmation: {last_ticketing_at: soon(2, 'days')}}).canPay()).toBe(false);
    });

    // In the minute before the platform gives the seats back the order still
    // reads held. It is never shown as held after pay_by.
    it('reads released once pay_by has passed, before the order says so', () => {
        const late = read({pay_by: soon(-1, 'minute')});

        expect(late.isPastPayBy()).toBe(true);
        expect(late.canPay()).toBe(false);
        expect(late.isReleased()).toBe(true);
    });

    it('reads released once the platform has given the seats back', () => {
        const given = {state: 'CANCELLED', pay_by: null, cancellation: {can_cancel_now: false, quote: null, requested: null}};
        const request = {state: 'ACCEPTED', state_label: 'Accepted', is_cancelled: true, requested_at: soon(-1, 'hour')};

        expect(read(given).isReleased()).toBe(true);
        // The customer cancelled it, the airline never held it, or it was paid.
        expect(read({...given, cancellation: {can_cancel_now: false, quote: null, requested: request}}).isReleased()).toBe(false);
        expect(read({...given, confirmation: null}).isReleased()).toBe(false);
        expect(read({...given, is_paid: true}).isReleased()).toBe(false);
    });

    it('is not awaiting payment once paid, and has no time to pay', () => {
        const paid = read({is_paid: true, pay_by: null});

        expect(paid.isAwaitingPayment).toBe(false);
        expect(paid.payBy).toBeNull();
        expect(paid.canPay()).toBe(false);
    });

    // A booking is not a ticket.
    it('is waiting for tickets once paid, and flying only when ticketed', () => {
        const paid = read({is_paid: true});
        expect(paid.isAwaitingTickets).toBe(true);
        expect(paid.isTicketed).toBe(false);

        const ticketed = read({state: 'FULFILLED', is_paid: true, is_ticketed: true, tickets: [{number: '1252315880276'}]});
        expect(ticketed.isAwaitingTickets).toBe(false);
        expect(ticketed.isTicketed).toBe(true);
        expect(ticketed.tickets).toEqual([{number: '1252315880276'}]);
    });

    it('reads a cancellation from the list row and the single order alike', () => {
        const request = {state: 'REQUESTED', state_label: 'Requested', is_cancelled: false, requested_at: soon(-1, 'hour')};

        expect(read({cancellation: request}).cancellation.request.state).toBe('REQUESTED');
        expect(read({cancellation: {can_cancel_now: false, quote: null, requested: request}}).cancellation.request.state).toBe('REQUESTED');
        expect(read({cancellation: null}).cancellation).toBeNull();
    });
});

describe('cancelling a flight, as the api answers it', () => {
    it('carries no money on a refusal, even if some is sent', () => {
        const refusal = FlightCancellationQuote.getInstance({can_be_cancelled: false, reason: 'The journey has started.', ...money('costs_now', 0)});

        expect(refusal.canBeCancelled).toBe(false);
        expect(refusal.reason).toBe('The journey has started.');
        expect(refusal.costsNow).toBeNull();
    });

    it('is cancelled only when is_cancelled says so', () => {
        const withAgent = FlightCancellation.getInstance({state: 'REQUESTED', is_cancelled: false, awaiting_agent: true, ...money('charged', 0), ...money('refund_owed', 0)});

        expect(withAgent.isCancelled).toBe(false);
        expect(withAgent.awaitingAgent).toBe(true);
    });

    it('is priced from a schedule flight only once it is quoted', () => {
        const scheduled = FlightOffer.getScheduled({id: 'flight-1', ...itinerary()});

        expect(scheduled.isPriced).toBe(false);
        expect(scheduled.itineraries).toHaveLength(1);
    });
});

// --- The search page -------------------------------------------------------

describe('the flight search page', () => {
    const depart = moment().add(14, 'days').format('YYYY-MM-DD');
    const offer = (id = 'offer-1') => ({
        id, itineraries: [itinerary()], validating_carriers: ['QF'], seats_remaining: 3, bookable: false,
        breakdown: lines(), ...money('total', 28000),
    });
    const results = offers => ({
        search: {id: 'search-1', expires_at: soon(20, 'minutes'), origin: {iata_code: 'SYD'}, destination: {iata_code: 'SIN'}, departure_date: depart, return_date: null, passengers: {adults: 1, children: 0, infants: 0}},
        currency: 'AUD',
        offers,
    });

    async function searchPage(offers) {
        axios.post.mockImplementation(async (url) => {
            if (url === `${BASE}/search`) {
                return {status: 200, data: results(offers)};
            }

            throw rejection(404);
        });

        const router = await routerAt(`/travel/flights?from=SYD&to=SIN&depart=${depart}`);
        const wrapper = keep(mount(SearchView, {global: {plugins: [router], stubs: {...LAYOUT, VueDatePicker: true}}}));
        await flushPromises();

        return {wrapper, router};
    }

    it('offers a return trip on a fresh page, and keeps a one-way link one way', async () => {
        const checkedTrip = async (path) => {
            const router = await routerAt(path);
            const wrapper = keep(mount(SearchView, {global: {plugins: [router], stubs: {...LAYOUT, VueDatePicker: true}}}));
            await flushPromises();
            const [returnTrip, oneWay] = wrapper.findAll('input[name="trip"]');

            return returnTrip.element.checked ? 'return' : (oneWay.element.checked ? 'one way' : 'neither');
        };

        expect(await checkedTrip('/travel/flights')).toBe('return');
        expect(await checkedTrip(`/travel/flights?from=SYD&to=SIN&depart=${depart}`)).toBe('one way');
    });

    it('searches what the url asks', async () => {
        await searchPage([offer()]);

        expect(axios.post).toHaveBeenCalledWith(`${BASE}/search`, expect.objectContaining({origin: 'SYD', destination: 'SIN', departure_date: depart}));
    });

    // An empty list is an answer, not a failure.
    it('says nothing flies that day, and shows no error', async () => {
        const {wrapper} = await searchPage([]);

        expect(wrapper.text()).toContain('No flights that day');
        expect(wrapper.text()).not.toContain("We couldn't search flights");
    });

    it('goes straight to the price when the airline offers no fare options', async () => {
        const {wrapper, router} = await searchPage([offer()]);
        answerGets({[`${BASE}/offer/offer-1/branded-fares`]: {currency: 'AUD', fares: []}});
        axios.post.mockResolvedValueOnce({status: 201, data: quote()});

        await wrapper.findAll('button').find(button => button.text() === 'Choose').trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenLastCalledWith(`${BASE}/quote/offer-1`);
        expect(router.currentRoute.value.name).toBe('flightQuote');
        expect(router.currentRoute.value.params.id).toBe('quote-1');
    });

    // The fare has gone or the search expired: ordinary, so the customer is
    // told on the card and chooses again.
    it('says on the card why a fare could not be priced', async () => {
        const {wrapper, router} = await searchPage([offer()]);
        answerGets({[`${BASE}/offer/offer-1/branded-fares`]: {currency: 'AUD', fares: []}});
        axios.post.mockRejectedValueOnce(rejection(409, {message: 'This fare is no longer available.'}));

        await wrapper.findAll('button').find(button => button.text() === 'Choose').trigger('click');
        await flushPromises();

        expect(wrapper.text()).toContain('This fare is no longer available.');
        expect(router.currentRoute.value.name).toBe('flights');
    });
});

// --- The quote and booking -------------------------------------------------

describe('booking a quoted flight', () => {
    async function quotePage(data) {
        answerGets({
            [`${BASE}/quote/quote-1`]: data,
            '/client/v1/countries': {data: []},
        });

        const router = await routerAt('/travel/flights/quote/quote-1');
        const wrapper = keep(mount(QuoteView, {props: {quoteId: 'quote-1'}, global: {plugins: [router], stubs: LAYOUT}}));
        await flushPromises();

        return {wrapper, router};
    }

    const travellerSections = wrapper => wrapper.findAll('form > section').slice(0, -1);

    async function fillTraveller(section, {first = 'Ada', last = 'Lovelace', born = '1990-01-01', gender = 'FEMALE'} = {}) {
        const texts = section.findAll('input[type="text"]');
        await texts[0].setValue(first);
        await texts[1].setValue(last);
        await section.findAll('input[type="date"]')[0].setValue(born);
        await section.findAll('select')[0].setValue(gender);
    }

    async function fillAndBook(wrapper) {
        for (const section of travellerSections(wrapper)) {
            await fillTraveller(section);
        }
        await wrapper.find('input[type="email"]').setValue('traveller@example.test');
        await wrapper.find('form').trigger('submit');
        await flushPromises();
    }

    const unresolved = {
        order: {id: 'order-1', reference: 'VO-1', state: 'CREATED'},
        booking: {id: 'booking-1', state: 'UNRESOLVED', status: 'Awaiting the airline', record_locator: null, ticketing_deadline: null, pay_by: null, is_ticketed: false, awaiting_confirmation: true, itineraries: [], travelers: []},
        breakdown: lines(),
        ...money('total', 28000),
    };

    it('shows the quoted price, line by line', async () => {
        const {wrapper} = await quotePage(quote());

        expect(wrapper.text()).toContain('Fare');
        expect(wrapper.text()).toContain('AUD 200.00');
        expect(wrapper.text()).toContain('AUD 280.00');
    });

    it('says the price has lapsed on a 410, and offers a new search', async () => {
        axios.get.mockRejectedValue(rejection(410, {message: 'This price has lapsed.'}));
        const router = await routerAt('/travel/flights/quote/quote-1');
        const wrapper = keep(mount(QuoteView, {props: {quoteId: 'quote-1'}, global: {plugins: [router], stubs: LAYOUT}}));
        await flushPromises();

        expect(wrapper.find('h1').text()).toBe('This price has lapsed');
        expect(wrapper.find('form').exists()).toBe(false);
    });

    it('asks for each traveller in the order the api keeps them', async () => {
        const {wrapper} = await quotePage(quote({passengers: {adults: 2, children: 1, infants: 1}}));
        axios.post.mockResolvedValueOnce({status: 201, data: unresolved});

        expect(travellerSections(wrapper).map(section => section.find('h3').text())).toEqual(['Adult 1', 'Adult 2', 'Child 1', 'Infant 1']);

        await fillAndBook(wrapper);

        const [, payload] = axios.post.mock.calls[0];
        expect(payload.travelers.map(traveller => traveller.type)).toEqual(['ADULT', 'ADULT', 'CHILD', 'HELD_INFANT']);
        expect(payload.contact_email).toBe('traveller@example.test');
        expect(payload).not.toHaveProperty('contact_phone');
        expect(payload.travelers[0]).not.toHaveProperty('document');
    });

    it('asks for a passport only when the airline wants one', async () => {
        const without = await quotePage(quote());
        expect(without.wrapper.text()).not.toContain('Passport number');

        const withDocument = await quotePage(quote({travel_document_required: true}));
        expect(withDocument.wrapper.text()).toContain('Passport number');
    });

    it('will not book a name the airline would refuse', async () => {
        const {wrapper} = await quotePage(quote());

        await fillTraveller(travellerSections(wrapper)[0], {first: 'Ada2'});
        await wrapper.find('input[type="email"]').setValue('traveller@example.test');
        await wrapper.find('form').trigger('submit');
        await flushPromises();

        expect(wrapper.text()).toContain('Letters, spaces, hyphens and apostrophes only');
        expect(axios.post).not.toHaveBeenCalled();
    });

    // SD-2408: one button, Pay. It books the seats before any money moves, and
    // the customer is never shown a step for that.
    it('asks for Pay with the total, never to hold seats', async () => {
        const {wrapper} = await quotePage(quote());
        const button = wrapper.find('button[type="submit"]');

        expect(button.text()).toBe('Pay AUD 280.00');
        expect(wrapper.text()).not.toMatch(/hold these seats/i);
        expect(wrapper.text()).toContain('Nothing is charged now. You pay on the next screen.');
    });

    it('says it is confirming the seats while the airline answers', async () => {
        const {wrapper} = await quotePage(quote());
        axios.post.mockReturnValueOnce(new Promise(() => {}));

        for (const section of travellerSections(wrapper)) {
            await fillTraveller(section);
        }
        await wrapper.find('input[type="email"]').setValue('traveller@example.test');
        await wrapper.find('form').trigger('submit');
        await flushPromises();

        expect(wrapper.find('button[type="submit"]').text()).toBe('Confirming your seats…');
    });

    it('goes straight on to paying once the seats are held', async () => {
        const {wrapper, router} = await quotePage(quote());
        axios.post.mockResolvedValueOnce({status: 201, data: {
            ...unresolved,
            order: {id: 'order-1', reference: 'VO-1', state: 'CONFIRMED'},
            // Book a Flight never sends the airline reference (SD-2375).
            booking: {...unresolved.booking, state: 'PNR-CREATED', record_locator: null, ticketing_deadline: soon(2, 'days'), pay_by: soon(15, 'minutes'), awaiting_confirmation: false},
        }});

        await fillAndBook(wrapper);

        expect(router.currentRoute.value.name).toBe('flightBookingPayment');
        expect(router.currentRoute.value.params.id).toBe('order-1');
    });

    // UNRESOLVED may already hold seats. A second Book could hold another set,
    // so the customer is taken to the order and never offered the form again.
    it('moves on to the order when the airline has not answered, and books once', async () => {
        const {wrapper, router} = await quotePage(quote());
        axios.post.mockResolvedValueOnce({status: 201, data: unresolved});

        await fillAndBook(wrapper);

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post).toHaveBeenCalledWith(`${BASE}/booking/quote-1`, expect.any(Object));
        expect(router.currentRoute.value.name).toBe('flightBooking');
        expect(router.currentRoute.value.params.id).toBe('order-1');
    });

    it('puts a field error beside its field', async () => {
        const {wrapper} = await quotePage(quote());
        axios.post.mockRejectedValueOnce(rejection(422, {message: 'The given data was invalid.', errors: {'travelers.0.last_name': ['The last name is too long.']}}));

        await fillAndBook(wrapper);

        expect(travellerSections(wrapper)[0].text()).toContain('The last name is too long.');
        expect(wrapper.find('form').exists()).toBe(true);
    });

    it('shows the airline\'s refusal and lets the customer carry on', async () => {
        const {wrapper} = await quotePage(quote());
        axios.post.mockRejectedValueOnce(rejection(409, {message: 'The airline needs a mobile number for this booking.'}));

        await fillAndBook(wrapper);

        expect(wrapper.text()).toContain('The airline needs a mobile number for this booking.');
        expect(wrapper.find('form').exists()).toBe(true);
    });

    // 502: the booking and its order are FAILED and the quote is spent.
    it('closes the form when the request could not be sent, and sends the customer to search again', async () => {
        const {wrapper} = await quotePage(quote());
        axios.post.mockRejectedValueOnce(rejection(502, {message: 'The airline could not be reached.'}));

        await fillAndBook(wrapper);

        expect(wrapper.find('form').exists()).toBe(false);
        expect(wrapper.text()).toContain("We couldn't confirm these seats");
        expect(wrapper.text()).toContain('The airline could not be reached.');
    });
});

// --- The booking page ------------------------------------------------------

describe('a flight booking on its page', () => {
    async function bookingPage(data, more = {}) {
        answerGets({[`${BASE}/order/${data.id}`]: data, ...more});

        const router = await routerAt(`/travel/flights/booking/${data.id}`);
        const wrapper = keep(mount(BookingView, {props: {orderId: data.id}, global: {plugins: [router], stubs: LAYOUT}}));
        await flushPromises();

        return wrapper;
    }

    const payLink = wrapper => wrapper.findAll('a').find(link => link.attributes('href') === '/travel/flights/booking/order-1/pay');

    const heading = (wrapper, text) => wrapper.findAll('h2').some(candidate => candidate.text() === text);

    // SD-2408: an unpaid booking is not confirmed. It counts down to pay_by,
    // and the airline's deadline, days away, is never shown.
    it('is awaiting payment with the time left while unpaid, and never says confirmed', async () => {
        const deadline = soon(2, 'days');
        const wrapper = await bookingPage(order({pay_by: soon(9, 'minutes'), confirmation: {last_ticketing_at: deadline}}));

        expect(payLink(wrapper)?.text()).toBe('Pay AUD 280.00');
        expect(wrapper.find('[role="timer"]').text()).toMatch(/Time left to pay (9:00|8:59)/);
        expect(wrapper.text()).toContain('Pay within the time shown, or your seats are released.');
        expect(wrapper.text()).toContain('Awaiting payment');
        expect(wrapper.text()).not.toContain('Order Confirmed');
        expect(wrapper.text()).not.toContain('prepared for delivery');
        expect(wrapper.text()).not.toContain(moment(deadline).format('lll'));
    });

    // Backing out before paying is leaving: the time to pay gives the seats back.
    it('offers no cancelling while unpaid', async () => {
        const wrapper = await bookingPage(order());

        expect(heading(wrapper, 'Cancellation')).toBe(false);
        expect(wrapper.findAll('button').some(button => button.text() === 'See cancellation cost')).toBe(false);
    });

    it('offers no Pay and no Cancel while the airline has not answered', async () => {
        const wrapper = await bookingPage(order({state: 'CREATED', confirmation: null, cancellation: {can_cancel_now: false, quote: null, requested: null}}));

        expect(wrapper.text()).toContain('Waiting for the airline');
        expect(payLink(wrapper)).toBeUndefined();
        expect(heading(wrapper, 'Cancellation')).toBe(false);
    });

    const released = (overrides = {}) => order({
        state: 'CANCELLED',
        state_label: 'Order Cancelled',
        state_description: 'Your order has been cancelled.',
        pay_by: null,
        cancellation: {can_cancel_now: false, quote: null, requested: null},
        ...overrides,
    });

    const findAFlight = wrapper => wrapper.findAll('a').find(link => link.text() === 'Find a flight');

    it('says the seats were released once pay_by has passed, and offers no Pay', async () => {
        const wrapper = await bookingPage(order({pay_by: soon(-1, 'minute')}));

        expect(wrapper.text()).toContain('Your seats were released because the payment did not arrive in time.');
        expect(wrapper.text()).toContain('Seats released');
        expect(findAFlight(wrapper)?.attributes('href')).toBe('/travel/flights');
        expect(payLink(wrapper)).toBeUndefined();
        expect(wrapper.find('[role="timer"]').exists()).toBe(false);
    });

    // Nothing was paid, so nothing comes back: no cancellation block, no refund.
    it('says the seats were released once the platform gave them back, with no refund', async () => {
        const wrapper = await bookingPage(released());

        expect(wrapper.text()).toContain('Your seats were released because the payment did not arrive in time.');
        expect(heading(wrapper, 'Cancellation')).toBe(false);
        expect(wrapper.text()).not.toMatch(/refund/i);
    });

    // Seats given back were never paid for and will not be (walked on a staging
    // installation, 21 Dec: a released booking's price read "What you're paying for").
    it('heads the price of released seats as a price, not as something being paid for', async () => {
        expect(heading(await bookingPage(released()), 'Price')).toBe(true);
        expect(heading(await bookingPage(order({pay_by: soon(-1, 'minute')})), 'Price')).toBe(true);
        expect(heading(await bookingPage(order()), "What you're paying for")).toBe(true);
        expect(heading(await bookingPage(order({is_paid: true, pay_by: null})), 'What you paid for')).toBe(true);
    });

    it('reads the order again when the time to pay runs out, and shows what happened', async () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']});
        let reads = 0;
        const held = order({pay_by: new Date(Date.now() + 3000).toISOString()});
        const wrapper = await bookingPage(held, {[`${BASE}/order/order-1`]: () => (++reads === 1 ? held : released())});

        expect(wrapper.text()).toContain('Awaiting payment');

        await vi.advanceTimersByTimeAsync(4000);
        await flushPromises();

        expect(reads).toBeGreaterThanOrEqual(2);
        expect(wrapper.text()).toContain('Your seats were released because the payment did not arrive in time.');
    });

    // A payment that settled just in time keeps the seats.
    it('keeps reading after the time runs out until the order says paid', async () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']});
        let reads = 0;
        const held = order({pay_by: new Date(Date.now() + 1000).toISOString()});
        const paid = order({is_paid: true, pay_by: null});
        const wrapper = await bookingPage(held, {[`${BASE}/order/order-1`]: () => (++reads < 3 ? held : paid)});

        await vi.advanceTimersByTimeAsync(2000);
        await flushPromises();
        expect(wrapper.text()).toContain('Your seats were released because the payment did not arrive in time.');

        await vi.advanceTimersByTimeAsync(5000);
        await flushPromises();

        expect(reads).toBe(3);
        expect(wrapper.text()).toContain('Paid. Tickets on the way');
        expect(wrapper.text()).not.toContain('Your seats were released');
    });

    // SD-2375: the api sends the airline reference only once the booking is
    // paid. Before that the customer has our own reference and nothing called
    // an airline reference.
    it('shows our own reference and no airline reference before payment', async () => {
        const wrapper = await bookingPage(order());

        expect(wrapper.text()).toContain('VO-1');
        expect(wrapper.text()).not.toContain('Airline reference');
    });

    it('shows the airline reference once paid', async () => {
        const wrapper = await bookingPage(order({
            is_paid: true,
            pay_by: null,
            flight: {record_locator: 'WRWVCJ', route: 'SYD to SIN', departs_at: '2027-03-10T22:00:00+00:00', travellers: 1},
        }));

        expect(wrapper.text()).toContain('Airline reference WRWVCJ');
    });

    it('says the booking could not be completed when it failed', async () => {
        const wrapper = await bookingPage(order({state: 'FAILED', state_label: 'Order Unsuccessful', pay_by: null, confirmation: null, cancellation: null}));

        expect(wrapper.text()).toContain('We could not complete this booking');
        expect(wrapper.text()).toContain('Anything you paid is refunded in full.');
        expect(wrapper.text()).not.toMatch(/weren't held/);
    });

    it('says tickets are being issued once paid, and does not say the customer is flying', async () => {
        const wrapper = await bookingPage(order({is_paid: true, pay_by: null}));

        expect(wrapper.text()).toContain('Your tickets are being issued');
        // The api's words are for goods.
        expect(wrapper.text()).not.toContain('prepared for delivery');
        expect(wrapper.find('[role="timer"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain("You're flying");
        expect(payLink(wrapper)).toBeUndefined();
    });

    // Nothing is pushed when tickets are issued.
    it('reads the order again while tickets are being issued', async () => {
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']});
        await bookingPage(order({is_paid: true}));
        expect(axios.get).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(utils.FLIGHT_ORDER_POLL_MS);
        await flushPromises();

        expect(axios.get).toHaveBeenCalledTimes(2);
    });

    it('shows the ticket numbers once ticketed', async () => {
        const wrapper = await bookingPage(order({state: 'FULFILLED', state_label: 'Ticketed', is_paid: true, is_ticketed: true, ticketed_at: soon(-1, 'hour'), tickets: [{number: '1252315880276'}]}));

        expect(wrapper.text()).toContain("You're flying");
        expect(wrapper.text()).toContain('1252315880276');
    });

    // The api's route names a return trip "SYD to SYD": it takes both ends from
    // the last flight home. The page names it from the outbound's own airports.
    it('names a return trip by where it goes, not by the api route', async () => {
        const home = segment({
            departure: {iata_code: 'MEL', terminal: '3', at: '2027-03-17T19:30:00'},
            arrival: {iata_code: 'SYD', terminal: '2', at: '2027-03-17T20:55:00'},
            flight_number: 'QF2',
        });
        const out = segment({arrival: {iata_code: 'MEL', terminal: '3', at: '2027-03-10T23:35:00'}});
        const wrapper = await bookingPage(order({
            flight: {record_locator: 'WRWVCJ', route: 'SYD to SYD', departs_at: '2027-03-10T22:00:00+00:00', travellers: 1},
            itineraries: [itinerary({segments: [out]}), itinerary({segments: [home]})],
        }));

        expect(wrapper.find('h1').text()).toBe('SYD to MEL');
    });

    it('falls back to the api route when the order carries no flights', async () => {
        const wrapper = await bookingPage(order({itineraries: []}));

        expect(wrapper.find('h1').text()).toBe('SYD to SIN');
    });

    it('shows a flight time as the airline wrote it', async () => {
        const wrapper = await bookingPage(order());

        expect(wrapper.text()).toContain('22:00');
        expect(wrapper.text()).toContain('04:30');
    });

    // No email is sent for a disruption, so this page is the only place the
    // customer hears of it.
    it.each([
        [false, 'The airline changed your flights'],
        [true, 'Your journey no longer works as booked'],
    ])('reads a disruption with journey_is_broken %s as "%s"', async (broken, title) => {
        const wrapper = await bookingPage(order());

        listeners['client-service-order.order-1:.flight.disrupted']({
            order_id: 'order-1', reference: 'VO-1', summary: 'QF1 now leaves at 23:15.', journey_is_broken: broken,
            changes: [{change: 'RESCHEDULED', change_label: 'Rescheduled', route: 'SYD to SIN', summary: 'Leaves 75 minutes later', sold: {}, current: {}}],
            noticed_at: soon(0, 'minutes'),
        });
        await flushPromises();

        expect(wrapper.find('[role="alert"]').text()).toContain(title);
        expect(wrapper.find('[role="alert"]').text()).toContain('QF1 now leaves at 23:15.');
    });

    it('leaves the order channel when the page closes', async () => {
        const wrapper = await bookingPage(order());

        wrapper.unmount();
        mounted = mounted.filter(candidate => candidate !== wrapper);

        expect(globalThis.Echo.leave).toHaveBeenCalledWith('client-service-order.order-1');
    });

    describe('cancelling it', () => {
        const ask = async (wrapper) => {
            await wrapper.findAll('button').find(button => button.text() === 'See cancellation cost').trigger('click');
            await flushPromises();
        };

        // Cancelling is offered on a paid booking only (SD-2408).
        const paid = (overrides = {}) => order({is_paid: true, pay_by: null, ...overrides});

        it('shows the reason and no money when the answer is no', async () => {
            const wrapper = await bookingPage(paid(), {
                [`${BASE}/order/order-1/cancellation`]: {can_be_cancelled: false, reason: 'The journey has started.'},
            });

            await ask(wrapper);

            expect(wrapper.text()).toContain('The journey has started.');
            expect(wrapper.text()).not.toContain('Cancellation charge');
            expect(axios.post).not.toHaveBeenCalled();
        });

        it('calls a price an estimate once tickets exist', async () => {
            const wrapper = await bookingPage(order({is_paid: true}), {
                [`${BASE}/order/order-1/cancellation`]: {can_be_cancelled: true, is_final: false, is_free: false, is_inside_free_window: false, ...money('costs_now', 5000), ...money('refund_now', 20000)},
            });

            await ask(wrapper);

            expect(wrapper.text()).toContain('Estimated cancellation charge');
            expect(wrapper.text()).toContain('AUD 50.00');
            expect(wrapper.text()).toContain('AUD 200.00');
        });

        it('never reads as cancelled while a person is settling it', async () => {
            const wrapper = await bookingPage(paid(), {
                [`${BASE}/order/order-1/cancellation`]: {can_be_cancelled: true, is_final: true, is_free: false, is_inside_free_window: false, ...money('costs_now', 5000), ...money('refund_now', 20000)},
            });
            axios.post.mockResolvedValueOnce({status: 200, data: {
                state: 'REQUESTED', state_label: 'Requested', is_cancelled: false, awaiting_agent: true,
                order: {id: 'order-1', state: 'CONFIRMED'}, ...money('charged', 0), ...money('refund_owed', 0),
            }});

            await ask(wrapper);
            await wrapper.findAll('button').find(button => button.text() === 'Yes, cancel these flights').trigger('click');
            await flushPromises();

            expect(axios.post).toHaveBeenCalledWith(`${BASE}/order/order-1/cancellation`);
            expect(wrapper.text()).toContain('Cancellation in progress');
            expect(wrapper.text()).not.toContain('These seats have been released.');
        });

        // refund_owed is owed, not sent.
        // SD-2375: once tickets exist a person arranges the void or refund,
        // which can take days. The tickets stay valid, and nothing is owed yet.
        it('says a ticketed booking\'s cancellation is with a person, and shows no refund', async () => {
            const wrapper = await bookingPage(order({
                state: 'FULFILLED',
                is_paid: true,
                is_ticketed: true,
                pay_by: null,
                tickets: [{number: '1252315880276'}],
                cancellation: {can_cancel_now: false, quote: null, requested: {state: 'REQUESTED', state_label: 'Requested', is_cancelled: false, requested_at: soon(-1, 'hour'), refund_sent: false, ...money('charged', 0), ...money('refund_owed', 23456)}},
            }));

            expect(wrapper.text()).toContain('We have your cancellation request. Your tickets are still valid until we confirm it, and we will tell you what comes back.');
            expect(wrapper.text()).not.toContain('Refund owed to you');
            expect(wrapper.text()).not.toContain('AUD 234.56');
        });

        it('says what is owed once cancelled, and never that it was refunded', async () => {
            const wrapper = await bookingPage(order({
                state: 'CANCELLED',
                state_label: 'Cancelled',
                is_paid: true,
                cancellation: {can_cancel_now: false, quote: null, requested: {state: 'ACCEPTED', state_label: 'Accepted', is_cancelled: true, requested_at: soon(-1, 'hour'), refund_sent: false, ...money('charged', 5000), ...money('refund_owed', 20000)}},
            }));

            expect(wrapper.text()).toContain('These seats have been released.');
            expect(wrapper.text()).toContain('Refund owed to you');
            expect(wrapper.text()).toContain('Your refund is being processed.');
            expect(wrapper.text()).not.toContain('Your refund has been sent.');
        });

        // Bookings cancelled unpaid before SD-2408 still carry the customer's
        // request, so the block still says what became of them. The api then
        // answered the whole price as refund_owed (a staging installation, 17 Dec).
        describe('when nothing was paid', () => {
            const cancellation = wrapper => wrapper.findAll('section').find(section => section.find('h2').exists() && section.find('h2').text() === 'Cancellation');

            it('says nothing was paid once cancelled, and nothing of a refund', async () => {
                const wrapper = await bookingPage(order({
                    state: 'CANCELLED',
                    state_label: 'Cancelled',
                    cancellation: {can_cancel_now: false, quote: null, requested: {state: 'ACCEPTED', state_label: 'Accepted', is_cancelled: true, requested_at: soon(-1, 'hour'), refund_sent: false, ...money('charged', 0), ...money('refund_owed', 28000)}},
                }));
                const text = cancellation(wrapper).text();

                expect(text).toContain('These seats have been released.');
                expect(text).toContain('AUD 0.00');
                expect(text).toContain("Nothing has been paid for this booking, so there's nothing to refund.");
                expect(text).not.toContain('Refund owed to you');
                expect(text).not.toContain('Your refund is being processed.');
                expect(text).not.toContain('AUD 280.00');
            });
        });
    });
});

// --- Paying, and the list ---------------------------------------------------

// SD-2408: the time to pay is on screen wherever the customer pays, and after
// they say they have, until the order reads paid.
describe('paying for a flight', () => {
    const PAYID = {id: 'pm-payid', code: 'PAYID', title: 'PayID', description: null, providers: [{id: 'pp-1', code: 'MONOOVA', title: 'Monoova'}]};

    async function screen(component, data, {path = `/travel/flights/booking/${data.id}/pay`} = {}) {
        answerGets({
            [`${BASE}/order/${data.id}`]: data,
            [`${BASE}/payment-methods`]: {data: [PAYID]},
        });

        const router = await routerAt(path);
        const wrapper = keep(mount(component, {props: {orderId: data.id, product: PRODUCT.FLIGHTS}, global: {plugins: [router], stubs: LAYOUT}}));
        await flushPromises();

        return wrapper;
    }

    // The deposit account's own words, written by the installation for money
    // transfers, where a day is true.
    const INSTRUCTION = 'Transfer to the PayID below. It may take up to 24 hours, depending on your bank.';
    const WAIT = 'Thank you for payment. We will process the transfer as soon as we receive the money. It may take up to 24 hours.';

    const waitingPayId = () => order({payments: [{
        id: 'pay-1', state: 'PENDING', state_label: 'Pending', ...money('amount', 28000), method: 'PayID',
        client_payment_account: {
            id: 'account-1',
            institution_name: 'Monoova',
            instruction_text: INSTRUCTION,
            payment_reference: 'REF-TEST',
            wait_time_message: WAIT,
            attributes: [{label: 'Pay ID', value: 'payid@example.test'}],
        },
    }]});

    // SD-2408 handout, 23 Dec: on a flight the seats go back minutes after
    // pay_by, so "up to 24 hours" says the opposite of the countdown.
    it('leaves the account\'s own instructions off a flight payment, and keeps the countdown', async () => {
        const wrapper = await screen(PaymentView, waitingPayId());

        expect(wrapper.text()).toContain('Complete your payment');
        expect(wrapper.text()).not.toContain(INSTRUCTION);
        expect(wrapper.find('[role="timer"]').exists()).toBe(true);
    });

    it('says the page moves on by itself after "I\'ve made payment", not the account\'s wait', async () => {
        const wrapper = await screen(PaymentStatusView, waitingPayId(), {path: '/travel/flights/booking/order-1/payment?sent=1'});

        expect(wrapper.text()).not.toContain(WAIT);
        expect(wrapper.text()).toContain("This updates on its own once your payment settles. You don't need to do anything.");
    });

    it('counts down to pay_by above the methods, and never says the seats are held', async () => {
        const wrapper = await screen(PaymentView, order({pay_by: soon(5, 'minutes')}));

        expect(wrapper.find('[role="timer"]').text()).toMatch(/Time left to pay (5:00|4:59)/);
        expect(wrapper.text()).toContain('Pay within the time shown, or your seats are released.');
        expect(wrapper.text()).not.toMatch(/seats are held|pay now to keep/i);
        expect(wrapper.find('input[name="payment-method"]').exists()).toBe(true);
    });

    it('shows the seats released, not the methods, once pay_by has passed', async () => {
        const wrapper = await screen(PaymentView, order({pay_by: soon(-1, 'minute')}));

        expect(wrapper.text()).toContain('Your seats were released because the payment did not arrive in time.');
        expect(wrapper.find('input[name="payment-method"]').exists()).toBe(false);
        expect(wrapper.find('[role="timer"]').exists()).toBe(false);
    });

    it('sends the customer to search again when the api says the seats are gone', async () => {
        const wrapper = await screen(PaymentView, order());
        axios.post.mockRejectedValueOnce(rejection(409, {type: 'booking_no_longer_held', message: 'These seats are no longer held.'}));

        await wrapper.find('input[name="payment-method"]').setValue(true);
        await wrapper.findAll('button').find(button => button.text().startsWith('Pay ')).trigger('click');
        await flushPromises();

        expect(wrapper.text()).toContain('These seats are no longer held.');
        expect(wrapper.findAll('a').find(link => link.text() === 'Find a flight')?.attributes('href')).toBe('/travel/flights');
    });

    // "I've made payment" records nothing and stops no clock.
    it('keeps the time left on screen after the customer says they have paid', async () => {
        const waiting = order({payments: [{id: 'pay-1', state: 'PENDING', state_label: 'Pending', ...money('amount', 28000), method: 'PayID'}]});
        const wrapper = await screen(PaymentStatusView, waiting, {path: '/travel/flights/booking/order-1/payment?sent=1'});

        expect(wrapper.find('[role="timer"]').exists()).toBe(true);
        expect(wrapper.text()).toContain('Pay within the time shown, or your seats are released.');
    });

    // The payment waiting on released seats is cancelled with them, which is
    // not a payment that failed.
    it('says the seats were released, not that the payment failed', async () => {
        const gone = order({
            state: 'CANCELLED',
            pay_by: null,
            cancellation: {can_cancel_now: false, quote: null, requested: null},
            payments: [{id: 'pay-1', state: 'CANCELLED', state_label: 'Cancelled', ...money('amount', 28000), method: 'PayID'}],
        });
        const wrapper = await screen(PaymentStatusView, gone, {path: '/travel/flights/booking/order-1/payment?sent=1'});

        expect(wrapper.text()).toContain('Your seats were released because the payment did not arrive in time.');
        expect(wrapper.text()).not.toMatch(/didn't go through|try paying again/i);
    });

    it('shows no clock once paid', async () => {
        const paid = order({is_paid: true, pay_by: null, payments: [{id: 'pay-1', state: 'CAPTURED', state_label: 'Captured', ...money('amount', 28000), method: 'PayID'}]});
        const wrapper = await screen(PaymentStatusView, paid, {path: '/travel/flights/booking/order-1/payment'});

        expect(wrapper.find('[role="timer"]').exists()).toBe(false);
    });
});

describe('a flight booking on the list', () => {
    // A list row carries no pay_by and no confirmation.
    const row = (overrides = {}) => {
        const {pay_by: payBy, confirmation, itineraries, ...rest} = order(overrides);

        return FlightOrder.getInstance({...rest, cancellation: overrides.cancellation ?? null});
    };

    async function card(data) {
        const router = await routerAt('/travel/flights/bookings');

        return keep(mount(FlightOrderCard, {props: {order: data}, global: {plugins: [router]}}));
    }

    it('reads awaiting payment while unpaid, not confirmed', async () => {
        const wrapper = await card(row());

        expect(wrapper.text()).toContain('Awaiting payment');
        expect(wrapper.text()).not.toContain('Order Confirmed');
        expect(wrapper.text()).not.toContain('prepared for delivery');
    });

    it('says tickets are being issued once paid', async () => {
        const wrapper = await card(row({is_paid: true}));

        expect(wrapper.text()).toContain('Order Confirmed');
        expect(wrapper.text()).toContain('Your tickets are being issued.');
        expect(wrapper.text()).not.toContain('prepared for delivery');
    });
});
