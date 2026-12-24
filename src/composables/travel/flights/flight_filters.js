import moment from "moment";
import {getDuration, localTime} from '@/composables/travel/flights/flight_utils.js';

/**
 * SD-2450: a flight search narrowed and ordered in the browser, from the answer
 * already in memory. Nothing here asks the api anything.
 *
 * The filters and the sort ride on the url beside the search's own criteria,
 * exactly as the hotel filters, sort and page do (getFiltersQuery and the rest
 * in hotel_utils), so a refresh, the back button and a shared link all show
 * the results as they were left (ruling of 24 Dec 2026, "match hotels fully").
 * Only the criteria start a search: a filter or the sort changes the url and
 * is applied to the answer already here. A different search starts them
 * again; the same search asked again keeps them.
 *
 * Every figure is read the way the card shows it. Times are the airports' own
 * wall clocks as the airline wrote them (localTime in flight_utils), never
 * moved into the browser's zone; a price is compared in minor units and never
 * added up or divided.
 */

/**
 * The stop groups. An offer's stops are the most any of its directions makes,
 * so a return with one direct leg and one 1-stop leg is a 1-stop journey. Two
 * and more are one group, filed under 2.
 */
export const STOPS = Object.freeze({
    NON_STOP: 0,
    ONE: 1,
    TWO_OR_MORE: 2,
});

/**
 * Time of day by the airport's own clock: `from` is the first hour in the
 * band and `to` the first hour after it. `start` and `end` are what the
 * panel prints beside each band.
 */
export const TIME_BANDS = Object.freeze([
    {value: 'early', from: 0, to: 6, start: '00:00', end: '05:59'},
    {value: 'morning', from: 6, to: 12, start: '06:00', end: '11:59'},
    {value: 'afternoon', from: 12, to: 18, start: '12:00', end: '17:59'},
    {value: 'evening', from: 18, to: 24, start: '18:00', end: '23:59'},
]);

/**
 * Cheapest is the api's own order, cheapest first, so it is not a sort of its
 * own. A schedule has no prices, so it has no cheapest: its first order is the
 * earliest departure, which is how the airline lists it.
 */
export const SORT = Object.freeze({
    CHEAPEST: 'cheapest',
    FASTEST: 'fastest',
    EARLIEST: 'earliest',
    LATEST: 'latest',
});

/**
 * @param {boolean} isSchedule
 * @returns {string[]} The first is the default.
 */
export function getSortOptions(isSchedule) {
    return isSchedule
        ? [SORT.EARLIEST, SORT.FASTEST, SORT.LATEST]
        : [SORT.CHEAPEST, SORT.FASTEST, SORT.EARLIEST, SORT.LATEST];
}

/**
 * @param {boolean} isSchedule
 * @returns {string}
 */
export function getDefaultSort(isSchedule) {
    return getSortOptions(isSchedule)[0];
}

/**
 * Nothing chosen: every offer shows.
 *
 * @returns {{stops: number[], airlines: string[], departureTimes: string[], arrivalTimes: string[], maxDuration: number|null, maxConnection: number|null, connections: string[], maxPrice: number|null}}
 */
export function getFilters() {
    return {
        stops: [],
        // Marketing carrier codes.
        airlines: [],
        // TIME_BANDS values, for the outbound direction only.
        departureTimes: [],
        arrivalTimes: [],
        // Minutes. Null is no ceiling at all.
        maxDuration: null,
        maxConnection: null,
        // Airport codes.
        connections: [],
        // In minor units, like every other amount a search carries.
        maxPrice: null,
    };
}

/**
 * @param {object} filters
 * @returns {boolean}
 */
export function hasFilters(filters) {
    return filters.stops.length > 0
        || filters.airlines.length > 0
        || filters.departureTimes.length > 0
        || filters.arrivalTimes.length > 0
        || filters.maxDuration !== null
        || filters.maxConnection !== null
        || filters.connections.length > 0
        || filters.maxPrice !== null;
}

const WALL_CLOCK = ['YYYY-MM-DDTHH:mm:ss', 'YYYY-MM-DDTHH:mm'];

/**
 * A flight time as a wall clock: exactly what localTime() reads, held with no
 * zone at all (moment's UTC mode) so that no daylight-saving change in the
 * browser's own zone can move its hour or stretch a gap. Two of these are
 * subtracted only at one airport, where both are that airport's clock.
 *
 * @param {string|null} value
 * @returns {import('moment').Moment|null}
 */
function wallClock(value) {
    if (localTime(value) === null) {
        return null;
    }

    return moment.utc(value.slice(0, 19), WALL_CLOCK, true);
}

/**
 * @param {import('moment').Moment|null} time
 * @returns {string|null}
 */
function bandOf(time) {
    if (time === null) {
        return null;
    }

    return TIME_BANDS.find(band => time.hour() >= band.from && time.hour() < band.to)?.value ?? null;
}

/**
 * @param {string|null} value ISO 8601
 * @returns {number|null}
 */
function minutesOf(value) {
    const duration = getDuration(value);

    return duration ? duration.hours * 60 + duration.minutes : null;
}

/**
 * Minutes on the ground at one airport, from one flight's landing to the next
 * one's take-off. Both are that airport's wall clock, read with no zone at
 * all, so the wait is the one the airline wrote whatever zone the browser is
 * in. Null when either cannot be read, or the next does not leave after the
 * first lands.
 *
 * The connection time filter and each flight's details (FlightSegments) both
 * read a wait here, so the two never disagree.
 *
 * @param {string|null} landedAt
 * @param {string|null} leavesAt
 * @returns {number|null}
 */
export function groundMinutes(landedAt, leavesAt) {
    const landed = wallClock(landedAt);
    const leaves = wallClock(leavesAt);

    if (landed === null || leaves === null || !leaves.isAfter(landed)) {
        return null;
    }

    return leaves.diff(landed, 'minutes');
}

/**
 * The longest of some figures, any of which may not be readable (null).
 * `atLeast` is the longest of those read, which the whole is at least, and
 * null when none can be read. `exactly` is the same figure when every one was
 * read, and null when any was not.
 *
 * @param {(number|null)[]} figures
 * @returns {{atLeast: number|null, exactly: number|null}}
 */
function longestOf(figures) {
    const read = figures.filter(figure => figure !== null);
    const atLeast = read.length ? Math.max(...read) : null;

    return {atLeast, exactly: read.length === figures.length ? atLeast : null};
}

/**
 * The longest direction, door to door. Not known in full when any direction's
 * duration is missing: a schedule can send none, and two local times at
 * different airports cannot be subtracted to stand in for it. The directions
 * that are known still say the least it takes.
 *
 * @param {import('@/models/travel/flights/flight_offer.js').default} offer
 * @returns {{atLeast: number|null, exactly: number|null}}
 */
function journeyOf(offer) {
    return longestOf(offer.itineraries.map(itinerary => minutesOf(itinerary.duration)));
}

/**
 * The longest time on the ground between two flights, in any direction: one
 * flight's landing to the next one's take-off, both on that airport's clock.
 * Not known in full when any wait cannot be read, but the waits that can be
 * read still say the least it waits.
 *
 * @param {import('@/models/travel/flights/flight_offer.js').default} offer
 * @returns {{atLeast: number|null, exactly: number|null}}
 */
function connectionOf(offer) {
    // Nothing on the ground is 0, a wait like any other.
    const waits = [0];

    for (const itinerary of offer.itineraries) {
        for (let index = 0; index < itinerary.segments.length - 1; index += 1) {
            waits.push(groundMinutes(itinerary.segments[index].arrival.at, itinerary.segments[index + 1].departure.at));
        }
    }

    return longestOf(waits);
}

/**
 * Everything the filters and the sort read from one offer, worked out once.
 * Offers are never changed after they are read, so the answer is kept.
 */
const FACTS = new WeakMap();

/**
 * `journey` and `connection` are known in full or null, for the ranges and the
 * fastest sort; `journeyAtLeast` and `connectionAtLeast` are the least the
 * offer takes and waits, for the ceilings, and null only when nothing at all
 * can be read.
 *
 * @param {import('@/models/travel/flights/flight_offer.js').default} offer
 * @returns {{stops: number, carriers: string[], departs: import('moment').Moment|null, departureTime: string|null, arrivalTime: string|null, journey: number|null, journeyAtLeast: number|null, connection: number|null, connectionAtLeast: number|null, connections: string[], price: number|null}}
 */
function factsOf(offer) {
    if (FACTS.has(offer)) {
        return FACTS.get(offer);
    }

    const segments = offer.itineraries.flatMap(itinerary => itinerary.segments);
    const departs = wallClock(offer.outbound?.first?.departure.at ?? null);
    const journey = journeyOf(offer);
    const connection = connectionOf(offer);

    const facts = {
        stops: Math.max(0, ...offer.itineraries.map(itinerary => itinerary.stops)),
        carriers: [...new Set(segments.map(segment => segment.carrier.code).filter(Boolean))],
        departs,
        departureTime: bandOf(departs),
        arrivalTime: bandOf(wallClock(offer.outbound?.last?.arrival.at ?? null)),
        journey: journey.exactly,
        journeyAtLeast: journey.atLeast,
        connection: connection.exactly,
        connectionAtLeast: connection.atLeast,
        connections: [...new Set(offer.itineraries.flatMap(itinerary => itinerary.connections))],
        price: offer.isPriced ? offer.total.amount : null,
    };

    FACTS.set(offer, facts);

    return facts;
}

/**
 * @param {number} stops
 * @returns {number}
 */
function stopGroup(stops) {
    return Math.min(stops, STOPS.TWO_OR_MORE);
}

/**
 * @param {Map} map
 * @param {*} key
 */
function count(map, key) {
    map.set(key, (map.get(key) ?? 0) + 1);
}

/**
 * @param {number[]} values
 * @returns {{min: number, max: number}}
 */
function rangeOf(values) {
    return {
        min: values.length ? Math.min(...values) : 0,
        max: values.length ? Math.max(...values) : 0,
    };
}

/**
 * Most offers first, then by name, so the options most likely to be wanted
 * sit above any list that is cut short.
 *
 * @param {Map<string, number>} counts
 * @param {(value: string) => string} labelOf
 * @returns {{value: string, label: string, count: number}[]}
 */
function optionsOf(counts, labelOf) {
    return [...counts.entries()]
        .map(([value, total]) => ({value, label: labelOf(value), count: total}))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Every option and its count, taken over the whole search rather than what
 * the filters leave, so an option never empties or vanishes as another group
 * narrows the list. Only options some offer has are listed.
 *
 * The journey and connection ranges are made of offers timed in full: a figure
 * that is only the least an offer takes is no top or bottom for a slider.
 *
 * The price range covers priced offers only, so a schedule has none. It also
 * needs the answer's own decimal places to be stated, because the slider's
 * label is the one amount the app formats itself (formatMoney in hotel_utils)
 * and 23000 is 230.00 in AUD and 23000 in JPY.
 *
 * @param {import('@/models/travel/flights/flight_offer.js').default[]} offers
 * @param {{currency: string, decimalPlaces: number|null}} money
 * @returns {object}
 */
export function getFacets(offers, money) {
    const stops = new Map();
    const airlines = new Map();
    const names = new Map();
    const departureTimes = new Map();
    const arrivalTimes = new Map();
    const connections = new Map();
    const durations = [];
    const connectionTimes = [];
    const prices = [];
    const canPrice = Number.isInteger(money?.decimalPlaces);

    offers.forEach((offer) => {
        const facts = factsOf(offer);

        count(stops, stopGroup(facts.stops));
        facts.carriers.forEach(code => count(airlines, code));
        facts.connections.forEach(code => count(connections, code));

        if (facts.departureTime !== null) {
            count(departureTimes, facts.departureTime);
        }

        if (facts.arrivalTime !== null) {
            count(arrivalTimes, facts.arrivalTime);
        }

        if (facts.journey !== null) {
            durations.push(facts.journey);
        }

        // A non-stop offer has no connection to put a ceiling on.
        if (facts.connection !== null && facts.connection > 0) {
            connectionTimes.push(facts.connection);
        }

        if (canPrice && facts.price !== null) {
            prices.push(facts.price);
        }

        offer.itineraries.forEach(itinerary => itinerary.segments.forEach((segment) => {
            if (segment.carrier.code && !names.has(segment.carrier.code)) {
                names.set(segment.carrier.code, segment.carrier.name ?? segment.carrier.code);
            }
        }));
    });

    const bands = counts => TIME_BANDS
        .filter(band => counts.has(band.value))
        .map(band => ({value: band.value, start: band.start, end: band.end, count: counts.get(band.value)}));

    return {
        stops: Object.values(STOPS)
            .filter(value => stops.has(value))
            .map(value => ({value, count: stops.get(value)})),
        airlines: optionsOf(airlines, code => names.get(code) ?? code),
        departureTimes: bands(departureTimes),
        arrivalTimes: bands(arrivalTimes),
        duration: rangeOf(durations),
        connection: rangeOf(connectionTimes),
        connections: optionsOf(connections, code => code),
        price: {
            // One currency per answer, stated by the answer itself.
            currency: money?.currency ?? '',
            ...rangeOf(prices),
        },
    };
}

/**
 * Within a group any choice will do; across groups every group must agree.
 * A ceiling drops an offer on any figure it can read that is over it - one
 * direction's duration, one wait on the ground - and never on one it cannot:
 * a journey or a connection with no readable time, a fare with no price. A
 * choice never keeps an offer it cannot judge.
 *
 * @param {import('@/models/travel/flights/flight_offer.js').default[]} offers
 * @param {object} filters
 * @returns {import('@/models/travel/flights/flight_offer.js').default[]}
 */
export function getFilteredResults(offers, filters) {
    return offers.filter((offer) => {
        const facts = factsOf(offer);

        if (filters.stops.length && !filters.stops.includes(stopGroup(facts.stops))) {
            return false;
        }

        if (filters.airlines.length && !facts.carriers.some(code => filters.airlines.includes(code))) {
            return false;
        }

        if (filters.departureTimes.length && !filters.departureTimes.includes(facts.departureTime)) {
            return false;
        }

        if (filters.arrivalTimes.length && !filters.arrivalTimes.includes(facts.arrivalTime)) {
            return false;
        }

        // The least an offer takes or waits is enough to put it over.
        if (filters.maxDuration !== null && facts.journeyAtLeast !== null && facts.journeyAtLeast > filters.maxDuration) {
            return false;
        }

        if (filters.maxConnection !== null && facts.connectionAtLeast !== null && facts.connectionAtLeast > filters.maxConnection) {
            return false;
        }

        // A non-stop offer connects nowhere, so it never matches a chosen airport.
        if (filters.connections.length && !facts.connections.some(code => filters.connections.includes(code))) {
            return false;
        }

        return !(filters.maxPrice !== null && facts.price !== null && facts.price > filters.maxPrice);
    });
}

/**
 * A stable sort: offers that tie keep the api's order, and one whose figure
 * cannot be read goes after every one that can.
 *
 * @param {Array} offers
 * @param {(facts: object) => number|null} figure
 * @param {number} direction 1 for smallest first, -1 for largest.
 * @returns {Array}
 */
function sortBy(offers, figure, direction) {
    return [...offers].sort((a, b) => {
        const first = figure(factsOf(a));
        const second = figure(factsOf(b));

        if (first === null || second === null) {
            return Number(first === null) - Number(second === null);
        }

        return (first - second) * direction;
    });
}

/**
 * Runs after the filters. Fastest is the shortest longest direction; earliest
 * and latest go by the outbound take-off on its airport's clock.
 *
 * @param {import('@/models/travel/flights/flight_offer.js').default[]} offers
 * @param {string} sort
 * @returns {import('@/models/travel/flights/flight_offer.js').default[]}
 */
export function getSortedResults(offers, sort) {
    switch (sort) {
        case SORT.FASTEST:
            return sortBy(offers, facts => facts.journey, 1);
        case SORT.EARLIEST:
            return sortBy(offers, facts => facts.departs?.valueOf() ?? null, 1);
        case SORT.LATEST:
            return sortBy(offers, facts => facts.departs?.valueOf() ?? null, -1);
        default:
            return offers;
    }
}

/**
 * One value, or nothing. A repeated param arrives as an array, which is not
 * one value, and an empty or bare one (`?sort`) says nothing.
 *
 * @param {*} value
 * @returns {string|null}
 */
function getQueryString(value) {
    return typeof value === 'string' && value.length ? value : null;
}

/**
 * A list, from a repeated param or a single one, as the hotel stars and
 * amenities are read. Anything that is not a string is dropped.
 *
 * @param {*} value
 * @returns {string[]}
 */
function getQueryList(value) {
    const values = Array.isArray(value) ? value : [value];

    return values.filter(item => typeof item === 'string' && item.length);
}

/**
 * The values a list param asks for, each once, in the order first asked.
 *
 * @param {*} value
 * @param {(item: string) => boolean} isValid
 * @param {(item: string) => *} read
 * @returns {Array}
 */
function readList(value, isValid, read) {
    return [...new Set(getQueryList(value).filter(isValid).map(read))];
}

/**
 * A ceiling is a whole number: minutes, or minor units for a price. Anything
 * else on the url - a word, a fraction, a sign, a figure too long to hold
 * exactly - is no ceiling at all. One over every offer's figure keeps them
 * all, as a slider left at the top does, so it is left for the results to
 * judge rather than clamped here, where they are not known.
 *
 * @param {*} value
 * @returns {number|null}
 */
function getCeiling(value) {
    const text = getQueryString(value);

    if (text === null || !/^\d+$/.test(text)) {
        return null;
    }

    const ceiling = Number(text);

    return Number.isSafeInteger(ceiling) ? ceiling : null;
}

/**
 * The filters as url params, beside the criteria's own (getQuery in
 * flight_utils: mode, from, to, depart, return, time, adults, children,
 * infants, cabin), none of whose names they share. A list is a repeated
 * param, as the hotel stars and amenities are, since a code is never joined
 * on a delimiter it might contain. Nothing chosen is no param at all, so the
 * links people share stay short.
 *
 * @param {object} filters
 * @returns {object}
 */
export function getFiltersQuery(filters) {
    const list = values => (values.length ? values.map(String) : undefined);
    const ceiling = value => (value === null ? undefined : String(value));

    return {
        stops: list(filters.stops),
        airlines: list(filters.airlines),
        departure_times: list(filters.departureTimes),
        arrival_times: list(filters.arrivalTimes),
        max_duration: ceiling(filters.maxDuration),
        max_connection: ceiling(filters.maxConnection),
        connections: list(filters.connections),
        max_price: ceiling(filters.maxPrice),
    };
}

/**
 * The filters a url asks for, never trusted. A value that is not one the
 * filter takes is dropped: a stop count that is not a whole number, a band
 * that is not a TIME_BANDS value, an airline that is not two or three letters
 * and digits, an airport that is not three letters. A count of three stops or
 * more is filed under 2+, as the panel files it. A schedule has no prices, so
 * its url has no price ceiling, as it has no cheapest sort.
 *
 * A well-formed code that no offer in the answer has is kept, as the hotel
 * page keeps an amenity no hotel in its answer has: it narrows the list by
 * what the link asked, and "Clear filters" is there when that leaves nothing.
 *
 * @param {object} query
 * @param {boolean} isSchedule
 * @returns {object} As getFilters() answers it.
 */
export function getFiltersFromQuery(query = {}, isSchedule = false) {
    const isBand = value => TIME_BANDS.some(band => band.value === value);
    const asIs = value => value;
    const upperCase = value => value.toUpperCase();

    return {
        stops: readList(query.stops, value => /^\d+$/.test(value), value => stopGroup(Number(value))),
        airlines: readList(query.airlines, value => /^[A-Za-z0-9]{2,3}$/.test(value), upperCase),
        departureTimes: readList(query.departure_times, isBand, asIs),
        arrivalTimes: readList(query.arrival_times, isBand, asIs),
        maxDuration: getCeiling(query.max_duration),
        maxConnection: getCeiling(query.max_connection),
        connections: readList(query.connections, value => /^[A-Za-z]{3}$/.test(value), upperCase),
        maxPrice: isSchedule ? null : getCeiling(query.max_price),
    };
}

/**
 * The mode's own first order is no param, as a default criterion is none.
 * A sort the mode does not offer is never written.
 *
 * @param {string} sort
 * @param {boolean} isSchedule
 * @returns {string|undefined}
 */
export function getSortQuery(sort, isSchedule) {
    return getSortOptions(isSchedule).includes(sort) && sort !== getDefaultSort(isSchedule) ? sort : undefined;
}

/**
 * A sort the mode does not offer - cheapest on a schedule, which has no
 * prices - or one nobody offers is the mode's own first order.
 *
 * @param {object} query
 * @param {boolean} isSchedule
 * @returns {string}
 */
export function getSortFromQuery(query = {}, isSchedule = false) {
    const value = getQueryString(query.sort);

    return getSortOptions(isSchedule).includes(value) ? value : getDefaultSort(isSchedule);
}
