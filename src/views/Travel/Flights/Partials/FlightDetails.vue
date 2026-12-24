<script setup>
import FlightOffer from '@/models/travel/flights/flight_offer.js';
import FlightSegments from '@/views/Travel/Flights/Partials/FlightSegments.vue';
import FlightFareSummary from '@/views/Travel/Flights/Partials/FlightFareSummary.vue';
import {firstCabin} from '@/composables/travel/flights/fare_lines.js';

/**
 * One result's flight details (SD-2450), opened from its card: every flight's
 * times, airports and terminals, number, airline, aircraft and cabin, the time
 * on the ground between them, and then what the fare is.
 *
 * The flights are drawn by FlightSegments, as the review and the booking draw
 * them, and the fare by FlightFareSummary, as the fare options draw it. A
 * search offer's refund and change are NOT_STATED, so here the fare says its
 * name and its bag and nothing at all about refunds or changes. A flight from
 * the schedule has no fare until it is quoted, and shows its flights alone.
 */
defineProps({
  offer: {
    type: FlightOffer,
    required: true,
  },
});
</script>

<template>
  <div class="space-y-5">
    <div v-for="(itinerary, index) in offer.itineraries" :key="index" class="space-y-2">
      <p v-if="offer.itineraries.length > 1" class="text-xs/5 font-semibold tracking-wide text-gray-500 uppercase">{{ index === 0 ? $t('flights.itinerary.outbound') : $t('flights.itinerary.return') }}</p>
      <FlightSegments :itinerary="itinerary" />
    </div>
    <FlightFareSummary
        v-if="offer.fare"
        :fare="offer.fare"
        :cabin="firstCabin(offer.itineraries)"
        :label="$t('flights.details.fare')"
        class="border-t border-gray-100 pt-5"
    />
  </div>
</template>
