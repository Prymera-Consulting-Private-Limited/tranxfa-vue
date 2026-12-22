import axios from "axios";
import moment from "moment";
import i18n from '@/i18n.js';

const t = (...args) => i18n.global.t(...args);
const te = (...args) => i18n.global.te(...args);

const BASE = '/client/v1/travel/flights';

/**
 * How often an order is read again while something is happening to it out of
 * sight: tickets being issued, or a pending booking being found at the
 * airline. Nothing is pushed for either, and both take minutes to hours, so
 * this is slow on purpose.
 */
export const FLIGHT_ORDER_POLL_MS = 30000;

const DATE_FORMAT = 'YYYY-MM-DD';

/**
 * The airport lookup answers an empty list below this, so the app does not ask.
 */
export const LOCATION_QUERY_MIN = 2;

/**
 * Nine travellers at most, infants included, and never more infants than
 * adults: an infant travels on an adult's lap. The api refuses anything else
 * with a 422, so the picker never offers it.
 */
export const MAX_TRAVELLERS = 9;
export const MIN_ADULTS = 1;

/**
 * The cabins a search can ask for. Leaving the cabin out searches every one,
 * which is what the search does until the customer picks.
 */
export const TRAVEL_CLASSES = Object.freeze(['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST']);

/**
 * Two ways to choose a flight. By price is the short list of priced fares, one
 * way or return. By schedule is every flight one way on a day from a time
 * onwards, with no prices until one is quoted (SD-2378).
 */
export const SEARCH_MODE = Object.freeze({
    PRICE: 'price',
    SCHEDULE: 'schedule',
});

/**
 * A schedule search asks from a time of day. Midnight lists the whole day.
 */
export const DEFAULT_DEPARTURE_TIME = '00:00';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Only a three-letter code is a place the api can search from. Anything else
 * on the url is treated as not chosen yet.
 *
 * @param {*} value
 * @returns {string|null}
 */
function getAirport(value) {
    return typeof value === 'string' && /^[A-Za-z]{3}$/.test(value) ? value.toUpperCase() : null;
}

/**
 * A date on the url is kept only when it is a real date that has not passed.
 *
 * @param {*} value
 * @param {string|null} notBefore
 * @returns {string|null}
 */
function getDate(value, notBefore) {
    if (typeof value !== 'string') {
        return null;
    }

    const date = moment(value, DATE_FORMAT, true);

    if (!date.isValid() || date.isBefore(moment(notBefore ?? undefined).startOf('day'))) {
        return null;
    }

    return date.format(DATE_FORMAT);
}

/**
 * @param {*} value
 * @param {number} min
 * @param {number} fallback
 * @returns {number}
 */
function getCount(value, min, fallback) {
    const count = Number.parseInt(value, 10);

    if (!Number.isFinite(count)) {
        return fallback;
    }

    return Math.min(Math.max(count, min), MAX_TRAVELLERS);
}

/**
 * The party as the api will take it: at least one adult, no more infants than
 * adults, nine in all. A link that asks for more is cut down rather than
 * refused, children first and then infants, so the adults it named survive.
 *
 * @param {object} query
 * @returns {{adults: number, children: number, infants: number}}
 */
function getParty(query) {
    const adults = getCount(query.adults, MIN_ADULTS, 1);
    let infants = Math.min(getCount(query.infants, 0, 0), adults);
    let children = getCount(query.children, 0, 0);

    children = Math.min(children, MAX_TRAVELLERS - adults - infants);

    if (children < 0) {
        infants = Math.max(infants + children, 0);
        children = 0;
    }

    return {adults, children, infants};
}

/**
 * The url is the source of truth for a search, as it is for hotels, so a shared
 * link, a refresh and the back button all ask the same question again.
 *
 * @param {object} query
 * @returns {{mode: string, origin: string|null, destination: string|null, departureDate: string|null, returnDate: string|null, departureTime: string, adults: number, children: number, infants: number, travelClass: string|null}}
 */
export function getCriteria(query = {}) {
    const mode = query.mode === SEARCH_MODE.SCHEDULE ? SEARCH_MODE.SCHEDULE : SEARCH_MODE.PRICE;
    const departureDate = getDate(query.depart, null);
    const travelClass = TRAVEL_CLASSES.includes(query.cabin) ? query.cabin : null;

    return {
        mode,
        origin: getAirport(query.from),
        destination: getAirport(query.to),
        departureDate,
        // One way only by schedule, so a return date on that link is dropped.
        returnDate: mode === SEARCH_MODE.SCHEDULE ? null : getDate(query.return, departureDate),
        departureTime: typeof query.time === 'string' && TIME_PATTERN.test(query.time) ? query.time : DEFAULT_DEPARTURE_TIME,
        ...getParty(query),
        travelClass,
    };
}

/**
 * The criteria as a route query. Anything left at its default stays off the
 * url, so the links people share stay short.
 *
 * @param {object} criteria
 * @returns {object}
 */
export function getQuery(criteria) {
    const isSchedule = criteria.mode === SEARCH_MODE.SCHEDULE;

    return {
        mode: isSchedule ? SEARCH_MODE.SCHEDULE : undefined,
        from: criteria.origin ?? undefined,
        to: criteria.destination ?? undefined,
        depart: criteria.departureDate ?? undefined,
        return: !isSchedule && criteria.returnDate ? criteria.returnDate : undefined,
        time: isSchedule && criteria.departureTime !== DEFAULT_DEPARTURE_TIME ? criteria.departureTime : undefined,
        adults: String(criteria.adults),
        children: criteria.children ? String(criteria.children) : undefined,
        infants: criteria.infants ? String(criteria.infants) : undefined,
        cabin: criteria.travelClass ?? undefined,
    };
}

/**
 * Everything a search needs is chosen, and the two ends are different places.
 *
 * @param {object} criteria
 * @returns {boolean}
 */
export function isSearchable(criteria) {
    return Boolean(criteria.origin && criteria.destination && criteria.departureDate)
        && criteria.origin !== criteria.destination;
}

/**
 * The body of Search Flights. A missing return date is a one-way search, and a
 * missing cabin searches every cabin.
 *
 * @param {object} criteria
 * @returns {object}
 */
export function getSearchPayload(criteria) {
    return {
        origin: criteria.origin,
        destination: criteria.destination,
        departure_date: criteria.departureDate,
        return_date: criteria.returnDate ?? undefined,
        adults: criteria.adults,
        children: criteria.children,
        infants: criteria.infants,
        travel_class: criteria.travelClass ?? undefined,
    };
}

/**
 * The body of Flights by Schedule. One way only, and the cabin is fixed when
 * the list is made, ECONOMY when none is asked for.
 *
 * @param {object} criteria
 * @returns {object}
 */
export function getAvailabilityPayload(criteria) {
    return {
        origin: criteria.origin,
        destination: criteria.destination,
        departure_date: criteria.departureDate,
        departure_time: criteria.departureTime,
        adults: criteria.adults,
        children: criteria.children,
        infants: criteria.infants,
        travel_class: criteria.travelClass ?? undefined,
    };
}

/**
 * A flight time as the airline wrote it: the airport's own local time, with no
 * zone. It is shown as written and never moved into the browser's zone, which
 * would put a 10:00 departure from Sydney at 23:00 for a customer in London.
 *
 * Some answers add an offset that is not true (an order's departs_at is local
 * time stamped +00:00), so the offset is dropped rather than applied.
 *
 * @param {string|null} value
 * @returns {import('moment').Moment|null}
 */
export function localTime(value) {
    if (typeof value !== 'string' || value.length < 16) {
        return null;
    }

    const time = moment(value.slice(0, 19), ['YYYY-MM-DDTHH:mm:ss', 'YYYY-MM-DDTHH:mm'], true);

    return time.isValid() ? time : null;
}

/**
 * "PT7H55M" as hours and minutes. Null when the supplier sent no duration,
 * which a flight chosen by schedule can do.
 *
 * @param {string|null} value
 * @returns {{hours: number, minutes: number}|null}
 */
export function getDuration(value) {
    const match = typeof value === 'string' ? /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(value) : null;

    if (!match || (!match[1] && !match[2] && !match[3])) {
        return null;
    }

    return {
        hours: Number(match[1] ?? 0) * 24 + Number(match[2] ?? 0),
        minutes: Number(match[3] ?? 0),
    };
}

/**
 * A cabin's words. The four a search can ask for have their own; anything else
 * the supplier sends is shown as it came rather than as a missing key.
 *
 * @param {string|null} cabin
 * @returns {string|null}
 */
export function cabinLabel(cabin) {
    if (!cabin) {
        return null;
    }

    const key = `flights.cabin.${cabin}`;

    return te(key) ? t(key) : cabin;
}

export function useFlightUtils() {
    /**
     * Airports for a typed name or code. Two characters at least; an exact
     * code comes first.
     *
     * @param {string} query
     */
    async function locations(query) {
        return await axios.get(`${BASE}/locations`, {params: {q: query}});
    }

    /**
     * Priced fares, cheapest first. Every offer id dies when the search
     * lapses, after which the customer searches again.
     *
     * @param {object} payload
     */
    async function search(payload) {
        return await axios.post(`${BASE}/search`, payload);
    }

    /**
     * Every flight one way on a day from a time onwards, with no prices.
     *
     * @param {object} payload
     */
    async function availability(payload) {
        return await axios.post(`${BASE}/availability`, payload);
    }

    /**
     * The airline's own upgrades on a searched fare. An empty list is the
     * common answer, and always the answer for a flight chosen by schedule.
     *
     * @param {string} offerId
     */
    async function brandedFares(offerId) {
        return await axios.get(`${BASE}/offer/${offerId}/branded-fares`);
    }

    /**
     * Confirms the fare with the airline and holds the price. A 409 with a
     * message and no type is ordinary: the fare has gone or the search expired.
     *
     * @param {string} offerId
     */
    async function createQuote(offerId) {
        return await axios.post(`${BASE}/quote/${offerId}`);
    }

    /**
     * The same quote again. 410 once the held price has lapsed.
     *
     * @param {string} quoteId
     */
    async function getQuote(quoteId) {
        return await axios.get(`${BASE}/quote/${quoteId}`);
    }

    /**
     * Asks the airline to hold the seats. Nothing is charged. Never sent twice
     * for the same quote: a booking that came back UNRESOLVED may already hold
     * seats, and a second call could hold another set.
     *
     * @param {string} quoteId
     * @param {object} payload
     */
    async function book(quoteId, payload) {
        return await axios.post(`${BASE}/booking/${quoteId}`, payload);
    }

    /**
     * What cancelling would cost now. Nothing is cancelled by asking. A refusal
     * is a 200 with can_be_cancelled false.
     *
     * @param {string} orderId
     */
    async function cancellationQuote(orderId) {
        return await axios.get(`${BASE}/order/${orderId}/cancellation`);
    }

    /**
     * Asks for the cancellation. Only is_cancelled on the answer says the seats
     * are gone.
     *
     * @param {string} orderId
     */
    async function cancel(orderId) {
        return await axios.post(`${BASE}/order/${orderId}/cancellation`);
    }

    return {
        locations,
        search,
        availability,
        brandedFares,
        createQuote,
        getQuote,
        book,
        cancellationQuote,
        cancel,
    };
}
