import {afterEach, describe, expect, it} from "vitest";
import {mount} from "@vue/test-utils";
import {h} from "vue";
import moment from "moment";
import {fixture} from "./fixtures.js";

// SD-2450: open a result to see its flights. Each card on the flight results
// has a "Flight details" button that opens, under the card, every flight's
// times, airports and terminals, number, airline, aircraft and cabin, the time
// on the ground between them with a "Change of terminal" tag where the next
// flight leaves from another terminal, and then the fare from SD-2438.
//
// The flights are drawn by one partial, FlightSegments, which the review and
// the booking already used under the route line, so all three say the same.
//
// Also here: the route line says "1 stop via OOL" as one catalogue message, so
// the space between the two is the catalogue's and not the template's (a
// space written at the start of a v-if template is dropped by Vue's
// whitespace handling, which is how the line came to read "1 stopvia OOL"
// elsewhere). The tests read the text as it renders.
//
// Driven by the real SYD-MEL search captured from a staging installation on
// 23 Dec 2026 (tests/fixtures/README.md), whose one-stop fares cover three
// kinds of connection: VA515 + VA734 via OOL (lands at terminal 1, leaves from
// terminal 1), JQ416 + JQ451 via OOL (D to D) and VA658 + VA284 via CBR (no
// terminals at all). None changes terminal and none is flown by another
// airline, so those, a return trip and two stops are written by hand below
// in the same shapes.
//
// What it cannot judge: jsdom has no layout, so how the panel sits under the
// card on a phone and on a laptop, and the chevron turning, have to be looked
// at on staging.
const {default: FlightOffer} = await import('@/models/travel/flights/flight_offer.js');
const {default: FlightSearch} = await import('@/models/travel/flights/flight_search.js');
const {default: FlightQuote} = await import('@/models/travel/flights/flight_quote.js');
const {default: FlightItinerary} = await import('@/views/Travel/Flights/Partials/FlightItinerary.vue');
const {default: FlightSegments} = await import('@/views/Travel/Flights/Partials/FlightSegments.vue');
const {default: FlightDetails} = await import('@/views/Travel/Flights/Partials/FlightDetails.vue');
const {default: FlightOfferCard} = await import('@/views/Travel/Flights/Partials/FlightOfferCard.vue');
const {default: FlightFareSummary} = await import('@/views/Travel/Flights/Partials/FlightFareSummary.vue');
const {default: FareOptions} = await import('@/views/Travel/Flights/Partials/FareOptions.vue');

// --- The captures ----------------------------------------------------------

const SEARCH = () => fixture('flights-search-syd-mel');
const VA = () => fixture('flights-branded-fares-va-one-stop');

const QF_NON_STOP = '01a2a43b-e13a-732e-97b9-519cc8dad5b0';
const VA_VIA_OOL = '01a2a43b-e171-72d1-8470-263e3043a232';
const JQ_VIA_OOL = '01a2a43b-e177-720a-9c6a-245b2fb7fc7d';
const VA_VIA_CBR = '01a2a43b-e1a5-702e-b2d1-1a4fcea5e058';

const searchOffers = () => FlightSearch.getInstance(SEARCH()).offers;
const searchOffer = id => searchOffers().find(offer => offer.id === id);

// --- Hand-written flights, in the api's shapes ------------------------------

const segment = (overrides = {}) => ({
    departure: {iata_code: 'SYD', terminal: '1', at: '2027-03-10T22:00:00'},
    arrival: {iata_code: 'SIN', terminal: '1', at: '2027-03-11T04:30:00'},
    carrier: {code: 'QF', name: 'Qantas Airways'},
    operating_carrier: null,
    flight_number: 'QF1',
    aircraft: {code: '388', name: 'Airbus A380-800'},
    duration: 'PT8H30M',
    cabin: 'ECONOMY',
    ...overrides,
});

// SYD to LHR via SIN, out and back. Out: lands at SIN terminal 1 and leaves
// from terminal 3 on a QF flight Emirates flies. Back: the same terminal both
// ways, written in two cases.
const RETURN_TRIP = () => FlightOffer.getInstance({
    id: 'return-trip',
    itineraries: [
        {
            duration: 'PT23H35M',
            stops: 1,
            segments: [
                segment(),
                segment({
                    departure: {iata_code: 'SIN', terminal: '3', at: '2027-03-11T06:15:00'},
                    arrival: {iata_code: 'LHR', terminal: '4', at: '2027-03-11T12:35:00'},
                    operating_carrier: {code: 'EK', name: 'Emirates'},
                    flight_number: 'QF8401',
                    aircraft: {code: '77W', name: 'Boeing 777-300ER'},
                    duration: 'PT14H20M',
                }),
            ],
        },
        {
            duration: 'PT22H15M',
            stops: 1,
            segments: [
                segment({
                    departure: {iata_code: 'LHR', terminal: '3', at: '2027-03-20T21:15:00'},
                    arrival: {iata_code: 'SIN', terminal: 'd', at: '2027-03-21T17:20:00'},
                    flight_number: 'QF2',
                }),
                segment({
                    departure: {iata_code: 'SIN', terminal: 'D', at: '2027-03-21T19:40:00'},
                    arrival: {iata_code: 'SYD', terminal: '1', at: '2027-03-22T06:30:00'},
                    flight_number: 'QF82',
                }),
            ],
        },
    ],
    fare: {name: 'Saver', cabin: 'ECONOMY', checked_bags: {pieces: 1}, refund: 'NOT_STATED', change: 'NOT_STATED', varies_by_flight: false},
});

const oneWay = (segments, duration = 'PT20H') => FlightOffer.getInstance({
    id: 'one-way',
    itineraries: [{duration, stops: segments.length - 1, segments}],
    fare: null,
});

// --- Mounting and reading --------------------------------------------------

let mounted = [];

const keep = (wrapper) => {
    mounted.push(wrapper);
    return wrapper;
};

afterEach(() => {
    mounted.forEach(wrapper => wrapper.unmount());
    mounted = [];
});

const card = offer => keep(mount(FlightOfferCard, {props: {offer}}));

const toggleOf = wrapper => wrapper.find('button[aria-controls]');

async function opened(offer) {
    const wrapper = card(offer);
    await toggleOf(wrapper).trigger('click');

    return wrapper;
}

// Each flight as drawn: its heading line, its cabin and aircraft (the first
// two lines of its box), then the four <dd>s - departure time, departure
// airport, arrival time, arrival airport - and whatever is said under it
// about the change to the next.
const flightsIn = wrapper => wrapper.findComponent(FlightSegments).findAll('ol > li').map((item) => {
    const [flight, about] = item.findAll('p');

    return {
        flight: flight.text(),
        about: about.text(),
        ends: item.findAll('dd').map(dd => dd.text()),
        text: item.text(),
    };
});

// --- The route line ----------------------------------------------------------

describe('the stops on a route line', () => {
    const route = itinerary => keep(mount(FlightItinerary, {props: {itinerary}}));

    // The middle of the route line: the duration above the line, the stops
    // under it.
    const middleOf = wrapper => wrapper.find('div.flex-1').findAll('p').map(line => line.text());
    const stopsOf = wrapper => wrapper.find('div.flex-1 > p:last-child');

    // A result card and the fare options panel draw the same route line, and
    // both must read right.
    const PLACES = [
        ['on the results', offer => card(offer)],
        ['above the fare options', offer => keep(mount(FareOptions, {props: {offer, fares: [], busyId: null}}))],
    ];

    it.each(PLACES)('reads "1 stop via OOL" %s', (where, draw) => {
        const text = draw(searchOffer(VA_VIA_OOL)).text();

        expect(text).toContain('1 stop via OOL');
        expect(text).not.toMatch(/stops?via/);
    });

    // The airports keep their quieter weight beside the stops.
    it('keeps the airports quieter than the stops on the results', () => {
        const stops = stopsOf(route(searchOffer(VA_VIA_OOL).outbound));

        expect(stops.text()).toBe('1 stop via OOL');
        expect(stops.find('span.font-normal').text()).toBe('via OOL');
    });

    it('puts the duration above the stops on every captured route', () => {
        expect(middleOf(route(searchOffer(VA_VIA_OOL).outbound))).toEqual(['4h 30m', '1 stop via OOL']);
        expect(middleOf(route(searchOffer(JQ_VIA_OOL).outbound))).toEqual(['5h 10m', '1 stop via OOL']);
        expect(middleOf(route(searchOffer(VA_VIA_CBR).outbound))).toEqual(['3h 20m', '1 stop via CBR']);
        expect(middleOf(route(searchOffer(QF_NON_STOP).outbound))).toEqual(['1h 35m', 'Direct']);
    });

    it.each(PLACES)('names every airport changed at, %s', (where, draw) => {
        const twoStops = oneWay([
            segment({arrival: {iata_code: 'OOL', terminal: null, at: '2027-03-10T23:00:00'}}),
            segment({departure: {iata_code: 'OOL', terminal: null, at: '2027-03-11T00:00:00'}, arrival: {iata_code: 'CBR', terminal: null, at: '2027-03-11T01:30:00'}}),
            segment({departure: {iata_code: 'CBR', terminal: null, at: '2027-03-11T02:30:00'}, arrival: {iata_code: 'MEL', terminal: null, at: '2027-03-11T03:30:00'}}),
        ]);
        const text = draw(twoStops).text();

        expect(text).toContain('2 stops via OOL, CBR');
        expect(text).not.toMatch(/stops?via/);
    });

    it('says nothing of via on a direct flight', () => {
        for (const [, draw] of PLACES) {
            const text = draw(searchOffer(QF_NON_STOP)).text();

            expect(text).toContain('Direct');
            expect(text).not.toContain('via');
        }
    });

    // The panel above the fare options, and the card.
    it('reads right above the fare options and on a result card', () => {
        const options = keep(mount(FareOptions, {props: {offer: searchOffer(VA_VIA_OOL), fares: FlightOffer.getCollection(VA().fares), busyId: null}}));

        expect(middleOf(options.findComponent(FlightItinerary))).toEqual(['4h 30m', '1 stop via OOL']);
        expect(card(searchOffer(VA_VIA_OOL)).text()).toContain('1 stop via OOL');
    });
});

// --- The button --------------------------------------------------------------

describe('a result\'s flight details button', () => {
    it('is closed at first, and names the panel it opens', () => {
        const wrapper = card(searchOffer(VA_VIA_OOL));
        const toggle = toggleOf(wrapper);
        const id = toggle.attributes('aria-controls');

        expect(toggle.text()).toContain('Flight details');
        expect(toggle.attributes('type')).toBe('button');
        expect(toggle.attributes('aria-expanded')).toBe('false');
        expect(id).toBeTruthy();
        // The panel is there, empty, so the button always names something.
        expect(wrapper.find(`[id="${id}"]`).exists()).toBe(true);
        expect(wrapper.find(`[id="${id}"]`).text()).toBe('');
        expect(wrapper.findComponent(FlightDetails).exists()).toBe(false);
    });

    it('opens the details in its panel, and closes them again', async () => {
        const wrapper = card(searchOffer(VA_VIA_OOL));
        const toggle = toggleOf(wrapper);
        const panel = () => wrapper.find(`[id="${toggle.attributes('aria-controls')}"]`);

        await toggle.trigger('click');

        expect(toggle.attributes('aria-expanded')).toBe('true');
        expect(panel().findComponent(FlightDetails).exists()).toBe(true);
        expect(panel().text()).toContain('VA515');

        await toggle.trigger('click');

        expect(toggle.attributes('aria-expanded')).toBe('false');
        expect(panel().text()).toBe('');
    });

    // Every card on the results names its own panel, and opening one opens
    // no other.
    it('names a panel of its own on every card', async () => {
        const offers = searchOffers();
        const wrapper = keep(mount({render: () => h('div', offers.map(offer => h(FlightOfferCard, {offer, key: offer.id})))}));
        const toggles = wrapper.findAll('button[aria-controls]');
        const ids = toggles.map(toggle => toggle.attributes('aria-controls'));

        expect(toggles).toHaveLength(offers.length);
        expect(new Set(ids).size).toBe(offers.length);
        ids.forEach(id => expect(wrapper.findAll(`[id="${id}"]`)).toHaveLength(1));

        await toggles[4].trigger('click');

        expect(toggles.map(toggle => toggle.attributes('aria-expanded'))).toEqual(['false', 'false', 'false', 'false', 'true', 'false', 'false']);
        expect(wrapper.findAllComponents(FlightDetails)).toHaveLength(1);
    });
});

// --- The flights, through the captures ----------------------------------------

describe('a result\'s flights, opened', () => {
    it('shows VA515 and VA734 via OOL: times, airports, terminals, numbers, airline, aircraft and cabin', async () => {
        const flights = flightsIn(await opened(searchOffer(VA_VIA_OOL)));

        expect(flights.map(({flight, about, ends}) => ({flight, about, ends}))).toEqual([
            {
                flight: 'Virgin Australia VA515',
                about: 'Economy · Boeing 737-800 (Winglets)',
                ends: ['Wed, 24 Feb, 10:20', 'SYD · Terminal 2', 'Wed, 24 Feb, 10:40', 'OOL · Terminal 1'],
            },
            {
                flight: 'Virgin Australia VA734',
                about: 'Economy · Boeing 737-800 (Winglets)',
                ends: ['Wed, 24 Feb, 11:30', 'OOL · Terminal 1', 'Wed, 24 Feb, 14:50', 'MEL · Terminal 3'],
            },
        ]);
    });

    // The review's own words for a connection, not new ones.
    it('says where the plane changes and for how long, in the review\'s words', async () => {
        const flights = flightsIn(await opened(searchOffer(VA_VIA_OOL)));

        expect(flights[0].text).toContain('Change planes at OOL, 0h 50m on the ground');
        expect(flights[1].text).not.toContain('Change planes');
    });

    it('tags no change of terminal where both flights use terminal 1 at OOL', async () => {
        expect((await opened(searchOffer(VA_VIA_OOL))).text()).not.toContain('Change of terminal');
    });

    it('tags no change of terminal where both flights use terminal D at OOL', async () => {
        const wrapper = await opened(searchOffer(JQ_VIA_OOL));
        const flights = flightsIn(wrapper);

        expect(flights[0].ends[3]).toBe('OOL · Terminal D');
        expect(flights[1].ends[1]).toBe('OOL · Terminal D');
        expect(flights[0].text).toContain('Change planes at OOL, 1h 35m on the ground');
        expect(wrapper.text()).not.toContain('Change of terminal');
    });

    it('says no terminal where the airline named none, and tags no change', async () => {
        const wrapper = await opened(searchOffer(VA_VIA_CBR));
        const flights = flightsIn(wrapper);

        expect(flights.map(({flight, about, ends}) => ({flight, about, ends}))).toEqual([
            {
                flight: 'Virgin Australia VA658',
                about: 'Economy · Saab Sf340A/340B',
                ends: ['Wed, 24 Feb, 16:50', 'SYD · Terminal 2', 'Wed, 24 Feb, 17:50', 'CBR'],
            },
            {
                flight: 'Virgin Australia VA284',
                about: 'Economy · Boeing 737 Max 8',
                ends: ['Wed, 24 Feb, 18:55', 'CBR', 'Wed, 24 Feb, 20:10', 'MEL · Terminal 3'],
            },
        ]);
        expect(flights[0].text).toContain('Change planes at CBR, 1h 5m on the ground');
        expect(wrapper.text()).not.toContain('Terminal null');
        expect(wrapper.text()).not.toContain('Change of terminal');
    });

    it('shows a non-stop fare\'s one flight with nothing about a change', async () => {
        const wrapper = await opened(searchOffer(QF_NON_STOP));
        const flights = flightsIn(wrapper);

        expect(flights).toHaveLength(1);
        expect(flights[0].flight).toBe('Qantas Airways QF439');
        expect(flights[0].ends).toEqual(['Wed, 24 Feb, 11:45', 'SYD · Terminal 3', 'Wed, 24 Feb, 13:20', 'MEL · Terminal 1']);
        expect(wrapper.text()).not.toContain('Change planes');
    });
});

// --- The flights, written by hand -----------------------------------------------

describe('a result\'s flights the captures do not have', () => {
    it('tags a change of terminal at the connection where it happens, and only there', async () => {
        const wrapper = await opened(RETURN_TRIP());
        const segments = wrapper.findAllComponents(FlightSegments);
        const out = flightsIn(segments[0]);

        expect(out[0].ends[3]).toBe('SIN · Terminal 1');
        expect(out[1].ends[1]).toBe('SIN · Terminal 3');
        expect(out[0].text).toContain('Change planes at SIN, 1h 45m on the ground');
        expect(out[0].text).toContain('Change of terminal');
        expect(out[1].text).not.toContain('Change of terminal');
        // Back: terminal d and terminal D are one terminal.
        expect(segments[1].text()).not.toContain('Change of terminal');
        expect(wrapper.findAll('span').filter(span => span.text() === 'Change of terminal')).toHaveLength(1);
    });

    it('says who flies a flight when another airline does', async () => {
        const out = flightsIn((await opened(RETURN_TRIP())).findAllComponents(FlightSegments)[0]);

        expect(out[0].text).not.toContain('Operated by');
        expect(out[1].flight).toBe('Qantas Airways QF8401');
        expect(out[1].text).toContain('Operated by Emirates');
    });

    // The small headings in the panel, in order: a direction's, then the fare's.
    it('heads each direction of a return trip, and a one-way trip not at all', async () => {
        const back = await opened(RETURN_TRIP());
        const labels = back.findComponent(FlightDetails).findAll('p.uppercase').map(label => label.text());

        expect(labels).toEqual(['Outbound', 'Return', 'Fare']);
        expect(back.findAllComponents(FlightSegments)).toHaveLength(2);

        const single = await opened(searchOffer(VA_VIA_OOL));
        expect(single.findComponent(FlightDetails).findAll('p.uppercase').map(label => label.text())).toEqual(['Fare']);
    });

    // Either side: the leaving terminal unknown, or the landing one.
    it('tags no change where the terminal is known on one side only', async () => {
        const leavingUnknown = await opened(oneWay([
            segment(),
            segment({departure: {iata_code: 'SIN', terminal: null, at: '2027-03-11T06:15:00'}, arrival: {iata_code: 'LHR', terminal: '4', at: '2027-03-11T12:35:00'}}),
        ]));

        expect(leavingUnknown.text()).toContain('Change planes at SIN');
        expect(leavingUnknown.text()).not.toContain('Change of terminal');

        const landingUnknown = await opened(oneWay([
            segment({arrival: {iata_code: 'SIN', terminal: null, at: '2027-03-11T04:30:00'}}),
            segment({departure: {iata_code: 'SIN', terminal: '3', at: '2027-03-11T06:15:00'}, arrival: {iata_code: 'LHR', terminal: '4', at: '2027-03-11T12:35:00'}}),
        ]));

        expect(landingUnknown.text()).toContain('Change planes at SIN');
        expect(landingUnknown.text()).not.toContain('Change of terminal');
    });

    // The shape the airline sends on a quote: the captured VA quote lands at
    // OOL with no terminal and leaves OOL from terminal 1, as the review
    // draws it.
    it('tags no change on the captured quote, which names no landing terminal at OOL', () => {
        const [out] = FlightQuote.getInstance(fixture('flights-quote-va-fl')).itineraries;
        const wrapper = keep(mount(FlightSegments, {props: {itinerary: out}}));
        const flights = flightsIn(wrapper);

        expect(flights[0].ends[3]).toBe('OOL');
        expect(flights[1].ends[1]).toBe('OOL · Terminal 1');
        expect(flights[0].text).toContain('Change planes at OOL, 0h 50m on the ground');
        expect(wrapper.text()).not.toContain('Change of terminal');
    });

    // Landing at one airport and leaving from another is not a change of
    // terminal, whatever the terminals are called.
    it('tags no change of terminal between two airports', async () => {
        const wrapper = await opened(oneWay([
            segment({arrival: {iata_code: 'LHR', terminal: '4', at: '2027-03-11T04:30:00'}}),
            segment({departure: {iata_code: 'LGW', terminal: 'S', at: '2027-03-11T09:00:00'}, arrival: {iata_code: 'EDI', terminal: null, at: '2027-03-11T10:30:00'}}),
        ]));

        expect(wrapper.text()).not.toContain('Change of terminal');
    });

    // An offset stamped on a time is never applied: the airport's own clock
    // is shown as written, whatever zone the browser is in.
    it('shows each time as the airline wrote it, whatever offset is stamped on it', async () => {
        const out = flightsIn(await opened(oneWay([
            segment({
                departure: {iata_code: 'SYD', terminal: '1', at: '2027-03-10T22:00:00-05:00'},
                arrival: {iata_code: 'SIN', terminal: '1', at: '2027-03-11T04:30:00+00:00'},
            }),
        ])));

        expect(out[0].ends).toEqual(['Wed, 10 Mar, 22:00', 'SYD · Terminal 1', 'Thu, 11 Mar, 04:30', 'SIN · Terminal 1']);
    });

    it('says the change without a time when one cannot be read', async () => {
        const wrapper = await opened(oneWay([
            segment({arrival: {iata_code: 'SIN', terminal: '1', at: null}}),
            segment({departure: {iata_code: 'SIN', terminal: '1', at: '2027-03-11T06:15:00'}, arrival: {iata_code: 'LHR', terminal: '4', at: '2027-03-11T12:35:00'}}),
        ]));

        expect(wrapper.text()).toContain('Change planes at SIN');
        expect(wrapper.text()).not.toContain('on the ground');
    });
});

// The airports' own clocks, never the browser's. New York's clocks jump from
// 02:00 to 03:00 on 14 Mar 2027 and Sydney's go back from 03:00 to 02:00 on
// 4 Apr 2027, so a wait worked out in the browser's zone would read 30 minutes
// for 90 in the one and 5 hours for 4 in the other. The connection time filter
// reads the same wait the same way (groundMinutes in flight_filters), so a
// result's details never say a wait the filter does not judge it by.
describe('the time on the ground, wherever the browser is', () => {
    it.each([
        ['America/New_York', 'ADL', '2027-03-14T01:30:00', '2027-03-14T03:00:00', 30, '1h 30m'],
        ['Australia/Sydney', 'PER', '2027-04-04T01:30:00', '2027-04-04T05:30:00', 300, '4h 0m'],
    ])('is read off the airport\'s clock with the browser in %s', async (zone, airport, landed, leaves, trap, wait) => {
        const before = process.env.TZ;
        process.env.TZ = zone;

        try {
            // The trap is real in this zone, or the test proves nothing.
            expect(moment(leaves).diff(moment(landed), 'minutes')).toBe(trap);

            const wrapper = await opened(oneWay([
                segment({arrival: {iata_code: airport, terminal: null, at: landed}}),
                segment({departure: {iata_code: airport, terminal: null, at: leaves}, arrival: {iata_code: 'MEL', terminal: null, at: '2027-04-05T10:00:00'}}),
            ]));

            expect(flightsIn(wrapper)[0].text).toContain(`Change planes at ${airport}, ${wait} on the ground`);
        } finally {
            if (before === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = before;
            }
        }
    });
});

// --- The fare ----------------------------------------------------------------

describe('the fare in a result\'s flight details', () => {
    // The fare's name: the one line in a summary that breaks a long word to wrap.
    const titleOf = summary => summary.find('p.break-words').text();

    // A search offer's refund and change are NOT_STATED: the name and the bag,
    // and not a word about refunds or changes.
    it('says the fare\'s name and its bag, under the flights', async () => {
        const wrapper = await opened(searchOffer(VA_VIA_OOL));
        const summary = wrapper.findComponent(FlightDetails).findComponent(FlightFareSummary);

        expect(summary.find('p.uppercase').text()).toBe('Fare');
        expect(titleOf(summary)).toBe('Lite');
        // The icon beside a line is a Heroicon, an <svg> with no words in the
        // DOM, so the line's words are its one <span>.
        expect(summary.findAll('li').map(line => line.find('span').text())).toEqual(['No checked bag']);
        expect(summary.text()).not.toMatch(/refund|change/i);
    });

    // Every captured search fare names itself, so this is VA515's Lite with its
    // name and cabin taken off, which the handout allows: it is titled by its
    // flights' economy, as the review and the booking title one.
    it('takes its flights\' cabin for a fare that names neither itself nor a cabin', async () => {
        const answer = SEARCH();
        const raw = answer.offers.find(offer => offer.id === VA_VIA_OOL);
        raw.fare = {...raw.fare, name: null, cabin: null};
        const offer = FlightSearch.getInstance(answer).offers.find(found => found.id === VA_VIA_OOL);
        const summary = (await opened(offer)).findComponent(FlightDetails).findComponent(FlightFareSummary);

        expect(titleOf(summary)).toBe('Economy');
    });

    it('says the first-flight note where the flights are on different fares', async () => {
        const summary = (await opened(searchOffer(VA_VIA_CBR))).findComponent(FlightFareSummary);

        expect(titleOf(summary)).toBe('Choice');
        expect(summary.text()).toContain('1 checked bag');
        expect(summary.text()).toContain('Fare shown is for the first flight');
    });

    it('draws no fare for a flight from the schedule, which has none until quoted', async () => {
        const scheduled = FlightOffer.getScheduled(fixture('flights-search-syd-mel').offers[4].itineraries[0]);
        const wrapper = await opened(scheduled);

        expect(wrapper.findComponent(FlightDetails).exists()).toBe(true);
        expect(wrapper.findComponent(FlightFareSummary).exists()).toBe(false);
        expect(flightsIn(wrapper).map(flight => flight.flight)).toEqual(['Virgin Australia VA515', 'Virgin Australia VA734']);
    });
});

// --- One drawing for the flights --------------------------------------------------

describe('the flights, drawn once', () => {
    // The review and the booking list the flights under the route line with
    // the same partial, so the terminal tag and the connection read the same
    // there as on the results.
    it('is the partial the review and the booking draw under the route line', () => {
        const detailed = keep(mount(FlightItinerary, {props: {itinerary: RETURN_TRIP().outbound, detailed: true}}));

        expect(detailed.findComponent(FlightSegments).exists()).toBe(true);
        expect(detailed.text()).toContain('Change planes at SIN, 1h 45m on the ground');
        expect(detailed.text()).toContain('Change of terminal');

        const plain = keep(mount(FlightItinerary, {props: {itinerary: RETURN_TRIP().outbound}}));
        expect(plain.findComponent(FlightSegments).exists()).toBe(false);
    });
});
