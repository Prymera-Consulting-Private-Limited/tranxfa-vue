/**
 * One flight: a take-off and a landing.
 *
 * Its times are the airports' own local times with no zone, as the airline
 * wrote them, and are shown as written (see localTime in flight_utils).
 */
class FlightSegment {
    /**
     * @type {{iataCode: string|null, terminal: string|null, at: string|null}}
     */
    departure = {iataCode: null, terminal: null, at: null};

    /**
     * @type {{iataCode: string|null, terminal: string|null, at: string|null}}
     */
    arrival = {iataCode: null, terminal: null, at: null};

    /**
     * The airline selling the seat. Its name falls back to its code where the
     * supplier's dictionary has none.
     *
     * @type {{code: string|null, name: string|null}}
     */
    carrier = {code: null, name: null};

    /**
     * Another airline flying it, or null. When it is set it is shown, because
     * the customer checks in with that airline.
     *
     * @type {{code: string|null, name: string|null}|null}
     */
    operatingCarrier = null;

    /**
     * The carrier code and number together, "QF1".
     *
     * @type {string|null}
     */
    flightNumber = null;

    /**
     * @type {{code: string|null, name: string|null}|null}
     */
    aircraft = null;

    /**
     * ISO 8601, "PT7H55M". Can be null.
     *
     * @type {string|null}
     */
    duration = null;

    /**
     * The cabin the seat is in. Always null for a flight chosen by schedule,
     * which has not been priced into a cabin.
     *
     * @type {string|null}
     */
    cabin = null;

    static getInstance(data) {
        const segment = new FlightSegment();

        segment.departure = FlightSegment.getEnd(data.departure);
        segment.arrival = FlightSegment.getEnd(data.arrival);
        segment.carrier = {code: data.carrier?.code ?? null, name: data.carrier?.name ?? data.carrier?.code ?? null};
        segment.operatingCarrier = data.operating_carrier
            ? {code: data.operating_carrier.code ?? null, name: data.operating_carrier.name ?? data.operating_carrier.code ?? null}
            : null;
        segment.flightNumber = data.flight_number ?? null;
        segment.aircraft = data.aircraft
            ? {code: data.aircraft.code ?? null, name: data.aircraft.name ?? null}
            : null;
        segment.duration = data.duration ?? null;
        segment.cabin = data.cabin ?? null;

        return segment;
    }

    /**
     * @param {object|null} data
     * @returns {{iataCode: string|null, terminal: string|null, at: string|null}}
     */
    static getEnd(data) {
        return {
            iataCode: data?.iata_code ?? null,
            terminal: data?.terminal ?? null,
            at: data?.at ?? null,
        };
    }

    /**
     * @param {Array|null} data
     * @returns {FlightSegment[]}
     */
    static getCollection(data) {
        return (data ?? []).map(item => FlightSegment.getInstance(item));
    }
}

export default FlightSegment;
