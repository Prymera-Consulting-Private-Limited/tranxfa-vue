<script setup>
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import FlightItinerary from '@/models/travel/flights/flight_itinerary.js';
import FlightSegments from '@/views/Travel/Flights/Partials/FlightSegments.vue';
import {getDuration, localTime} from '@/composables/travel/flights/flight_utils.js';

const {t} = useI18n();

/**
 * One direction of a journey: when it leaves and lands, how long it takes and
 * where it changes. With `detailed`, every flight on the way as well.
 *
 * Times are the airports' own local times, shown exactly as the airline wrote
 * them and never moved into the customer's zone.
 */
const props = defineProps({
  itinerary: {
    type: FlightItinerary,
    required: true,
  },

  /**
   * "Outbound" or "Return", where a journey has both.
   */
  label: {
    type: String,
    default: null,
  },

  detailed: {
    type: Boolean,
    default: false,
  },
});

const first = computed(() => props.itinerary.first);
const last = computed(() => props.itinerary.last);

const departure = computed(() => localTime(first.value?.departure.at));
const arrival = computed(() => localTime(last.value?.arrival.at));

/**
 * Days between the local take-off and landing dates, as airlines print "+1".
 */
const dayOffset = computed(() => {
  if (!departure.value || !arrival.value) {
    return 0;
  }

  return arrival.value.clone().startOf('day').diff(departure.value.clone().startOf('day'), 'days');
});

/**
 * @param {string|null} value
 * @returns {string|null}
 */
function durationLabel(value) {
  const duration = getDuration(value);

  return duration ? t('flights.itinerary.duration', {hours: duration.hours, minutes: duration.minutes}) : null;
}

const stopsLabel = computed(() => {
  if (props.itinerary.stops === 0) {
    return t('flights.itinerary.direct');
  }

  return t('flights.itinerary.stops', {count: props.itinerary.stops}, props.itinerary.stops);
});

const via = computed(() => {
  if (!props.itinerary.connections.length) {
    return null;
  }

  return t('flights.itinerary.via', {airports: props.itinerary.connections.join(', ')});
});

const operatedBy = computed(() => {
  const names = props.itinerary.segments
      .map(segment => segment.operatingCarrier?.name)
      .filter(Boolean);

  return [...new Set(names)];
});
</script>

<template>
  <div>
    <p v-if="label" class="mb-2 text-xs/5 font-semibold tracking-wide text-gray-500 uppercase">{{ label }}</p>
    <div class="flex items-center gap-4">
      <div class="min-w-0 text-left">
        <p class="text-lg/7 font-semibold text-gray-900 tabular-nums">{{ departure?.format('HH:mm') }}</p>
        <p class="text-sm/6 font-medium text-gray-700">{{ first?.departure.iataCode }}</p>
        <p class="text-xs/5 text-gray-500">{{ departure?.format('ddd, D MMM') }}</p>
      </div>
      <div class="flex min-w-0 flex-1 flex-col items-center text-center">
        <p class="text-xs/5 text-gray-500">{{ durationLabel(itinerary.duration) }}</p>
        <div class="relative my-1 h-px w-full bg-gray-300">
          <span
              v-for="(code, index) in itinerary.connections"
              :key="index"
              class="absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-gray-400"
              :style="{left: `${((index + 1) / (itinerary.connections.length + 1)) * 100}%`}"
              aria-hidden="true"
          />
        </div>
        <!-- "1 stop via OOL" as one message (SD-2450), with the airports in a
        quieter weight: the space between the two is the catalogue's, not the
        template's, and a language can put them the other way round. -->
        <p :class="[itinerary.stops === 0 ? 'text-success-700' : 'text-gray-600', 'text-xs/5 font-medium']">
          <i18n-t v-if="via" keypath="flights.itinerary.stopsVia" scope="global">
            <template #stops>{{ stopsLabel }}</template>
            <template #via><span class="font-normal text-gray-500">{{ via }}</span></template>
          </i18n-t>
          <template v-else>{{ stopsLabel }}</template>
        </p>
      </div>
      <div class="min-w-0 text-right">
        <p class="text-lg/7 font-semibold text-gray-900 tabular-nums">
          {{ arrival?.format('HH:mm') }}
          <sup v-if="dayOffset > 0" class="text-xs/5 font-medium text-warning-700">
            <span aria-hidden="true">+{{ dayOffset }}</span>
            <span class="sr-only">{{ $t('flights.itinerary.daysLater', {count: dayOffset}, dayOffset) }}</span>
          </sup>
        </p>
        <p class="text-sm/6 font-medium text-gray-700">{{ last?.arrival.iataCode }}</p>
        <p class="text-xs/5 text-gray-500">{{ arrival?.format('ddd, D MMM') }}</p>
      </div>
    </div>
    <p class="mt-2 text-xs/5 text-gray-500">
      {{ itinerary.carrierNames.join(', ') }}
      <!-- Another airline flying it is where the customer checks in, so it is
      always said. -->
      <span v-if="operatedBy.length" class="text-warning-800"> · {{ $t('flights.itinerary.operatedBy', {carrier: operatedBy.join(', ')}) }}</span>
    </p>
    <!-- Every flight on the way, drawn as each result's flight details draw
    them. -->
    <FlightSegments v-if="detailed" :itinerary="itinerary" class="mt-4 border-t border-dashed border-gray-200 pt-4" />
  </div>
</template>
