<script setup>
import {computed, onUnmounted, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {useI18n} from 'vue-i18n';
import moment from 'moment';
import CustomerLayout from '@/components/CustomerLayout.vue';
import BookingPayments from '@/views/Travel/Bookings/Partials/BookingPayments.vue';
import DepositAccountDetails from '@/views/Travel/Bookings/Partials/DepositAccountDetails.vue';
import FlightItinerary from '@/views/Travel/Flights/Partials/FlightItinerary.vue';
import FlightPriceLines from '@/views/Travel/Flights/Partials/FlightPriceLines.vue';
import FlightFareSummary from '@/views/Travel/Flights/Partials/FlightFareSummary.vue';
import FlightCancellation from '@/views/Travel/Flights/Partials/FlightCancellation.vue';
import FlightOrderState from '@/views/Travel/Flights/Partials/FlightOrderState.vue';
import PayByCountdown from '@/views/Travel/Flights/Partials/PayByCountdown.vue';
import FlightSeatsReleased from '@/views/Travel/Flights/Partials/FlightSeatsReleased.vue';
import {usePayBy} from '@/composables/travel/flights/pay_by.js';
import FlightOrder from '@/models/travel/flights/flight_order.js';
import FlightDisruption from '@/models/travel/flights/flight_disruption.js';
import {PRODUCT} from '@/licensed_products.js';
import {safeReturnTo} from '@/composables/return_to.js';
import {getCustomerMessage, reportUnexpectedError} from '@/composables/api_utils.js';
import {orderRoutes, useOrderUtils} from '@/composables/travel/order_utils.js';
import {FLIGHT_ORDER_POLL_MS} from '@/composables/travel/flights/flight_utils.js';
import {firstCabin} from '@/composables/travel/flights/fare_lines.js';
import {customerChannel, leaveCustomerChannel} from '@/realtime.js';
import {
  CheckCircleIcon,
  ChevronLeftIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  TicketIcon,
  XCircleIcon,
} from '@heroicons/vue/24/outline';

const {t} = useI18n();

const props = defineProps({
  orderId: {
    type: String,
    required: true,
  },
});

const route = useRoute();
const router = useRouter();

const routes = orderRoutes(PRODUCT.FLIGHTS);

const {getOrder} = useOrderUtils(PRODUCT.FLIGHTS);

/**
 * @type {import('vue').Ref<FlightOrder|null>}
 */
const order = ref(null);

const isLoading = ref(true);
const hasFailed = ref(false);
const failureMessage = ref(null);

// The time to pay runs out while the page is open (SD-2408): it is counted
// down, and the order is read again when it reaches zero.
const {now, secondsLeft, isReleased} = usePayBy(order, () => load({quiet: true}));

const canPay = computed(() => order.value?.canPay(new Date(now.value)) ?? false);

/**
 * The words under the status. The api writes one description for every kind
 * of order, and for a flight it says the wrong thing: an unpaid hold reads
 * "confirmed and being prepared for delivery", and so does a paid one waiting
 * for its tickets. Where the banner below says what is true, those are not
 * shown, or are said for a flight.
 */
const description = computed(() => {
  const current = order.value;

  if (!current || isReleased.value || current.isAwaitingPayment) {
    return null;
  }

  return current.isAwaitingTickets ? t('flights.booking.ticketsBeingIssued') : current.stateDescription;
});

/**
 * Cancelling is offered on a paid booking only (SD-2408). A customer who backs
 * out before paying just leaves, and the time to pay gives the seats back. A
 * cancellation already asked for is still shown, whatever was paid.
 */
const showsCancellation = computed(() => {
  const current = order.value;

  if (!current || current.hasFailed || current.isAwaitingConfirmation || isReleased.value) {
    return false;
  }

  return current.isPaid !== false || Boolean(current.cancellation?.request);
});

/**
 * Where the journey goes, from the outbound's own first and last airports.
 * The api's flight.route takes both ends from the last flight home, so a
 * return trip reads "SYD to SYD"; it is shown only when no flights came.
 */
const routeName = computed(() => {
  const outbound = order.value?.itineraries[0];
  const from = outbound?.first?.departure.iataCode;
  const to = outbound?.last?.arrival.iataCode;

  if (from && to) {
    return t('flights.bookings.route', {from, to});
  }

  return order.value?.flight.route ?? t('routes.flightBooking');
});

const ticketedOn = computed(() => (order.value?.ticketedAt ? moment(order.value.ticketedAt).format('lll') : null));

const isUnpaid = computed(() => order.value?.isPaid === false);

/**
 * Seats given back were never paid for and will not be, so their price is
 * neither what the customer is paying for nor what they paid.
 */
const priceHeading = computed(() => {
  if (isReleased.value) {
    return t('flights.price.title');
  }

  return isUnpaid.value ? t('travel.whatYourePayingFor') : t('travel.whatYouPaidFor');
});

/**
 * An open payment waiting for the customer to send money to their deposit
 * account. Repeated here because this is where somebody who closed the payment
 * screen comes back to, and paying again would be refused while it is open.
 */
const waitingPayment = computed(() => {
  const latest = order.value?.latestPayment ?? null;

  return latest?.isOpen && latest.hasAccountDetails ? latest : null;
});

function paymentSent() {
  router.push({name: routes.status, params: {id: props.orderId}, query: {sent: '1'}});
}

/**
 * @param {string|null} type
 * @returns {string}
 */
function travellerType(type) {
  switch (type) {
    case 'CHILD':
      return t('flights.travellers.types.CHILD');

    case 'HELD_INFANT':
      return t('flights.travellers.types.HELD_INFANT');

    default:
      return t('flights.travellers.types.ADULT');
  }
}

// Nothing is pushed when tickets are issued or a pending booking is found at
// the airline, so the order is read again on a slow timer while either is
// happening.
let pollTimer = null;

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}

function schedulePoll() {
  stopPolling();

  if (!order.value?.isAwaitingConfirmation && !order.value?.isAwaitingTickets) {
    return;
  }

  pollTimer = setTimeout(() => load({quiet: true}), FLIGHT_ORDER_POLL_MS);
}

/**
 * @param {{quiet: boolean}} options
 */
async function load({quiet = false} = {}) {
  if (!quiet) {
    isLoading.value = true;
    order.value = null;
  }

  hasFailed.value = false;
  failureMessage.value = null;

  await getOrder(props.orderId).then((response) => {
    order.value = FlightOrder.getInstance(response.data);
  }).catch((error) => {
    reportUnexpectedError(error, t('routes.flightBooking'));

    // Another customer's order answers 404, and so does a hotel order.
    if (!quiet) {
      hasFailed.value = true;
      failureMessage.value = getCustomerMessage(error)
          ?? (error.response?.status === 404 ? t('travel.weCouldntFindThis') : null);
    }
  }).finally(() => {
    isLoading.value = false;
    schedulePoll();
  });
}

/**
 * The airline moved, replaced or dropped a flight. No email is sent for it,
 * so this page is the only place the customer hears. It is kept on screen and
 * the order read again for the itinerary as it now stands.
 *
 * @type {import('vue').Ref<FlightDisruption|null>}
 */
const disruption = ref(null);

let subscribedOrderId = null;

function subscribe() {
  if (subscribedOrderId === props.orderId) {
    return;
  }

  unsubscribe();
  subscribedOrderId = props.orderId;

  customerChannel(`client-service-order.${subscribedOrderId}`)
      .listen('.flight.disrupted', (payload) => {
        disruption.value = FlightDisruption.getInstance(payload ?? {});
        load({quiet: true});
      });
}

function unsubscribe() {
  if (!subscribedOrderId) {
    return;
  }

  leaveCustomerChannel(`client-service-order.${subscribedOrderId}`);
  subscribedOrderId = null;
}

/**
 * The customer let a waiting payment go. Somebody sent here because this
 * payment was holding their account goes back to what they were doing;
 * anybody else to this order's payment methods, since it still has to be paid.
 */
function paymentCancelled() {
  router.push(safeReturnTo(route.query.returnTo) ?? {name: routes.pay, params: {id: props.orderId}});
}

const paymentCancelRefusal = ref(null);

/**
 * @param {string} message
 */
function paymentCancelRefused(message) {
  paymentCancelRefusal.value = message;
  load({quiet: true});
}

watch(() => props.orderId, () => {
  disruption.value = null;
  paymentCancelRefusal.value = null;
  subscribe();
  load();
}, {immediate: true});

onUnmounted(() => {
  stopPolling();
  unsubscribe();
});
</script>

<template>
  <CustomerLayout>
    <main class="-mt-24 bg-gray-50 pb-12">
      <div class="mx-auto max-w-3xl px-4 pt-8 sm:px-6 lg:px-8">
        <RouterLink
            :to="{name: 'flightBookings'}"
            class="inline-flex items-center gap-1 text-sm/6 font-medium text-gray-500 transition hover:text-gray-900"
        >
          <ChevronLeftIcon class="size-4" aria-hidden="true" />{{ $t('flights.bookings.all') }}</RouterLink>
        <div v-if="isLoading" class="mt-6 animate-pulse space-y-4">
          <div class="h-32 rounded-2xl border border-gray-200 bg-white" />
          <div class="h-48 rounded-2xl border border-gray-200 bg-white" />
        </div>
        <div v-else-if="hasFailed" class="mt-6 flex flex-col items-center justify-center rounded-2xl border border-danger-200 bg-white px-8 py-16 text-center">
          <div class="flex size-14 items-center justify-center rounded-full bg-danger-50 text-danger-600">
            <ExclamationTriangleIcon class="size-7" aria-hidden="true" />
          </div>
          <h1 class="mt-6 text-base font-semibold text-gray-900">{{ $t('travel.weCouldntLoadThisBooking') }}</h1>
          <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ failureMessage ?? $t('travel.somethingWentWrongOnOur') }}</p>
        </div>
        <template v-else-if="order">
          <header class="mt-6 rounded-2xl border border-gray-200 bg-white p-5">
            <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
              <div class="min-w-0">
                <h1 class="text-xl font-semibold tracking-tight text-gray-900">{{ routeName }}</h1>
                <p v-if="order.flight.recordLocator" class="mt-1 text-sm/6 text-gray-500">{{ $t('flights.bookings.airlineReference', {reference: order.flight.recordLocator}) }}</p>
              </div>
              <div class="shrink-0 text-right">
                <p class="text-xs/5 font-medium tracking-wide text-gray-500 uppercase">{{ order.isPaid === true ? $t('travel.totalPaid') : $t('account.total') }}</p>
                <p class="mt-1 text-2xl font-semibold tracking-tight text-gray-900">{{ order.total?.currencyPrefixed }}</p>
              </div>
            </div>
            <FlightOrderState :order="order" :now="now" class="mt-4" />
            <p v-if="description" class="mt-2 text-sm/6 text-gray-600">{{ description }}</p>
            <p v-if="order.reference" class="mt-3 text-xs/5 text-gray-500">{{ $t('travel.bookingReference', {reference: order.reference}) }}</p>
          </header>
          <div class="mt-4 space-y-4">
            <!-- The airline changed the journey. Broken reads as the journey
            sold no longer existing; otherwise it is a change of plan. -->
            <div
                v-if="disruption"
                role="alert"
                :class="[disruption.journeyIsBroken ? 'border-danger-200 bg-danger-50' : 'border-warning-200 bg-warning-50', 'rounded-2xl border p-5']"
            >
              <p class="flex items-start gap-2 text-sm/6 font-semibold text-gray-900">
                <ExclamationTriangleIcon :class="[disruption.journeyIsBroken ? 'text-danger-600' : 'text-warning-600', 'mt-0.5 size-5 shrink-0']" aria-hidden="true" />
                {{ disruption.journeyIsBroken ? $t('flights.disruption.brokenTitle') : $t('flights.disruption.changedTitle') }}
              </p>
              <p v-if="disruption.summary" class="mt-1 text-sm/6 text-gray-700">{{ disruption.summary }}</p>
              <ul v-if="disruption.changes.length" class="mt-3 space-y-1.5 text-sm/6 text-gray-700">
                <li v-for="(change, index) in disruption.changes" :key="index">
                  <span class="font-medium">{{ change.route }}</span>
                  <template v-if="change.changeLabel"> · {{ change.changeLabel }}</template>
                  <span v-if="change.summary" class="block text-xs/5 text-gray-600">{{ change.summary }}</span>
                </li>
              </ul>
              <p class="mt-3 text-sm/6 text-gray-700">{{ disruption.journeyIsBroken ? $t('flights.disruption.brokenNext') : $t('flights.disruption.changedNext') }}</p>
            </div>
            <!-- Where the booking stands -->
            <section v-if="order.isTicketed" class="rounded-2xl border border-success-200 bg-white p-5">
              <p class="flex items-start gap-2 text-sm/6 font-semibold text-gray-900">
                <CheckCircleIcon class="mt-0.5 size-5 shrink-0 text-success-600" aria-hidden="true" />{{ $t('flights.booking.ticketedTitle') }}</p>
              <p class="mt-1 text-sm/6 text-gray-600">{{ $t('flights.booking.ticketedBody') }}</p>
              <ul v-if="order.tickets.length" class="mt-3 space-y-1">
                <li v-for="ticket in order.tickets" :key="ticket.number" class="flex items-center gap-2 text-sm/6 text-gray-900">
                  <TicketIcon class="size-4 shrink-0 text-gray-400" aria-hidden="true" />
                  <span class="font-mono tabular-nums">{{ ticket.number }}</span>
                </li>
              </ul>
              <p v-if="ticketedOn" class="mt-2 text-xs/5 text-gray-500">{{ $t('flights.booking.ticketedOn', {when: ticketedOn}) }}</p>
            </section>
            <section v-else-if="order.hasFailed" class="rounded-2xl border border-danger-200 bg-white p-5">
              <p class="flex items-start gap-2 text-sm/6 font-semibold text-gray-900">
                <XCircleIcon class="mt-0.5 size-5 shrink-0 text-danger-600" aria-hidden="true" />{{ $t('flights.booking.failedTitle') }}</p>
              <p class="mt-1 text-sm/6 text-gray-600">{{ $t('flights.booking.failedBody') }}</p>
              <RouterLink :to="{name: 'flights'}" class="mt-4 inline-flex cursor-pointer rounded-xl bg-brand-700 px-4 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800">{{ $t('flights.bookings.findAFlight') }}</RouterLink>
            </section>
            <!-- The airline did not answer. No Pay, no Cancel, and never a
            second Book: that could hold a second set of seats. -->
            <section v-else-if="order.isAwaitingConfirmation" class="rounded-2xl border border-warning-200 bg-white p-5">
              <p class="flex items-start gap-2 text-sm/6 font-semibold text-gray-900">
                <ClockIcon class="mt-0.5 size-5 shrink-0 text-warning-600" aria-hidden="true" />{{ $t('flights.pay.awaitingTitle') }}</p>
              <p class="mt-1 text-sm/6 text-gray-600">{{ $t('flights.pay.awaitingBody') }}</p>
            </section>
            <section v-else-if="order.isAwaitingTickets" class="rounded-2xl border border-gray-200 bg-white p-5">
              <p class="flex items-start gap-2 text-sm/6 font-semibold text-gray-900">
                <ClockIcon class="mt-0.5 size-5 shrink-0 text-brand-700" aria-hidden="true" />{{ $t('flights.booking.paidTitle') }}</p>
              <p class="mt-1 text-sm/6 text-gray-600">{{ $t('flights.payment.ticketsBeingIssued') }}</p>
            </section>
            <!-- The time to pay ran out: the seats are given back, nothing was
            paid and nothing is refunded (SD-2408). -->
            <FlightSeatsReleased v-else-if="isReleased" />
            <!-- Held and unpaid. Not "confirmed" until it is paid for, whatever
            the order's state says; the time left decides, from pay_by. -->
            <section v-else-if="canPay" class="rounded-2xl border border-brand-200 bg-white p-5">
              <h2 class="text-sm/6 font-semibold text-gray-900">{{ $t('flights.booking.awaitingPayment') }}</h2>
              <PayByCountdown v-if="secondsLeft !== null" :seconds-left="secondsLeft" class="mt-3" />
              <DepositAccountDetails v-if="waitingPayment" :payment="waitingPayment" :shows-instruction="false" class="mt-4" @paid="paymentSent" />
              <RouterLink
                  v-else
                  :to="{name: routes.pay, params: {id: order.id}}"
                  class="mt-4 inline-flex cursor-pointer items-center justify-center rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white shadow-xs transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >{{ $t('flights.booking.payNow', {amount: order.total?.currencyPrefixed}) }}</RouterLink>
            </section>
            <!-- The journey -->
            <section v-if="order.itineraries.length" class="rounded-2xl border border-gray-200 bg-white p-5">
              <h2 class="text-sm/6 font-semibold text-gray-900">{{ $t('flights.booking.yourFlights') }}</h2>
              <div class="mt-4 space-y-6">
                <FlightItinerary
                    v-for="(itinerary, index) in order.itineraries"
                    :key="index"
                    :itinerary="itinerary"
                    :label="order.itineraries.length > 1 ? (index === 0 ? $t('flights.itinerary.outbound') : $t('flights.itinerary.return')) : null"
                    detailed
                />
              </div>
              <!-- SD-2438: the fare as it was quoted. An order made before that
              has no fare and shows nothing. -->
              <FlightFareSummary
                  v-if="order.fare"
                  :fare="order.fare"
                  :cabin="firstCabin(order.itineraries)"
                  :label="$t('flights.fare.yourFare')"
                  shows-cabin
                  class="mt-6 border-t border-gray-100 pt-5"
              />
            </section>
            <!-- Who is flying -->
            <section class="overflow-hidden rounded-2xl border border-gray-200 bg-white">
              <header class="border-b border-gray-100 px-5 py-4">
                <h2 class="text-sm/6 font-semibold text-gray-900">{{ $t('flights.booking.travellers') }}</h2>
              </header>
              <dl class="divide-y divide-gray-100">
                <div v-for="(traveller, index) in order.travellers" :key="index" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 font-medium text-gray-900">{{ traveller.name }}</dt>
                  <dd class="text-sm/6 text-gray-500">{{ travellerType(traveller.type) }}</dd>
                </div>
                <div v-if="order.contact?.email || order.contact?.phone" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.contact') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ [order.contact.email, order.contact.phone].filter(Boolean).join(' · ') }}</dd>
                </div>
                <div v-if="order.bookedAt" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.booked') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ moment(order.bookedAt).format('lll') }}</dd>
                </div>
              </dl>
            </section>
            <!-- What it costs, line by line as the airline priced it -->
            <section v-if="order.breakdown.length" class="rounded-2xl border border-gray-200 bg-white p-5">
              <h2 class="text-sm/6 font-semibold text-gray-900">{{ priceHeading }}</h2>
              <FlightPriceLines :lines="order.breakdown" :total="order.total" class="mt-4" />
            </section>
            <FlightCancellation v-if="showsCancellation" :order="order" @changed="load({quiet: true})" />
            <p v-if="paymentCancelRefusal" class="flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700">{{ paymentCancelRefusal }}</p>
            <BookingPayments
                :order-id="orderId"
                :payments="order.payments"
                :product="PRODUCT.FLIGHTS"
                @payment-cancelled="paymentCancelled"
                @cancel-refused="paymentCancelRefused"
            />
          </div>
        </template>
      </div>
    </main>
  </CustomerLayout>
</template>
