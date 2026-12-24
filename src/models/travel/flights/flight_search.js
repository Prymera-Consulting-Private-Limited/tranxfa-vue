import FlightLocation from "@/models/travel/flights/flight_location.js";
import FlightOffer from "@/models/travel/flights/flight_offer.js";

/**
 * The answer to Search Flights or Flights by Schedule: the search every offer
 * hangs off, and the offers themselves.
 *
 * Every offer id dies at expiresAt. After it the customer searches again.
 */
class FlightSearch {
    /**
     * @type {string|null}
     */
    id = null;

    /**
     * @type {string|null}
     */
    expiresAt = null;

    /**
     * @type {FlightLocation|null}
     */
    origin = null;

    /**
     * @type {FlightLocation|null}
     */
    destination = null;

    /**
     * @type {string|null}
     */
    departureDate = null;

    /**
     * @type {string|null}
     */
    returnDate = null;

    /**
     * @type {{adults: number, children: number, infants: number}}
     */
    passengers = {adults: 0, children: 0, infants: 0};

    /**
     * The one currency every price in a search answer is in, and its decimal
     * places, both as the answer states them. Only the price filter's slider
     * reads them (SD-2450); every price shown is the api's own string. Null on
     * a schedule, which has no prices, or when the answer leaves them out.
     *
     * @type {string|null}
     */
    currency = null;

    /**
     * @type {number|null}
     */
    currencyDecimalPlaces = null;

    /**
     * Priced fares, cheapest first, or the flights on a schedule in the order
     * the airline lists them. An empty list is an ordinary answer.
     *
     * @type {FlightOffer[]}
     */
    offers = [];

    /**
     * @param {Date} now
     * @returns {boolean}
     */
    isExpired(now = new Date()) {
        return this.expiresAt !== null && new Date(this.expiresAt).getTime() <= now.getTime();
    }

    /**
     * @param {object} data Search Flights' answer.
     * @returns {FlightSearch}
     */
    static getInstance(data) {
        const search = FlightSearch.getSearch(data.search ?? {});

        search.currency = typeof data.currency === 'string' && data.currency !== '' ? data.currency : null;
        search.currencyDecimalPlaces = Number.isInteger(data.currency_decimal_places) ? data.currency_decimal_places : null;
        search.offers = FlightOffer.getCollection(data.offers);

        return search;
    }

    /**
     * @param {object} data Flights by Schedule's answer.
     * @returns {FlightSearch}
     */
    static getSchedule(data) {
        const search = FlightSearch.getSearch(data.search ?? {});

        search.offers = (data.flights ?? []).map(flight => FlightOffer.getScheduled(flight));

        return search;
    }

    /**
     * @param {object} data
     * @returns {FlightSearch}
     */
    static getSearch(data) {
        const search = new FlightSearch();

        search.id = data.id ?? null;
        search.expiresAt = data.expires_at ?? null;
        search.origin = FlightLocation.getInstance(data.origin);
        search.destination = FlightLocation.getInstance(data.destination);
        search.departureDate = data.departure_date ?? null;
        search.returnDate = data.return_date ?? null;
        search.passengers = getPassengers(data.passengers);

        return search;
    }
}

/**
 * @param {object|null} data
 * @returns {{adults: number, children: number, infants: number}}
 */
export function getPassengers(data) {
    return {
        adults: data?.adults ?? 0,
        children: data?.children ?? 0,
        infants: data?.infants ?? 0,
    };
}

export default FlightSearch;
