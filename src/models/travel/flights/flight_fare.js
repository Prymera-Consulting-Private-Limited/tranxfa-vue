/**
 * What a fare is (SD-2438): its name, its cabin, the checked bags it carries,
 * and how the airline marked refunds and changes on it. Sent in the same shape
 * on a search offer, a fare option, a quote, the Book answer and an order.
 *
 * These are the airline's own markings, not a promise of ours, and the words
 * for them are in fare_lines.js. A refund or change the airline did not mark
 * is NOT_STATED, which is not a no: nothing is said for it at all.
 *
 * brand_code is the airline's own code for the fare and is never shown, so it
 * is not read.
 */
class FlightFare {
    /**
     * The airline's name for the fare, shown exactly as sent, even where it is
     * a code made readable ("Lt", "Ecoflx"). Null when the airline gave none.
     *
     * @type {string|null}
     */
    name = null;

    /**
     * ECONOMY, PREMIUM_ECONOMY, BUSINESS or FIRST. Can be null.
     *
     * @type {string|null}
     */
    cabin = null;

    /**
     * Null when the airline said nothing about bags. Otherwise a count of
     * pieces or a weight, never both: the one not stated is null.
     *
     * @type {{pieces: number|null, weight: number|null, weightUnit: string|null}|null}
     */
    checkedBags = null;

    /**
     * NO_FEE, FEE or NOT_STATED, as sent. Anything else reads as NOT_STATED.
     *
     * @type {string|null}
     */
    refund = null;

    /**
     * NO_FEE, FEE or NOT_STATED, as sent. Anything else reads as NOT_STATED.
     *
     * @type {string|null}
     */
    change = null;

    /**
     * The journey's flights are sold on different fares, and this is the
     * first flight's.
     *
     * @type {boolean}
     */
    variesByFlight = false;

    /**
     * A quote or an order made before SD-2438 carries no fare, so null is an
     * ordinary answer and is handed back as null.
     *
     * @param {object|null} data
     * @returns {FlightFare|null}
     */
    static getInstance(data) {
        if (data === null || typeof data !== 'object' || Array.isArray(data)) {
            return null;
        }

        const fare = new FlightFare();

        fare.name = typeof data.name === 'string' && data.name.trim() !== '' ? data.name : null;
        fare.cabin = typeof data.cabin === 'string' && data.cabin !== '' ? data.cabin : null;
        fare.checkedBags = FlightFare.getCheckedBags(data.checked_bags);
        fare.refund = typeof data.refund === 'string' ? data.refund : null;
        fare.change = typeof data.change === 'string' ? data.change : null;
        fare.variesByFlight = data.varies_by_flight === true;

        return fare;
    }

    /**
     * Bags with neither a count nor a weight say nothing, so they read as null
     * like bags the airline never mentioned.
     *
     * @param {object|null} data
     * @returns {{pieces: number|null, weight: number|null, weightUnit: string|null}|null}
     */
    static getCheckedBags(data) {
        if (data === null || typeof data !== 'object') {
            return null;
        }

        const pieces = Number.isInteger(data.pieces) && data.pieces >= 0 ? data.pieces : null;
        const weight = typeof data.weight === 'number' && Number.isFinite(data.weight) && data.weight > 0 ? data.weight : null;

        if (pieces === null && weight === null) {
            return null;
        }

        return {
            pieces,
            weight,
            weightUnit: typeof data.weight_unit === 'string' && data.weight_unit !== '' ? data.weight_unit : null,
        };
    }
}

export default FlightFare;
