<script setup>
import {computed} from 'vue';
import FlightFare from '@/models/travel/flights/flight_fare.js';
import {fareLines, fareTitle} from '@/composables/travel/flights/fare_lines.js';
import {cabinLabel} from '@/composables/travel/flights/flight_utils.js';
import {
  ArrowPathIcon,
  BriefcaseIcon,
  InformationCircleIcon,
  NoSymbolIcon,
  ReceiptRefundIcon,
} from '@heroicons/vue/24/outline';

/**
 * What a fare is (SD-2438): its name, then up to three short lines - the bag,
 * the change, the refund - and a note when the flights are on different
 * fares. The same on the fare options, the review and the booking, because
 * the words come from fare_lines.js and the fare is written down when it is
 * quoted.
 *
 * With no fare (a quote or order made before SD-2438) and nothing else to go
 * on, it draws nothing at all: no heading, no empty box.
 */
const props = defineProps({
  /**
   * @type {FlightFare|null}
   */
  fare: {
    type: FlightFare,
    default: null,
  },

  /**
   * The flights' own cabin, for a fare that names none.
   */
  cabin: {
    type: String,
    default: null,
  },

  /**
   * Once the fare is chosen, its cabin is said beside its name.
   */
  showsCabin: {
    type: Boolean,
    default: false,
  },

  /**
   * A small heading above the name, "Your fare".
   */
  label: {
    type: String,
    default: null,
  },

  /**
   * The title when neither the fare nor the flights name anything.
   */
  fallbackTitle: {
    type: String,
    default: null,
  },
});

// Heroicons has no suitcase, so a checked bag is a briefcase, and no bag is
// the "none" mark rather than a briefcase struck through, which it lacks too.
const ICONS = Object.freeze({
  noCheckedBag: NoSymbolIcon,
  checkedBag: BriefcaseIcon,
  change: ArrowPathIcon,
  refund: ReceiptRefundIcon,
  variesByFlight: InformationCircleIcon,
});

const title = computed(() => fareTitle(props.fare, props.cabin) ?? props.fallbackTitle);

// Beside the name only: a fare with no name is already titled by its cabin.
const cabinBeside = computed(() => {
  if (!props.showsCabin || !props.fare?.name) {
    return null;
  }

  return cabinLabel(props.fare.cabin ?? props.cabin);
});

const lines = computed(() => fareLines(props.fare));
</script>

<template>
  <!-- max-w-full: in a card that does not stretch it, a long name with no
  spaces would otherwise widen this past the card instead of wrapping. -->
  <div v-if="title || lines.length" class="flex min-w-0 max-w-full flex-col gap-2">
    <!-- The label heads the lines too, when nothing names the fare. -->
    <div v-if="label || title">
      <p v-if="label" class="text-xs/5 font-medium tracking-wide text-gray-500 uppercase">{{ label }}</p>
      <p v-if="title" class="text-sm/6 font-semibold break-words text-gray-900">
        {{ title }}<span v-if="cabinBeside" class="font-normal text-gray-500"> · {{ cabinBeside }}</span>
      </p>
    </div>
    <ul v-if="lines.length" class="space-y-1.5">
      <li v-for="line in lines" :key="line.kind" class="flex items-start gap-2 text-sm/6 text-gray-600">
        <component :is="ICONS[line.kind]" class="mt-1 size-4 shrink-0 text-gray-400" aria-hidden="true" />
        <span>{{ line.text }}</span>
      </li>
    </ul>
  </div>
</template>
