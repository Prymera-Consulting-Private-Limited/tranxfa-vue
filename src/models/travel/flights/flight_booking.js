import Money from "@/models/travel/money.js";
import FlightBookingState from "@/enums/flight_booking_state.js";
import FlightItinerary from "@/models/travel/flights/flight_itinerary.js";
import FlightPriceLine from "@/models/travel/flights/flight_price_line.js";
import FlightFare from "@/models/travel/flights/flight_fare.js";

/**
 * What Book a Flight answered: the order the booking now belongs to, and the
 * booking as the airline left it. Nothing has been charged.
 *
 * booking.state and booking.awaitingConfirmation are sent by this call only.
 * The order calls show the same thing differently: an unconfirmed booking is
 * an order still CREATED with no confirmation written.
 */
class FlightBooking {
    /**
     * @type {{id: string|null, reference: string|null, state: string|null}}
     */
    order = {id: null, reference: null, state: null};

    /**
     * @type {string|null}
     */
    id = null;

    /**
     * PNR-CREATED when the seats are held, UNRESOLVED when the airline did not
     * answer.
     *
     * @type {string|null}
     */
    state = null;

    /**
     * @type {string|null}
     */
    status = null;

    /**
     * The airline's reference, shown as the booking reference the customer can
     * quote to the airline.
     *
     * @type {string|null}
     */
    recordLocator = null;

    /**
     * Pay by this, or the seats are given back (SD-2408). Null while the
     * airline has not confirmed the seats. The booking's ticketing_deadline is
     * the airline's own, days away, and is not read.
     *
     * @type {string|null}
     */
    payBy = null;

    /**
     * @type {boolean}
     */
    isTicketed = false;

    /**
     * @type {boolean}
     */
    awaitingConfirmation = false;

    /**
     * @type {FlightItinerary[]}
     */
    itineraries = [];

    /**
     * @type {Array<{firstName: string|null, lastName: string|null, type: string|null}>}
     */
    travelers = [];

    /**
     * The quote's fare, as booked (SD-2438): booking.fare. Null on a quote made
     * before that. Nothing draws the Book answer, which moves straight on to
     * paying or to the order, so the order's own fare is what is shown.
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
     * The seats are held and can be paid for.
     *
     * @returns {boolean}
     */
    get isHeld() {
        return this.state === FlightBookingState.PNR_CREATED && !this.awaitingConfirmation;
    }

    /**
     * The airline did not answer. The seats may or may not be held, and the
     * quote is never booked again.
     *
     * @returns {boolean}
     */
    get isUnresolved() {
        return this.awaitingConfirmation || this.state === FlightBookingState.UNRESOLVED;
    }

    static getInstance(data) {
        const booking = new FlightBooking();
        const held = data.booking ?? {};

        booking.order = {
            id: data.order?.id ?? null,
            reference: data.order?.reference ?? null,
            state: data.order?.state ?? null,
        };
        booking.id = held.id ?? null;
        booking.state = held.state ?? null;
        booking.status = held.status ?? null;
        booking.recordLocator = held.record_locator ?? null;
        booking.payBy = held.pay_by ?? null;
        booking.isTicketed = held.is_ticketed === true;
        booking.awaitingConfirmation = held.awaiting_confirmation === true;
        booking.itineraries = FlightItinerary.getCollection(held.itineraries);
        booking.travelers = (held.travelers ?? []).map(traveler => ({
            firstName: traveler.first_name ?? null,
            lastName: traveler.last_name ?? null,
            type: traveler.type ?? null,
        }));
        booking.fare = FlightFare.getInstance(held.fare ?? null);
        booking.breakdown = FlightPriceLine.getCollection(data.breakdown);
        booking.total = Money.getInstance(data, 'total');

        return booking;
    }
}

export default FlightBooking;
