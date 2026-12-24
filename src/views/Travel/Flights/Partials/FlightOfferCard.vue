<script setup>
import {ref, useId} from 'vue';
import Spinner from '@/components/Spinner.vue';
import FlightOffer from '@/models/travel/flights/flight_offer.js';
import FlightItinerary from '@/views/Travel/Flights/Partials/FlightItinerary.vue';
import FlightDetails from '@/views/Travel/Flights/Partials/FlightDetails.vue';
import {ChevronDownIcon} from '@heroicons/vue/24/outline';

/**
 * One fare from a search, or one flight from a schedule. A priced fare shows
 * its price as a guide: the quote that follows confirms it or corrects it. A
 * flight from the schedule has no price until it is quoted.
 *
 * SD-2450: its flight details open under it, closed until asked for.
 */
defineProps({
  offer: {
    type: FlightOffer,
    required: true,
  },

  /**
   * This card's choice is being priced, so its button waits.
   */
  isBusy: {
    type: Boolean,
    default: false,
  },

  /**
   * Another card's choice is being priced, so nothing else can be chosen.
   */
  disabled: {
    type: Boolean,
    default: false,
  },
});

defineEmits(['select']);

const isOpen = ref(false);

// Names the panel for the button that opens it, one per card on the page.
const panelId = useId();
</script>

<template>
  <article class="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-gray-200">
    <div class="flex flex-col gap-4 p-5 md:flex-row md:items-center md:gap-6">
      <div class="min-w-0 flex-1 space-y-4">
        <FlightItinerary
            v-for="(itinerary, index) in offer.itineraries"
            :key="index"
            :itinerary="itinerary"
            :label="offer.itineraries.length > 1 ? (index === 0 ? $t('flights.itinerary.outbound') : $t('flights.itinerary.return')) : null"
        />
      </div>
      <div class="flex shrink-0 flex-row items-center justify-between gap-4 border-t border-gray-100 pt-4 md:w-44 md:flex-col md:items-end md:border-t-0 md:border-l md:pt-0 md:pl-6">
        <div class="md:text-right">
          <template v-if="offer.isPriced">
            <p class="text-xl/7 font-semibold text-gray-900 tabular-nums">{{ offer.total.currencyPrefixed }}</p>
            <p class="text-xs/5 text-gray-500">{{ $t('flights.offer.totalForEveryone') }}</p>
          </template>
          <p v-else class="text-sm/6 text-gray-500">{{ $t('flights.offer.pricedWhenChosen') }}</p>
          <p v-if="offer.seatsRemaining !== null" class="mt-1 text-xs/5 font-medium text-warning-700">
            {{ $t('flights.offer.seatsLeft', {count: offer.seatsRemaining}, offer.seatsRemaining) }}
          </p>
        </div>
        <button
            type="button"
            :disabled="isBusy || disabled"
            @click="$emit('select', offer)"
            class="flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60 md:w-full"
        >
          <Spinner v-if="isBusy" class="size-4" />
          {{ isBusy ? $t('flights.offer.checkingPrice') : $t('flights.offer.select') }}
        </button>
      </div>
    </div>
    <!-- SD-2450: the flights one by one, and what the fare is. The panel is
    always in the page so the button always names it; what is in it is drawn
    only once it is opened. -->
    <div class="border-t border-gray-100 px-5 py-3">
      <button
          type="button"
          :aria-expanded="isOpen"
          :aria-controls="panelId"
          @click="isOpen = !isOpen"
          class="inline-flex cursor-pointer items-center gap-1 rounded-lg text-sm/6 font-medium text-brand-700 transition hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {{ $t('flights.details.title') }}
        <ChevronDownIcon :class="[isOpen ? 'rotate-180' : '', 'size-4 transition']" aria-hidden="true" />
      </button>
      <div :id="panelId">
        <FlightDetails v-if="isOpen" :offer="offer" class="mt-3" />
      </div>
    </div>
  </article>
</template>
