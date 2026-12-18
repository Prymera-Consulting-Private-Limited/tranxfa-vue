/**
 * An address picked from Google Places, in the customer profile's terms.
 *
 * Google answers with a list of typed parts rather than lines, and which parts
 * appear varies by country, so the city in particular has to be looked for in
 * several places.
 */
class PlacesAddress {
    /**
     * @type {string}
     */
    addressLine1 = '';

    /**
     * @type {string}
     */
    city = '';

    /**
     * @type {string}
     */
    region = '';

    /**
     * @type {string}
     */
    postcode = '';

    /**
     * @param {Array<{longText: string|null, shortText: string|null, types: string[]}>} components
     *        Place.addressComponents from the Places API (New)
     * @param {string} fallbackLine1 the suggestion's main text, for a place with no street
     * @returns {PlacesAddress}
     */
    static getInstance(components, fallbackLine1 = '') {
        const address = new PlacesAddress();
        const part = (type) => (components ?? []).find(c => c.types?.includes(type))?.longText ?? '';

        const street = [part('street_number'), part('route')].filter(Boolean).join(' ');

        address.addressLine1 = street || part('premise') || fallbackLine1 || '';
        // locality is absent for much of the UK, which files towns under
        // postal_town, and for some city districts, which only carry a sublocality.
        address.city = part('locality') || part('postal_town') || part('sublocality_level_1')
            || part('sublocality') || part('administrative_area_level_2');
        // The full name ("Victoria", not "VIC"), which is a product decision:
        // it reads the way a customer types the field by hand.
        address.region = part('administrative_area_level_1');
        address.postcode = part('postal_code');

        return address;
    }

    /**
     * The values keyed by the backend's attribute names.
     *
     * Line 2 is left out on purpose. Google cannot say which unit or flat the
     * customer lives in, and overwriting what they typed there would lose it.
     * Every other part is written even when empty, so a postcode from the
     * previous address cannot survive into the new one.
     *
     * @returns {Object<string, string>}
     */
    toAttributes() {
        return {
            'address.address_line_1': this.addressLine1,
            'address.city': this.city,
            'address.region': this.region,
            'address.postcode': this.postcode,
        };
    }
}

export default PlacesAddress;
