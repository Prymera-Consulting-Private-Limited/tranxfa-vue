<script setup>
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import FlightOrder from '@/models/travel/flights/flight_order.js';

const {t} = useI18n();

/**
 * The order's state as a badge. The words are the api's state_label, which is
 * written for the customer, except where it says the wrong thing of a flight:
 * an unpaid hold reads "Order Confirmed", and a booking is not confirmed until
 * it is paid for (SD-2408). The colour is chosen here, from the order's state,
 * is_paid and is_ticketed.
 */
const props = defineProps({
  order: {
    type: FlightOrder,
    required: true,
  },

  /**
   * The page's clock, in milliseconds, so seats whose time to pay has run out
   * stop reading as awaiting payment at once. Without it, the time of render.
   */
  now: {
    type: Number,
    default: null,
  },
});

/**
 * Whole class strings, so Tailwind finds every one of them in the source.
 */
const TONES = {
  good: 'bg-success-50 text-success-700 ring-success-600/20',
  waiting: 'bg-warning-50 text-warning-800 ring-warning-600/20',
  bad: 'bg-danger-50 text-danger-700 ring-danger-600/20',
  quiet: 'bg-gray-100 text-gray-600 ring-gray-500/20',
};

const isReleased = computed(() => props.order.isReleased(props.now === null ? new Date() : new Date(props.now)));

const label = computed(() => {
  if (isReleased.value) {
    return t('flights.booking.releasedLabel');
  }

  if (props.order.isAwaitingPayment) {
    return t('flights.booking.awaitingPayment');
  }

  return props.order.stateLabel;
});

const tone = computed(() => {
  const order = props.order;

  if (order.isTicketed) {
    return TONES.good;
  }

  if (order.hasFailed) {
    return TONES.bad;
  }

  if (order.isCancelled || isReleased.value) {
    return TONES.quiet;
  }

  return TONES.waiting;
});
</script>

<template>
  <span v-if="label" :class="[tone, 'inline-flex items-center rounded-lg px-2 py-0.5 text-xs/5 font-medium ring-1 ring-inset']">{{ label }}</span>
</template>
