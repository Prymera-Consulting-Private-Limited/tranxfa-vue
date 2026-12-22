<script setup>
import Spinner from '@/components/Spinner.vue';
import FlightOffer from '@/models/travel/flights/flight_offer.js';
import FlightItinerary from '@/views/Travel/Flights/Partials/FlightItinerary.vue';
import {cabinLabel} from '@/composables/travel/flights/flight_utils.js';
import {ArrowLeftIcon} from '@heroicons/vue/24/outline';

/**
 * The airline's own options on a fare the customer chose: more bags, a
 * changeable ticket, a better cabin. Shown only when there are some; an empty
 * answer is the common case and skips this step altogether.
 *
 * The api names no brand for an option, so each is told apart by what it does
 * carry: its cabin and its price. The fare the customer picked comes first.
 */
defineProps({
  offer: {
    type: FlightOffer,
    required: true,
  },

  /**
   * @type {FlightOffer[]}
   */
  fares: {
    type: Array,
    required: true,
  },

  /**
   * The id being priced, whose button waits.
   */
  busyId: {
    type: String,
    default: null,
  },
});

defineEmits(['select', 'back']);

/**
 * The cabins a fare puts the customer in, each once, in the order flown.
 *
 * @param {FlightOffer} fare
 * @returns {string}
 */
function cabins(fare) {
  const names = fare.itineraries
      .flatMap(itinerary => itinerary.segments.map(segment => cabinLabel(segment.cabin)))
      .filter(Boolean);

  return [...new Set(names)].join(', ');
}
</script>

<template>
  <section class="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-gray-200">
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-4">
      <div>
        <h2 class="text-base font-semibold text-gray-900">{{ $t('flights.fares.title') }}</h2>
        <p class="mt-0.5 text-sm/6 text-gray-500">{{ $t('flights.fares.intro') }}</p>
      </div>
      <button
          type="button"
          @click="$emit('back')"
          class="flex cursor-pointer items-center gap-1.5 text-sm/6 font-medium text-gray-600 transition hover:text-gray-900"
      >
        <ArrowLeftIcon class="size-4" aria-hidden="true" />{{ $t('flights.fares.back') }}</button>
    </header>
    <div class="space-y-4 border-b border-gray-100 px-5 py-4">
      <FlightItinerary
          v-for="(itinerary, index) in offer.itineraries"
          :key="index"
          :itinerary="itinerary"
          :label="offer.itineraries.length > 1 ? (index === 0 ? $t('flights.itinerary.outbound') : $t('flights.itinerary.return')) : null"
      />
    </div>
    <ul class="divide-y divide-gray-100">
      <li v-for="(fare, index) in [offer, ...fares]" :key="fare.id" class="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
        <div class="min-w-0">
          <p class="text-sm/6 font-medium text-gray-900">
            {{ cabins(fare) || $t('flights.fares.option', {number: index + 1}) }}
            <span v-if="index === 0" class="ml-1 inline-flex items-center rounded-lg bg-gray-100 px-2 py-0.5 text-xs/5 font-medium text-gray-600">{{ $t('flights.fares.yourChoice') }}</span>
          </p>
          <p class="text-xs/5 text-gray-500">{{ $t('flights.offer.totalForEveryone') }}</p>
        </div>
        <div class="flex items-center gap-4">
          <p class="text-base font-semibold text-gray-900 tabular-nums">{{ fare.total?.currencyPrefixed }}</p>
          <button
              type="button"
              :disabled="busyId !== null"
              @click="$emit('select', fare)"
              class="flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-2 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Spinner v-if="busyId === fare.id" class="size-4" />
            {{ busyId === fare.id ? $t('flights.offer.checkingPrice') : $t('flights.offer.select') }}
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>
