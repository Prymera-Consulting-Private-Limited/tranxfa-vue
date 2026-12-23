import Money from "@/models/travel/money.js";
import FlightItinerary from "@/models/travel/flights/flight_itinerary.js";
import FlightPriceLine from "@/models/travel/flights/flight_price_line.js";
import FlightFare from "@/models/travel/flights/flight_fare.js";
import {getPassengers} from "@/models/travel/flights/flight_search.js";

/**
 * A fare the airline has confirmed, with the price held until expiresAt.
 *
 * From here on this price is the one shown. It can differ from the search
 * card's, and the search card was only ever a guide.
 */
class FlightQuote {
    /**
     * What Book a Flight takes.
     *
     * @type {string|null}
     */
    id = null;

    /**
     * @type {string|null}
     */
    reference = null;

    /**
     * When the held price lapses. After it the customer quotes again.
     *
     * @type {string|null}
     */
    expiresAt = null;

    /**
     * @type {boolean}
     */
    bookable = false;

    /**
     * When true, a passport is collected for every traveller. When false, none
     * is asked for.
     *
     * @type {boolean}
     */
    travelDocumentRequired = false;

    /**
     * When true, a mobile number and its country calling code are collected.
     *
     * @type {boolean}
     */
    contactPhoneRequired = false;

    /**
     * The party the fare was priced for. The booking must name exactly this
     * many of each.
     *
     * @type {{adults: number, children: number, infants: number}}
     */
    passengers = {adults: 0, children: 0, infants: 0};

    /**
     * @type {FlightItinerary[]}
     */
    itineraries = [];

    /**
     * @type {string|null}
     */
    validatingCarrier = null;

    /**
     * What the fare is, written down when the quote was made and never changed
     * after (SD-2438). Null on a quote made before that.
     *
     * @type {FlightFare|null}
     */
    fare = null;

    /**
     * @type {FlightPriceLine[]}
     */
    breakdown = [];

    /**
     * @type {Money|null}
     */
    total = null;

    /**
     * @param {Date} now
     * @returns {boolean}
     */
    isExpired(now = new Date()) {
        return this.expiresAt !== null && new Date(this.expiresAt).getTime() <= now.getTime();
    }

    static getInstance(data) {
        const quote = new FlightQuote();

        quote.id = data.id ?? null;
        quote.reference = data.reference ?? null;
        quote.expiresAt = data.expires_at ?? null;
        quote.bookable = data.bookable === true;
        quote.travelDocumentRequired = data.travel_document_required === true;
        quote.contactPhoneRequired = data.contact_phone_required === true;
        quote.passengers = getPassengers(data.passengers);
        quote.itineraries = FlightItinerary.getCollection(data.itineraries);
        quote.validatingCarrier = data.validating_carrier ?? null;
        quote.fare = FlightFare.getInstance(data.fare ?? null);
        quote.breakdown = FlightPriceLine.getCollection(data.breakdown);
        quote.total = Money.getInstance(data, 'total');

        return quote;
    }
}

export default FlightQuote;
