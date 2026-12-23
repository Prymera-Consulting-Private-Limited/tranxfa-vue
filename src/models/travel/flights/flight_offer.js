import Money from "@/models/travel/money.js";
import FlightItinerary from "@/models/travel/flights/flight_itinerary.js";
import FlightPriceLine from "@/models/travel/flights/flight_price_line.js";
import FlightFare from "@/models/travel/flights/flight_fare.js";

/**
 * Something the customer can choose and then quote: a priced fare from Search
 * Flights or Fare Options, or an unpriced flight from Flights by Schedule.
 *
 * None of them can be booked as they stand. Only a quote can, so the price
 * here is a guide that the quote confirms or corrects.
 */
class FlightOffer {
    /**
     * What Get Quote takes. Dead once the search it came from expires.
     *
     * @type {string|null}
     */
    id = null;

    /**
     * One per direction: out, and back on a return fare.
     *
     * @type {FlightItinerary[]}
     */
    itineraries = [];

    /**
     * @type {string[]}
     */
    validatingCarriers = [];

    /**
     * Absent more often than not.
     *
     * @type {number|null}
     */
    seatsRemaining = null;

    /**
     * What the fare is (SD-2438). Null on a flight chosen by schedule, which
     * has no fare until it is quoted.
     *
     * @type {FlightFare|null}
     */
    fare = null;

    /**
     * @type {FlightPriceLine[]}
     */
    breakdown = [];

    /**
     * Null on a flight chosen by schedule, which has no price until quoted.
     *
     * @type {Money|null}
     */
    total = null;

    /**
     * @returns {boolean}
     */
    get isPriced() {
        return this.total?.isStated ?? false;
    }

    /**
     * @returns {FlightItinerary|null}
     */
    get outbound() {
        return this.itineraries[0] ?? null;
    }

    /**
     * @returns {FlightItinerary|null}
     */
    get inbound() {
        return this.itineraries[1] ?? null;
    }

    /**
     * A search offer or a fare option.
     *
     * @param {object} data
     * @returns {FlightOffer}
     */
    static getInstance(data) {
        const offer = new FlightOffer();

        offer.id = data.id ?? null;
        offer.itineraries = FlightItinerary.getCollection(data.itineraries);
        offer.validatingCarriers = Array.isArray(data.validating_carriers) ? data.validating_carriers : [];
        offer.seatsRemaining = Number.isInteger(data.seats_remaining) ? data.seats_remaining : null;
        offer.fare = FlightFare.getInstance(data.fare ?? null);
        offer.breakdown = FlightPriceLine.getCollection(data.breakdown);
        offer.total = 'total' in data ? Money.getInstance(data, 'total') : null;

        return offer;
    }

    /**
     * A flight from the schedule list carries one itinerary at its own root,
     * and no price.
     *
     * @param {object} data
     * @returns {FlightOffer}
     */
    static getScheduled(data) {
        const offer = new FlightOffer();

        offer.id = data.id ?? null;
        offer.itineraries = [FlightItinerary.getInstance(data)];

        return offer;
    }

    /**
     * @param {Array|null} data
     * @returns {FlightOffer[]}
     */
    static getCollection(data) {
        return (data ?? []).map(item => FlightOffer.getInstance(item));
    }
}

export default FlightOffer;
