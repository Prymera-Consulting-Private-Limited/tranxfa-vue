import FlightSegment from "@/models/travel/flights/flight_segment.js";

/**
 * One direction of a journey: out, or back. A return fare has two.
 */
class FlightItinerary {
    /**
     * ISO 8601, door to door including connections. Can be null.
     *
     * @type {string|null}
     */
    duration = null;

    /**
     * Connections on the way: the number of segments less one.
     *
     * @type {number}
     */
    stops = 0;

    /**
     * @type {FlightSegment[]}
     */
    segments = [];

    /**
     * @returns {FlightSegment|null}
     */
    get first() {
        return this.segments[0] ?? null;
    }

    /**
     * @returns {FlightSegment|null}
     */
    get last() {
        return this.segments.at(-1) ?? null;
    }

    /**
     * The airlines selling this direction, each once, in the order they fly.
     *
     * @returns {string[]}
     */
    get carrierNames() {
        return [...new Set(this.segments.map(segment => segment.carrier.name).filter(Boolean))];
    }

    /**
     * The airports changed at, in order.
     *
     * @returns {string[]}
     */
    get connections() {
        return this.segments.slice(0, -1).map(segment => segment.arrival.iataCode).filter(Boolean);
    }

    static getInstance(data) {
        const itinerary = new FlightItinerary();

        itinerary.segments = FlightSegment.getCollection(data?.segments);
        itinerary.duration = data?.duration ?? null;
        itinerary.stops = Number.isInteger(data?.stops) ? data.stops : Math.max(itinerary.segments.length - 1, 0);

        return itinerary;
    }

    /**
     * @param {Array|null} data
     * @returns {FlightItinerary[]}
     */
    static getCollection(data) {
        return (data ?? []).map(item => FlightItinerary.getInstance(item));
    }
}

export default FlightItinerary;
