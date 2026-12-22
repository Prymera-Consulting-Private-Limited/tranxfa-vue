import Money from "@/models/travel/money.js";

/**
 * One line of a flight's price. Every breakdown has this shape: search, fare
 * options, quote, booking and order.
 *
 * key is fare, taxes_and_fees or convenience_fee. The fee line is there only
 * when there is a fee, and its label is whatever the operator named it, so the
 * label is always shown as sent and never written in the app. The lines add up
 * to the total; nothing is added to them here.
 */
class FlightPriceLine {
    /**
     * @type {string|null}
     */
    key = null;

    /**
     * @type {string|null}
     */
    label = null;

    /**
     * @type {Money|null}
     */
    amount = null;

    static getInstance(data) {
        const line = new FlightPriceLine();

        line.key = data.key ?? null;
        line.label = data.label ?? null;
        line.amount = Money.getInstance(data, 'amount');

        return line;
    }

    /**
     * @param {Array|null} data
     * @returns {FlightPriceLine[]}
     */
    static getCollection(data) {
        return (data ?? []).map(item => FlightPriceLine.getInstance(item));
    }
}

export default FlightPriceLine;
