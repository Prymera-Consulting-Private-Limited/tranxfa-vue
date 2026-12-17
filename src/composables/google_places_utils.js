import {googleMapsApiKey} from '@/feature_flags.js';
import {loadGoogleMaps} from '@/composables/script_loader.js';
import PlacesAddress from '@/models/places_address.js';

/**
 * Google Places address search, through the Places API (New).
 *
 * This is the one module that talks to Google. The legacy Autocomplete widget
 * is closed to new projects and draws its own dropdown, which cannot take a
 * brand's colours or our catalogue's words, so suggestions are fetched here and
 * rendered by AddressAutocomplete.vue.
 */

// Fewer characters return a country's worth of streets and bill a request each.
export const ADDRESS_QUERY_MIN = 3;

// Addresses only. Without this a customer typing their street gets cafes,
// suburbs and landmarks, none of which is somewhere they can live. route is
// kept for countries where Google has streets but few numbered addresses.
const ADDRESS_TYPES = ['street_address', 'premise', 'subpremise', 'route'];

/**
 * Splits a suggestion into the runs that match what was typed and the runs that
 * do not, so the list can show the customer why each address was offered.
 *
 * @param {string} text
 * @param {Array<{startOffset: number, endOffset: number}>} matches from Google, in any order
 * @returns {Array<{text: string, match: boolean}>}
 */
export function highlightParts(text, matches) {
    const parts = [];
    let cursor = 0;

    for (const {startOffset, endOffset} of [...(matches ?? [])].sort((a, b) => a.startOffset - b.startOffset)) {
        const start = Math.max(startOffset ?? 0, cursor);
        const end = Math.min(endOffset ?? 0, text.length);
        if (end <= start) {
            continue;
        }
        if (start > cursor) {
            parts.push({text: text.slice(cursor, start), match: false});
        }
        parts.push({text: text.slice(start, end), match: true});
        cursor = end;
    }

    if (cursor < text.length) {
        parts.push({text: text.slice(cursor), match: false});
    }

    return parts;
}

let placesLibrary = null;

function places() {
    if (placesLibrary === null) {
        const key = googleMapsApiKey();

        if (key === null) {
            return Promise.reject(new Error('VITE_GOOGLE_MAPS_API_KEY is not set'));
        }

        placesLibrary = loadGoogleMaps(key).then(() => window.google.maps.importLibrary('places'));
        // Forget a failed load so the next keystroke can try again, rather than
        // replaying one network blip for the rest of the visit.
        placesLibrary.catch(() => {
            placesLibrary = null;
        });
    }

    return placesLibrary;
}

export function useGooglePlacesUtils() {
    // Google bills the keystrokes and the final details lookup as one session
    // only when they share a token, and the token ends at the details lookup.
    let sessionToken = null;

    /**
     * @param {string} query
     * @param {string|null} regionCode ISO 3166-1 alpha-2, the customer's country
     * @returns {Promise<Array<{id: string, mainText: string, secondaryText: string, prediction: object}>>}
     */
    async function suggest(query, regionCode) {
        const {AutocompleteSessionToken, AutocompleteSuggestion} = await places();

        sessionToken ??= new AutocompleteSessionToken();

        const request = {input: query, includedPrimaryTypes: ADDRESS_TYPES, sessionToken};
        if (regionCode) {
            request.includedRegionCodes = [regionCode.toLowerCase()];
        }

        const {suggestions} = await AutocompleteSuggestion.fetchAutocompleteSuggestions(request);

        return (suggestions ?? []).filter(s => s.placePrediction).map(({placePrediction}) => ({
            id: placePrediction.placeId,
            mainText: placePrediction.mainText?.text ?? placePrediction.text?.text ?? '',
            mainMatches: placePrediction.mainText?.matches ?? [],
            secondaryText: placePrediction.secondaryText?.text ?? '',
            prediction: placePrediction,
        }));
    }

    /**
     * @param {{mainText: string, prediction: object}} suggestion one returned by suggest()
     * @returns {Promise<PlacesAddress>}
     */
    async function resolve(suggestion) {
        // toPlace() carries the session token over to the details lookup itself.
        const place = suggestion.prediction.toPlace();

        try {
            await place.fetchFields({fields: ['addressComponents']});
        } finally {
            sessionToken = null;
        }

        return PlacesAddress.getInstance(place.addressComponents, suggestion.mainText);
    }

    return {suggest, resolve};
}
