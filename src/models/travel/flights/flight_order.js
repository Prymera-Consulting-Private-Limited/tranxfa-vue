import Money from "@/models/travel/money.js";
import OrderCancellation from "@/models/travel/orders/order_cancellation.js";
import OrderPayment from "@/models/travel/orders/order_payment.js";
import FlightItinerary from "@/models/travel/flights/flight_itinerary.js";
import FlightPriceLine from "@/models/travel/flights/flight_price_line.js";
import FlightFare from "@/models/travel/flights/flight_fare.js";

/**
 * One flight order. The list and the single-order call answer with the same
 * spine; the single order adds the itineraries, the travellers, the tickets,
 * the payments and the cancellation block.
 *
 * What the screens branch on is the order's own state, is_paid and
 * is_ticketed. The booking's state is never sent here, so a booking the
 * airline has not confirmed is read another way: an order still CREATED with
 * no confirmation written.
 *
 * The time to pay is pay_by (SD-2408), sent on the single order only. The
 * confirmation's last_ticketing_at is the airline's own deadline for tickets,
 * days away, and is not read: it was shown as a pay-by date, which it is not.
 */
class FlightOrder {
    /**
     * @type {string|null}
     */
    id = null;

    /**
     * @type {string|null}
     */
    reference = null;

    /**
     * CREATED, CONFIRMED, FULFILLED, CANCELLED or FAILED.
     *
     * @type {string|null}
     */
    state = null;

    /**
     * The words a customer reads for the state. fulfilment.state_label is the
     * operator's wording and is never shown.
     *
     * @type {string|null}
     */
    stateLabel = null;

    /**
     * @type {string|null}
     */
    stateDescription = null;

    /**
     * "Paid" is said only when this is true.
     *
     * @type {boolean|null}
     */
    isPaid = null;

    /**
     * @type {string|null}
     */
    bookedAt = null;

    /**
     * The order's headline, on the list and the single order alike.
     * departsAt is local time stamped with an offset that is not true, so it
     * goes through localTime like every other flight time.
     *
     * @type {{recordLocator: string|null, route: string|null, departsAt: string|null, travellers: number}}
     */
    flight = {recordLocator: null, route: null, departsAt: null, travellers: 0};

    /**
     * A booking is not a ticket. "You are flying" is said only when this is
     * true. Nothing is pushed when it changes, so the order is read again.
     *
     * @type {boolean}
     */
    isTicketed = false;

    /**
     * @type {string|null}
     */
    ticketedAt = null;

    /**
     * @type {Array<{number: string}>}
     */
    tickets = [];

    /**
     * @type {FlightItinerary[]}
     */
    itineraries = [];

    /**
     * The fare as it was quoted, never changed after (SD-2438). Sent on the
     * single order; null on one made before that.
     *
     * @type {FlightFare|null}
     */
    fare = null;

    /**
     * @type {Array<{name: string|null, type: string|null}>}
     */
    travellers = [];

    /**
     * @type {{email: string|null, phone: string|null}|null}
     */
    contact = null;

    /**
     * Whether the seats were ever held: the confirmation is written then, and
     * is null while the airline has still to answer.
     *
     * @type {boolean}
     */
    hasConfirmation = false;

    /**
     * When unpaid seats are given back (SD-2408): the one time a customer is
     * counted down to. ISO 8601. Null once paid, while the airline has not
     * confirmed the seats, and on a list row, which does not carry it.
     *
     * @type {string|null}
     */
    payBy = null;

    /**
     * @type {FlightPriceLine[]}
     */
    breakdown = [];

    /**
     * Oldest first.
     *
     * @type {OrderPayment[]}
     */
    payments = [];

    /**
     * The one payment still waiting, as the list names it.
     *
     * @type {OrderPayment|null}
     */
    openPayment = null;

    /**
     * @type {OrderCancellation|null}
     */
    cancellation = null;

    /**
     * @type {Money|null}
     */
    total = null;

    /**
     * @returns {OrderPayment|null}
     */
    get latestPayment() {
        return this.payments.length ? this.payments[this.payments.length - 1] : null;
    }

    /**
     * The payment the customer still has to finish, wherever the order was
     * read from.
     *
     * @returns {OrderPayment|null}
     */
    get waitingPayment() {
        if (this.openPayment) {
            return this.openPayment;
        }

        return this.latestPayment?.isOpen ? this.latestPayment : null;
    }

    /**
     * @returns {boolean}
     */
    get isCancelled() {
        return this.state === 'CANCELLED' || (this.cancellation?.isCancelled ?? false);
    }

    /**
     * @returns {boolean}
     */
    get hasFailed() {
        return this.state === 'FAILED';
    }

    /**
     * The airline did not answer when the seats were asked for. Pending: no
     * Pay, no Cancel, and never a second Book.
     *
     * @returns {boolean}
     */
    get isAwaitingConfirmation() {
        return this.state === 'CREATED' && !this.hasConfirmation;
    }

    /**
     * Seats held, nothing ticketed yet. Paid or not.
     *
     * @returns {boolean}
     */
    get isHeld() {
        return this.state === 'CONFIRMED' && !this.isTicketed;
    }

    /**
     * Seats held and nothing paid: the customer has until pay_by.
     *
     * @returns {boolean}
     */
    get isAwaitingPayment() {
        return this.isHeld && this.isPaid === false && !this.isCancelled;
    }

    /**
     * @param {Date} now
     * @returns {boolean}
     */
    isPastPayBy(now = new Date()) {
        return this.payBy !== null && new Date(this.payBy).getTime() <= now.getTime();
    }

    /**
     * The seats were given back because the money did not arrive in time.
     *
     * The platform does it within about a minute of pay_by, and then the order
     * reads CANCELLED, unpaid, with no cancellation asked for. In that minute
     * it still reads held, and it is never shown as held after pay_by on the
     * strength of that read. A booking the customer cancelled carries their
     * request, and one the airline never held has no confirmation, so neither
     * is this.
     *
     * @param {Date} now
     * @returns {boolean}
     */
    isReleased(now = new Date()) {
        if (this.isPaid !== false || !this.hasConfirmation) {
            return false;
        }

        if (this.state === 'CANCELLED') {
            return !this.cancellation?.request;
        }

        return this.isAwaitingPayment && this.isPastPayBy(now);
    }

    /**
     * Whether to offer Pay. The api refuses a late or unconfirmed payment
     * anyway (booking_no_longer_held, booking_awaiting_confirmation); this is
     * so the customer never meets that refusal.
     *
     * @param {Date} now
     * @returns {boolean}
     */
    canPay(now = new Date()) {
        return this.isAwaitingPayment && !this.isPastPayBy(now);
    }

    /**
     * The tickets are being issued, which takes as long as the ticketing office
     * takes. Worth reading the order again for.
     *
     * @returns {boolean}
     */
    get isAwaitingTickets() {
        return this.isHeld && this.isPaid === true && !this.isCancelled;
    }

    static getInstance(data) {
        const order = new FlightOrder();

        order.id = data.id ?? null;
        order.reference = data.reference ?? null;
        order.state = data.state ?? null;
        order.stateLabel = data.state_label ?? null;
        order.stateDescription = data.state_description ?? null;
        order.isPaid = typeof data.is_paid === 'boolean' ? data.is_paid : null;
        order.bookedAt = data.booked_at ?? null;
        order.flight = {
            recordLocator: data.flight?.record_locator ?? null,
            route: data.flight?.route ?? null,
            departsAt: data.flight?.departs_at ?? null,
            travellers: data.flight?.travellers ?? 0,
        };
        order.isTicketed = data.is_ticketed === true;
        order.ticketedAt = data.ticketed_at ?? null;
        order.tickets = (data.tickets ?? []).map(ticket => ({number: ticket.number ?? null})).filter(ticket => ticket.number);
        order.itineraries = FlightItinerary.getCollection(data.itineraries);
        order.fare = FlightFare.getInstance(data.fare ?? null);
        order.travellers = (data.travellers ?? []).map(traveller => ({
            name: traveller.name ?? null,
            type: traveller.type ?? null,
        }));
        order.contact = data.contact
            ? {email: data.contact.email ?? null, phone: data.contact.phone ?? null}
            : null;
        order.hasConfirmation = Boolean(data.confirmation);
        order.payBy = data.pay_by ?? null;
        order.breakdown = FlightPriceLine.getCollection(data.breakdown);
        order.payments = OrderPayment.getCollection(data.payments ?? []);
        order.openPayment = data.open_payment ? OrderPayment.getInstance(data.open_payment) : null;
        order.cancellation = FlightOrder.getCancellation(data.cancellation);
        order.total = Money.getInstance(data, 'total');

        return order;
    }

    /**
     * The single order sends {requested, can_cancel_now, quote}; a list row
     * sends the request itself, or null. Both are read into the same model.
     *
     * @param {object|null} data
     * @returns {OrderCancellation|null}
     */
    static getCancellation(data) {
        if (!data) {
            return null;
        }

        return 'can_cancel_now' in data || 'requested' in data
            ? OrderCancellation.getInstance(data)
            : OrderCancellation.getInstance({requested: data});
    }

    /**
     * @param {Array} data
     * @returns {FlightOrder[]}
     */
    static getCollection(data) {
        return (data ?? []).map(item => FlightOrder.getInstance(item));
    }
}

export default FlightOrder;
