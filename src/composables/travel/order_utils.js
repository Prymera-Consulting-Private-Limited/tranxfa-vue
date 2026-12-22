import axios from "axios";
import {PRODUCT} from "@/licensed_products.js";

/**
 * What a page is capped at. A larger number is quietly reduced rather than
 * refused, so asking for more than this only hides the real page size.
 */
export const ORDERS_LIMIT_MAX = 50;

/**
 * The endpoint's own default, stated here so the ui and any url parsing agree
 * on what a page holds without waiting for a response to find out.
 */
export const ORDERS_PER_PAGE = 10;

/**
 * The closed set of order states, in the order a booking moves through them.
 * CONFIRMED means the order was placed — whether the hotel has confirmed the room
 * is is_confirmed, which is a different question.
 */
export const ORDER_STATES = [
    {value: 'CREATED', label: 'Created'},
    {value: 'CONFIRMED', label: 'Confirmed'},
    {value: 'FULFILLED', label: 'Fulfilled'},
    {value: 'CANCELLED', label: 'Cancelled'},
    {value: 'FAILED', label: 'Failed'},
];

/**
 * How long to wait before asking again whether the hotel has confirmed.
 *
 * There is a broadcast for this now, but it only reaches whoever is still
 * watching — a customer who closed the tab or lost signal missed it. So asking
 * remains the source of truth and the socket only shortens the wait, paced
 * against a confirmation that takes seconds to minutes.
 */
export const CONFIRMATION_POLL_MS = 15000;

/**
 * How long to wait before asking again whether a payment has settled. Shorter
 * than the confirmation poll because somebody is watching this one — they have
 * just come back from their bank and want to know it worked.
 *
 * Asking is the mechanism, not a placeholder for one. Travel publishes no
 * broadcast and none is planned — the internal event never reaches a socket — so
 * there is no channel to move to later.
 *
 * The transfer flow does watch a socket, on client-payment.{payment id}, and five
 * of its nine providers have no fallback when that socket drops. Those customers
 * wait on a screen that will never update itself. Polling costs a request every
 * five seconds and cannot fail that way.
 */
export const PAYMENT_POLL_MS = 5000;

/**
 * Where a product's order calls live. Hotels and flights are served by the same
 * controllers and answer in the same shapes, but each product has its own path,
 * because the two are licensed separately: a deployment selling only hotels
 * does not answer the flights paths at all, and a hotel order is not reachable
 * on them.
 *
 * @param {string} product
 * @returns {string}
 */
export function orderBase(product) {
    return product === PRODUCT.FLIGHTS ? '/client/v1/travel/flights' : '/client/v1/travel';
}

/**
 * The screens an order moves through, named per product so the payment screens
 * both products share send the customer back to the right booking.
 *
 * @param {string} product
 * @returns {{booking: string, pay: string, status: string}}
 */
export function orderRoutes(product) {
    return product === PRODUCT.FLIGHTS
        ? {booking: 'flightBooking', pay: 'flightBookingPayment', status: 'flightPaymentStatus'}
        : {booking: 'travelBooking', pay: 'travelBookingPayment', status: 'travelPaymentStatus'};
}

/**
 * @param {string} product HOTELS unless told otherwise, so every hotel screen
 * reads exactly as it did before flights shared these calls.
 */
export function useOrderUtils(product = PRODUCT.HOTELS) {
    const base = orderBase(product);

    /**
     * A customer's hotel bookings, newest first, in the same {data, pagination}
     * envelope the transactions list already reads.
     *
     * A booking is confirmed by the hotel answering our status check, which
     * happens after the booking call has returned — so confirmed_at is always
     * null on a fresh booking and is_confirmed is how confirmation is learnt.
     * Anything showing a booking's progress has to ask again rather than trust
     * what it stored.
     *
     * @param {{page: number|null, limit: number|null, state: string|null, upcoming: boolean}} options
     */
    async function orders({page = null, limit = null, state = null, upcoming = false} = {}) {
        return await axios.get(`${base}/orders`, {
            params: {
                page: page ?? undefined,
                limit: limit ?? undefined,
                state: state ?? undefined,
                upcoming: upcoming ? 1 : undefined,
            },
        });
    }

    /**
     * One booking in full: what it was charged for, every payment attempt
     * including the failed ones, the record written when the hotel confirmed,
     * and what cancelling would cost right now.
     *
     * The cancellation quote moves with the clock — a booking free until
     * midnight is not free at 00:01 — so this is re-read when the screen opens
     * rather than cached.
     *
     * @param {string} orderId
     */
    async function getOrder(orderId) {
        return await axios.get(`${base}/order/${orderId}`);
    }

    /**
     * Turns a held quote into a real booking. Names, an email and a phone number
     * are all it wants — no document, no date of birth, and neither should be
     * collected for this.
     *
     * Guests stay grouped in the rooms they were priced into, in the order the
     * search was asked for them — the booking answers the same occupancy
     * question, and the room count is checked against the quote.
     *
     * @param {string} quoteId
     * @param {{email: string, phone: string|null, rooms: Array<{guests: Array<{first_name: string, last_name: string, is_child: boolean}>}>}} payload
     */
    async function bookQuote(quoteId, payload) {
        return await axios.post(`${base}/booking/${quoteId}`, payload);
    }

    /**
     * Already filtered to what this customer may use — their country, their
     * currency, and what the operator has said hotels accept — and in the same
     * shape a transfer quote carries, so the existing picker reads it unchanged.
     */
    async function paymentMethods() {
        return await axios.get(`${base}/payment-methods`);
    }

    /**
     * Opens the payment with the provider in the same request, answering with a
     * payment_url wherever the provider uses one.
     *
     * Two rails use none. Volume is sdk driven, so the url is null permanently
     * and the hand-off is a call into window.Volume rather than a redirect. A
     * PayID or bank transfer rail answers with client_payment_account instead —
     * the customer's own account to send the money to — or, the first time they
     * pay that way, CREATED with no account while it is opened.
     *
     * A 409 carries a type saying why the order cannot take the payment (see
     * OrderPaymentRefusalType), and a message written for the customer.
     *
     * @param {string} orderId
     * @param {object} payload
     */
    async function createPayment(orderId, payload) {
        return await axios.post(`${base}/order/${orderId}/payment`, payload);
    }

    /**
     * Lets go of a payment the customer has not made. A PayID or bank transfer
     * payment holds their deposit account until it is paid or cancelled, and
     * every other payment into that account is refused meanwhile, so this is
     * how they unblock themselves. The account is free the moment it answers.
     *
     * 200 is the payment, CANCELLED, in Pay Order's shape. A 409 with
     * payment_not_open means it is too late: paid, failed, already cancelled,
     * or held at the provider. Either way the order is re-read afterwards.
     *
     * @param {string} orderId
     * @param {string} paymentId The payment's id, not its reference.
     */
    async function cancelPayment(orderId, paymentId) {
        return await axios.post(`${base}/order/${orderId}/payment/${paymentId}/cancel`);
    }

    /**
     * Asks the supplier to cancel. They can refuse, and an answer nobody can act
     * on leaves it unresolved for a while without anything being wrong, so this
     * settles nothing on its own — the order is re-read for the outcome.
     *
     * @param {string} orderId
     */
    async function cancelOrder(orderId) {
        return await axios.post(`${base}/order/${orderId}/cancellation`);
    }

    // GET /travel/order/{order}/cancellation is not wired, and no longer needs to
    // be. It used to quote a price without checking whether the booking could
    // still be cancelled, so it would price a stay that had already started and
    // the POST would then refuse with a 409; that is fixed, and both it and the
    // order are now computed from the same rule. The order already carries
    // can_cancel_now and the quote, so there is nothing left for a second call
    // to answer.

    return {
        orders,
        getOrder,
        bookQuote,
        paymentMethods,
        createPayment,
        cancelPayment,
        cancelOrder,
    }
}
