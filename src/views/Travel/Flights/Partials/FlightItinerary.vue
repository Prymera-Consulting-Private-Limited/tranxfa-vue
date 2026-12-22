<script setup>
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import FlightItinerary from '@/models/travel/flights/flight_itinerary.js';
import {cabinLabel, getDuration, localTime} from '@/composables/travel/flights/flight_utils.js';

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

const operatedBy = computed(() => {
  const names = props.itinerary.segments
      .map(segment => segment.operatingCarrier?.name)
      .filter(Boolean);

  return [...new Set(names)];
});

/**
 * Time on the ground between two flights, from one's local landing to the
 * next's local take-off at the same airport.
 *
 * @param {number} index The flight that lands.
 * @returns {string|null}
 */
function layover(index) {
  const landed = localTime(props.itinerary.segments[index]?.arrival.at);
  const leaves = localTime(props.itinerary.segments[index + 1]?.departure.at);

  if (!landed || !leaves) {
    return null;
  }

  const minutes = leaves.diff(landed, 'minutes');

  return minutes > 0 ? t('flights.itinerary.duration', {hours: Math.floor(minutes / 60), minutes: minutes % 60}) : null;
}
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
        <p :class="[itinerary.stops === 0 ? 'text-success-700' : 'text-gray-600', 'text-xs/5 font-medium']">
          {{ stopsLabel }}
          <span v-if="itinerary.connections.length" class="font-normal text-gray-500">{{ $t('flights.itinerary.via', {airports: itinerary.connections.join(', ')}) }}</span>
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
    <ol v-if="detailed" class="mt-4 space-y-3 border-t border-dashed border-gray-200 pt-4">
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
              <dd class="text-gray-700">
                {{ segment.departure.iataCode }}
                <span v-if="segment.departure.terminal" class="text-xs/5 text-gray-500"> · {{ $t('flights.itinerary.terminal', {terminal: segment.departure.terminal}) }}</span>
              </dd>
            </div>
            <div>
              <dt class="text-xs/5 text-gray-500">{{ $t('flights.itinerary.arrives') }}</dt>
              <dd class="font-medium text-gray-900 tabular-nums">{{ localTime(segment.arrival.at)?.format('ddd, D MMM, HH:mm') }}</dd>
              <dd class="text-gray-700">
                {{ segment.arrival.iataCode }}
                <span v-if="segment.arrival.terminal" class="text-xs/5 text-gray-500"> · {{ $t('flights.itinerary.terminal', {terminal: segment.arrival.terminal}) }}</span>
              </dd>
            </div>
          </dl>
        </div>
        <p v-if="index < itinerary.segments.length - 1" class="mt-3 px-4 text-xs/5 text-gray-500">
          {{ layover(index)
            ? $t('flights.itinerary.changeAtFor', {airport: segment.arrival.iataCode, time: layover(index)})
            : $t('flights.itinerary.changeAt', {airport: segment.arrival.iataCode}) }}
        </p>
      </li>
    </ol>
  </div>
</template>
