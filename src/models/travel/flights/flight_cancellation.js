import Money from "@/models/travel/money.js";

/**
 * What asking to cancel a flight answered.
 *
 * isCancelled is the only field that says the seats are gone. Anything else
 * leaves a live booking: awaitingAgent means the airline would not void the
 * tickets and a person is settling it, so the booking is still flyable and the
 * final figures are not known yet.
 *
 * refundOwed is owed, not sent, and is never worded as refunded.
 */
class FlightCancellation {
    /**
     * ACCEPTED, REFUSED or REQUESTED.
     *
     * @type {string|null}
     */
    state = null;

    /**
     * @type {string|null}
     */
    stateLabel = null;

    /**
     * @type {boolean}
     */
    isCancelled = false;

    /**
     * @type {boolean}
     */
    awaitingAgent = false;

    /**
     * @type {Money|null}
     */
    charged = null;

    /**
     * @type {Money|null}
     */
    refundOwed = null;

    static getInstance(data) {
        const cancellation = new FlightCancellation();

        cancellation.state = data.state ?? null;
        cancellation.stateLabel = data.state_label ?? null;
        cancellation.isCancelled = data.is_cancelled === true;
        cancellation.awaitingAgent = data.awaiting_agent === true;
        cancellation.charged = Money.getInstance(data, 'charged');
        cancellation.refundOwed = Money.getInstance(data, 'refund_owed');

        return cancellation;
    }
}

export default FlightCancellation;
