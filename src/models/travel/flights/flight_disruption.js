/**
 * The airline moved, replaced or dropped a flight on a booking: the
 * flight.disrupted broadcast on private-client-service-order.{orderId}.
 *
 * No email is sent for this, so the booking screen is the only place the
 * customer learns of it. journeyIsBroken decides how it reads: false is a
 * change of plan, true means the journey as sold no longer exists.
 */
class FlightDisruption {
    /**
     * @type {string|null}
     */
    orderId = null;

    /**
     * @type {string|null}
     */
    summary = null;

    /**
     * @type {boolean}
     */
    journeyIsBroken = false;

    /**
     * Only the flights that changed. change is RESCHEDULED, REPLACED,
     * CANCELLED, VANISHED or ADDED, and changeLabel is its words.
     *
     * @type {Array<{change: string|null, changeLabel: string|null, route: string|null, summary: string|null}>}
     */
    changes = [];

    /**
     * @type {string|null}
     */
    noticedAt = null;

    static getInstance(data) {
        const disruption = new FlightDisruption();

        disruption.orderId = data.order_id ?? null;
        disruption.summary = data.summary ?? null;
        disruption.journeyIsBroken = data.journey_is_broken === true;
        disruption.changes = (data.changes ?? []).map(change => ({
            change: change.change ?? null,
            changeLabel: change.change_label ?? null,
            route: change.route ?? null,
            summary: change.summary ?? null,
        }));
        disruption.noticedAt = data.noticed_at ?? null;

        return disruption;
    }
}

export default FlightDisruption;
