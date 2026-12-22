<script setup>
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import {ClockIcon, PaperAirplaneIcon, UserGroupIcon} from '@heroicons/vue/24/outline';
import FlightOrder from '@/models/travel/flights/flight_order.js';
import FlightOrderState from '@/views/Travel/Flights/Partials/FlightOrderState.vue';
import {localTime} from '@/composables/travel/flights/flight_utils.js';

/**
 * One flight order on the bookings list: where to, when, who, and what state
 * it is in. The whole card opens the booking through the route's link,
 * stretched over it.
 */
const props = defineProps({
  order: {
    type: FlightOrder,
    required: true,
  },
});

const {t} = useI18n();

// Local time at the departure airport, as the airline wrote it. The offset the
// list stamps on it is not true and is dropped.
const departs = computed(() => localTime(props.order.flight.departsAt));

/**
 * The api's one description for every kind of order says an unpaid hold, and
 * a paid booking waiting for tickets, are "being prepared for delivery". The
 * badge says the first (SD-2408); the second is said for a flight. A list row
 * carries no pay_by, so no time left is shown here.
 */
const description = computed(() => {
  if (props.order.isAwaitingPayment) {
    return null;
  }

  return props.order.isAwaitingTickets ? t('flights.booking.ticketsBeingIssued') : props.order.stateDescription;
});
</script>

<template>
  <article class="group relative overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xs transition duration-200 hover:border-gray-300 hover:shadow-lg hover:shadow-gray-200/70">
    <div class="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
      <div class="min-w-0 flex-1">
        <h3 class="flex items-center gap-2 text-base font-semibold text-gray-900 transition group-hover:text-brand-800">
          <PaperAirplaneIcon class="size-4 shrink-0 text-gray-400" aria-hidden="true" />
          <RouterLink
              :to="{name: 'flightBooking', params: {id: order.id}}"
              class="after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >{{ order.flight.route ?? order.reference }}</RouterLink>
        </h3>
        <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm/6 text-gray-600">
          <span v-if="departs">{{ $t('flights.bookings.departs', {when: departs.format('ddd, D MMM YYYY, HH:mm')}) }}</span>
          <span v-if="order.flight.travellers" class="inline-flex items-center gap-1.5">
            <UserGroupIcon class="size-4 shrink-0 text-gray-400" aria-hidden="true" />
            {{ $t('flights.travellers.summary', {count: order.flight.travellers}, order.flight.travellers) }}
          </span>
        </div>
        <p v-if="order.flight.recordLocator" class="mt-1.5 text-sm/6 text-gray-500">{{ $t('flights.bookings.airlineReference', {reference: order.flight.recordLocator}) }}</p>
        <FlightOrderState :order="order" class="mt-3" />
        <p v-if="description" class="mt-2 text-xs/5 text-gray-500">{{ description }}</p>
        <!-- A waiting payment holds the customer's deposit account, so the
        booking it belongs to has to be findable from the list. -->
        <p v-if="order.openPayment" class="mt-3 inline-flex flex-wrap items-center gap-x-1.5 rounded-lg bg-warning-50 px-2.5 py-1 text-xs/5 font-medium text-warning-800 ring-1 ring-warning-200 ring-inset">
          <ClockIcon class="size-3.5 shrink-0" aria-hidden="true" />
          {{ $t('travel.paymentWaiting', {amount: order.openPayment.amount.currencyPrefixed}) }}
        </p>
      </div>
      <div class="shrink-0 sm:text-right">
        <p class="text-xs/5 font-medium tracking-wide text-gray-500 uppercase">{{ $t('account.total') }}</p>
        <p class="mt-1 text-xl font-semibold tracking-tight text-gray-900">{{ order.total?.currencyPrefixed }}</p>
        <p v-if="order.reference" class="mt-1 text-xs/5 text-gray-500">{{ order.reference }}</p>
      </div>
    </div>
  </article>
</template>
