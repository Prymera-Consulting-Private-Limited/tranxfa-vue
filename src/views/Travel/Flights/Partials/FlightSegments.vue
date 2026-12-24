<script setup>
import {useI18n} from 'vue-i18n';
import FlightItinerary from '@/models/travel/flights/flight_itinerary.js';
import {cabinLabel, localTime} from '@/composables/travel/flights/flight_utils.js';
import {groundMinutes} from '@/composables/travel/flights/flight_filters.js';

const {t} = useI18n();

/**
 * Every flight in one direction, in order: when and where each leaves and
 * lands, with the terminal where the airline named one, its number, airline,
 * aircraft and cabin, and who flies it when another airline does. Between two
 * flights, the change: where, how long on the ground, and a tag when the next
 * flight leaves from another terminal.
 *
 * One drawing for every screen that lists the flights: the review and the
 * booking, under the route line (FlightItinerary, detailed), and each result's
 * flight details (SD-2450).
 *
 * Times are the airports' own local times, shown exactly as the airline wrote
 * them and never moved into the customer's zone.
 */
const props = defineProps({
  itinerary: {
    type: FlightItinerary,
    required: true,
  },
});

/**
 * Time on the ground between two flights, from one's local landing to the
 * next's local take-off at the same airport. Read as the connection time
 * filter reads it (groundMinutes), on the airport's clock with no zone, so a
 * clock change in the browser's own zone never moves it and the details never
 * say a wait the filter does not judge by.
 *
 * @param {number} index The flight that lands.
 * @returns {string|null}
 */
function layover(index) {
  const minutes = groundMinutes(props.itinerary.segments[index]?.arrival.at ?? null, props.itinerary.segments[index + 1]?.departure.at ?? null);

  return minutes > 0 ? t('flights.itinerary.duration', {hours: Math.floor(minutes / 60), minutes: minutes % 60}) : null;
}

/**
 * @param {string} terminal
 * @returns {string}
 */
function terminalOf(terminal) {
  return String(terminal).trim().toUpperCase();
}

/**
 * The next flight leaves from another terminal of the airport this one lands
 * at. Said only when the airline named both terminals: one it left out may be
 * the same one, and a tag that is not true sends someone across an airport.
 *
 * @param {number} index The flight that lands.
 * @returns {boolean}
 */
function changesTerminal(index) {
  const landing = props.itinerary.segments[index]?.arrival;
  const leaving = props.itinerary.segments[index + 1]?.departure;

  if (!landing?.terminal || !leaving?.terminal || !landing.iataCode || landing.iataCode !== leaving.iataCode) {
    return false;
  }

  return terminalOf(landing.terminal) !== terminalOf(leaving.terminal);
}
</script>

<template>
  <ol class="space-y-3">
    <li v-for="(segment, index) in itinerary.segments" :key="index">
      <div class="rounded-xl bg-gray-50 px-4 py-3 ring-1 ring-gray-200">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p class="text-sm/6 font-semibold text-gray-900">{{ segment.carrier.name }} <span class="font-normal text-gray-500">{{ segment.flightNumber }}</span></p>
          <p class="text-xs/5 text-gray-500">
            <template v-if="segment.cabin">{{ cabinLabel(segment.cabin) }}</template>
            <template v-if="segment.cabin && segment.aircraft?.name"> · </template>
            <template v-if="segment.aircraft?.name">{{ segment.aircraft.name }}</template>
          </p>
        </div>
        <p v-if="segment.operatingCarrier" class="text-xs/5 text-warning-800">{{ $t('flights.itinerary.operatedBy', {carrier: segment.operatingCarrier.name}) }}</p>
        <dl class="mt-2 grid grid-cols-2 gap-3 text-sm/6">
          <div>
            <dt class="text-xs/5 text-gray-500">{{ $t('flights.itinerary.departs') }}</dt>
            <dd class="font-medium text-gray-900 tabular-nums">{{ localTime(segment.departure.at)?.format('ddd, D MMM, HH:mm') }}</dd>
            <!-- The code in an element of its own, so the space before the
            terminal is the one the terminal's span holds and no other. -->
            <dd class="text-gray-700">
              <span>{{ segment.departure.iataCode }}</span>
              <span v-if="segment.departure.terminal" class="text-xs/5 text-gray-500"> · {{ $t('flights.itinerary.terminal', {terminal: segment.departure.terminal}) }}</span>
            </dd>
          </div>
          <div>
            <dt class="text-xs/5 text-gray-500">{{ $t('flights.itinerary.arrives') }}</dt>
            <dd class="font-medium text-gray-900 tabular-nums">{{ localTime(segment.arrival.at)?.format('ddd, D MMM, HH:mm') }}</dd>
            <dd class="text-gray-700">
              <span>{{ segment.arrival.iataCode }}</span>
              <span v-if="segment.arrival.terminal" class="text-xs/5 text-gray-500"> · {{ $t('flights.itinerary.terminal', {terminal: segment.arrival.terminal}) }}</span>
            </dd>
          </div>
        </dl>
      </div>
      <!-- The change to the next flight: where, for how long, and whether it
      leaves from another terminal. -->
      <div v-if="index < itinerary.segments.length - 1" class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4">
        <p class="text-xs/5 text-gray-500">
          {{ layover(index)
            ? $t('flights.itinerary.changeAtFor', {airport: segment.arrival.iataCode, time: layover(index)})
            : $t('flights.itinerary.changeAt', {airport: segment.arrival.iataCode}) }}
        </p>
        <span v-if="changesTerminal(index)" class="inline-flex items-center rounded-lg bg-warning-50 px-2 py-0.5 text-xs/5 font-medium text-warning-800 ring-1 ring-warning-200">{{ $t('flights.itinerary.changeOfTerminal') }}</span>
      </div>
    </li>
  </ol>
</template>
