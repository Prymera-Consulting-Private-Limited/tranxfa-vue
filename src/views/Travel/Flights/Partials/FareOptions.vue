<script setup>
import {computed} from 'vue';
import Spinner from '@/components/Spinner.vue';
import FlightOffer from '@/models/travel/flights/flight_offer.js';
import FlightItinerary from '@/views/Travel/Flights/Partials/FlightItinerary.vue';
import FlightFareSummary from '@/views/Travel/Flights/Partials/FlightFareSummary.vue';
import {cabinLabel} from '@/composables/travel/flights/flight_utils.js';
import {firstCabin, groupByCabin} from '@/composables/travel/flights/fare_lines.js';
import {ArrowLeftIcon} from '@heroicons/vue/24/outline';

/**
 * The airline's own options on a fare the customer chose: more bags, a
 * changeable ticket, a better cabin. Shown only when there are some; an empty
 * answer is the common case and skips this step altogether.
 *
 * SD-2438: each option is a card that says what the fare is - its name, its
 * bag, its changes and refunds as the airline marked them - so they can be
 * compared side by side, grouped by cabin. The fare the customer chose on the
 * results comes first in its cabin, drawn from that offer's own fare; the
 * rest are the airline's options as sent, none of them merged with it even
 * where the names look alike. Every price is the fare's own total.
 */
const props = defineProps({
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
 * The chosen fare and then the options, each keyed by where it came from so
 * two that share an id still draw as two.
 */
const entries = computed(() => [
  {key: 'chosen', fare: props.offer, chosen: true, number: 1},
  ...props.fares.map((fare, index) => ({key: `option-${index}`, fare, chosen: false, number: index + 2})),
]);

const groups = computed(() => groupByCabin(entries.value, entry => entry.fare));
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
    <!-- SD-2438: side by side as cards, a group per cabin, the customer's own
    outlined. -->
    <div class="space-y-6 px-5 py-5">
      <section v-for="group in groups" :key="group.cabin ?? 'none'">
        <!-- Every cabin is named, even when it is the only one: the fares'
        own names are often airline codes ("Lt", "Fl") that say nothing about
        the cabin. "Other fares" heads fares with no cabin only beside a named
        group, where it has something to set them apart from. -->
        <h3 v-if="group.cabin || groups.length > 1" class="mb-3 text-sm/6 font-semibold text-gray-900">{{ group.cabin ? cabinLabel(group.cabin) : $t('flights.fares.otherCabin') }}</h3>
        <!-- Columns by the room the cards get, not the viewport: the page is
        narrow until lg and wide after it. At least 15rem each keeps "Checking
        the price…" on one line; one column on a phone. -->
        <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-4">
          <li
              v-for="entry in group.items"
              :key="entry.key"
              :class="[entry.chosen ? 'border-brand-700' : 'border-gray-200 hover:border-gray-300', 'flex min-w-0 flex-col gap-4 rounded-xl border bg-white p-4 transition']"
          >
            <div class="flex flex-col items-start gap-2">
              <span v-if="entry.chosen" class="inline-flex items-center rounded-lg bg-gray-100 px-2 py-0.5 text-xs/5 font-medium text-gray-600">{{ $t('flights.fares.yourChoice') }}</span>
              <FlightFareSummary
                  :fare="entry.fare.fare"
                  :cabin="firstCabin(entry.fare.itineraries)"
                  :fallback-title="$t('flights.fares.option', {number: entry.number})"
              />
            </div>
            <div class="mt-auto space-y-3 border-t border-gray-100 pt-4">
              <div>
                <p class="text-base font-semibold text-gray-900 tabular-nums">{{ entry.fare.total?.currencyPrefixed }}</p>
                <p class="text-xs/5 text-gray-500">{{ $t('flights.offer.totalForEveryone') }}</p>
              </div>
              <button
                  type="button"
                  :disabled="busyId !== null"
                  @click="$emit('select', entry.fare)"
                  class="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-2 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Spinner v-if="busyId === entry.fare.id" class="size-4" />
                {{ busyId === entry.fare.id ? $t('flights.offer.checkingPrice') : $t('flights.offer.select') }}
              </button>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>
