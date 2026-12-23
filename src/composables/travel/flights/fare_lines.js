import i18n from '@/i18n.js';
import {cabinLabel, TRAVEL_CLASSES} from '@/composables/travel/flights/flight_utils.js';

const t = (...args) => i18n.global.t(...args);

/**
 * What a fare says about itself, in words (SD-2438). Every screen that draws a
 * fare - the fare options, the review, the booking - takes its words from here
 * and from nowhere else, so they cannot drift apart.
 *
 * Four rules, from the backend's handout, and tests/flight-fares.spec.js holds
 * each of them:
 *
 * 1. NOT_STATED is not a no. It gets no line at all, and neither does any
 *    marking this file does not know, so a value added later says nothing
 *    rather than something untrue. Nothing here ever says a fare cannot be
 *    refunded or changed.
 * 2. FEE carries no amount, so none is shown and none is guessed.
 * 3. These are the airline's markings, not our promise, so the words are the
 *    handout's own and promise nothing more.
 * 4. A quote or order made before SD-2438 has no fare. That draws nothing.
 */

/**
 * How the airline marked a refund or a change.
 */
export const FARE_MARKING = Object.freeze({
    NO_FEE: 'NO_FEE',
    FEE: 'FEE',
    NOT_STATED: 'NOT_STATED',
});

/**
 * KG and LB have words of their own; any other unit is shown as sent.
 *
 * @param {string} unit
 * @returns {string}
 */
export function weightUnitLabel(unit) {
    switch (String(unit).toUpperCase()) {
        case 'KG':
            return t('flights.fare.weightUnit.KG');

        case 'LB':
            return t('flights.fare.weightUnit.LB');

        default:
            return unit;
    }
}

/**
 * "No checked bag", "1 checked bag", "2 checked bags" or "20 kg checked bag".
 * Null when the airline said nothing about bags, or gave a weight with no unit
 * to read it by.
 *
 * @param {{pieces: number|null, weight: number|null, weightUnit: string|null}|null} bags
 * @returns {string|null}
 */
export function bagLine(bags) {
    if (!bags) {
        return null;
    }

    if (bags.pieces !== null && bags.pieces !== undefined) {
        return bags.pieces === 0
            ? t('flights.fare.noCheckedBag')
            : t('flights.fare.checkedBags', {count: bags.pieces}, bags.pieces);
    }

    if (bags.weight !== null && bags.weight !== undefined && bags.weightUnit) {
        return t('flights.fare.checkedBagWeight', {weight: bags.weight, unit: weightUnitLabel(bags.weightUnit)});
    }

    return null;
}

/**
 * @param {string|null} marking
 * @returns {string|null}
 */
export function changeLine(marking) {
    switch (marking) {
        case FARE_MARKING.NO_FEE:
            return t('flights.fare.freeChanges');

        case FARE_MARKING.FEE:
            return t('flights.fare.changesForFee');

        // NOT_STATED, or anything new: the airline said nothing, so neither do we.
        default:
            return null;
    }
}

/**
 * @param {string|null} marking
 * @returns {string|null}
 */
export function refundLine(marking) {
    switch (marking) {
        case FARE_MARKING.NO_FEE:
            return t('flights.fare.refundable');

        case FARE_MARKING.FEE:
            return t('flights.fare.refundableForFee');

        // NOT_STATED, or anything new: the airline said nothing, so neither do we.
        default:
            return null;
    }
}

/**
 * The short lines under a fare's name, in the order they are read: the bag,
 * the change, the refund, each only when it has something to say, then the
 * note that the fare is the first flight's when the flights are on different
 * fares. Empty for no fare.
 *
 * kind names the line for the icon drawn beside it; it is not copy.
 *
 * @param {import('@/models/travel/flights/flight_fare.js').default|null} fare
 * @returns {Array<{kind: string, text: string}>}
 */
export function fareLines(fare) {
    if (!fare) {
        return [];
    }

    const lines = [];
    const bag = bagLine(fare.checkedBags);
    const change = changeLine(fare.change);
    const refund = refundLine(fare.refund);

    if (bag) {
        lines.push({kind: fare.checkedBags.pieces === 0 ? 'noCheckedBag' : 'checkedBag', text: bag});
    }

    if (change) {
        lines.push({kind: 'change', text: change});
    }

    if (refund) {
        lines.push({kind: 'refund', text: refund});
    }

    if (fare.variesByFlight) {
        lines.push({kind: 'variesByFlight', text: t('flights.fare.variesByFlight')});
    }

    return lines;
}

/**
 * The cabin of the first flight that names one, for a fare that names none.
 *
 * @param {import('@/models/travel/flights/flight_itinerary.js').default[]} itineraries
 * @returns {string|null}
 */
export function firstCabin(itineraries) {
    return (itineraries ?? [])
        .flatMap(itinerary => itinerary.segments)
        .map(segment => segment.cabin)
        .find(Boolean) ?? null;
}

/**
 * A fare's title: its name as the airline sent it, or its cabin when it has
 * none. `cabin` is the flights' own cabin, for a fare that names none either.
 *
 * @param {import('@/models/travel/flights/flight_fare.js').default|null} fare
 * @param {string|null} cabin
 * @returns {string|null}
 */
export function fareTitle(fare, cabin = null) {
    return fare?.name ?? cabinLabel(fare?.cabin ?? cabin) ?? null;
}

/**
 * The cabin a fare option sits in: its fare's, or its flights' where the fare
 * names none. Null when neither says.
 *
 * @param {import('@/models/travel/flights/flight_offer.js').default} offer
 * @returns {string|null}
 */
export function fareCabin(offer) {
    return offer.fare?.cabin ?? firstCabin(offer.itineraries);
}

/**
 * Fare options side by side, a group per cabin: economy, premium economy,
 * business, first, then any cabin the supplier names that is not one of
 * those, then the ones with no cabin at all. Inside a group the order is the
 * order given.
 *
 * @template T
 * @param {T[]} items
 * @param {(item: T) => import('@/models/travel/flights/flight_offer.js').default} offerOf
 * @returns {Array<{cabin: string|null, items: T[]}>}
 */
export function groupByCabin(items, offerOf = item => item) {
    const groups = new Map();

    for (const item of items) {
        const cabin = fareCabin(offerOf(item));

        if (!groups.has(cabin)) {
            groups.set(cabin, []);
        }

        groups.get(cabin).push(item);
    }

    const rank = (cabin) => {
        if (cabin === null) {
            return TRAVEL_CLASSES.length + 1;
        }

        const index = TRAVEL_CLASSES.indexOf(cabin);

        return index === -1 ? TRAVEL_CLASSES.length : index;
    };

    return [...groups.entries()]
        .map(([cabin, grouped]) => ({cabin, items: grouped}))
        .sort((a, b) => rank(a.cabin) - rank(b.cabin));
}
