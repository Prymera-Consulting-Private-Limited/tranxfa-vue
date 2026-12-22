import Money from "@/models/travel/money.js";

/**
 * What cancelling a flight would cost now. Asking cancels nothing.
 *
 * A refusal is a 200 too, with canBeCancelled false and a reason, and no money
 * on it. So the screen branches on canBeCancelled, never on the status.
 */
class FlightCancellationQuote {
    /**
     * @type {boolean}
     */
    canBeCancelled = false;

    /**
     * Why not, in the api's words, when canBeCancelled is false.
     *
     * @type {string|null}
     */
    reason = null;

    /**
     * False once tickets exist: the airline decides then, so the figures are
     * an estimate and are called one.
     *
     * @type {boolean}
     */
    isFinal = true;

    /**
     * @type {boolean}
     */
    isFree = false;

    /**
     * @type {boolean}
     */
    isInsideFreeWindow = false;

    /**
     * @type {Money|null}
     */
    costsNow = null;

    /**
     * @type {Money|null}
     */
    refundNow = null;

    static getInstance(data) {
        const quote = new FlightCancellationQuote();

        quote.canBeCancelled = data.can_be_cancelled === true;
        quote.reason = data.reason ?? null;

        if (quote.canBeCancelled) {
            quote.isFinal = data.is_final !== false;
            quote.isFree = data.is_free === true;
            quote.isInsideFreeWindow = data.is_inside_free_window === true;
            quote.costsNow = Money.getInstance(data, 'costs_now');
            quote.refundNow = Money.getInstance(data, 'refund_now');
        }

        return quote;
    }
}

export default FlightCancellationQuote;
