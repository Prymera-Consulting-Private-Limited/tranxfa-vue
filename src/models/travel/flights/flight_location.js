/**
 * An airport the lookup offers, or the airport block a search answers with.
 * The code is what every search call takes as its origin and destination.
 */
class FlightLocation {
    /**
     * @type {string|null}
     */
    iataCode = null;

    /**
     * @type {string|null}
     */
    name = null;

    /**
     * @type {string|null}
     */
    cityName = null;

    /**
     * @type {string|null}
     */
    countryCode = null;

    /**
     * AIRPORT or CITY.
     *
     * @type {string|null}
     */
    kind = null;

    /**
     * @param {object|null} data
     * @returns {FlightLocation|null}
     */
    static getInstance(data) {
        if (!data?.iata_code) {
            return null;
        }

        const location = new FlightLocation();

        location.iataCode = data.iata_code;
        location.name = data.name ?? null;
        location.cityName = data.city_name ?? null;
        location.countryCode = data.country_code ?? null;
        location.kind = data.kind ?? null;

        return location;
    }

    /**
     * @param {Array|null} data
     * @returns {FlightLocation[]}
     */
    static getCollection(data) {
        return (data ?? []).map(item => FlightLocation.getInstance(item)).filter(Boolean);
    }
}

export default FlightLocation;
