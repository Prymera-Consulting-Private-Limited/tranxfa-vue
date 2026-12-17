<script setup>
import {useI18n} from "vue-i18n";

const {t} = useI18n();

import {computed, onUnmounted, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {safeReturnTo} from '@/composables/return_to.js';
import moment from 'moment';
import CustomerLayout from '@/components/CustomerLayout.vue';
import BookingNextStep from '@/views/Travel/Bookings/Partials/BookingNextStep.vue';
import BookingStateBadge from '@/views/Travel/Bookings/Partials/BookingStateBadge.vue';
import BookingCancellation from '@/views/Travel/Bookings/Partials/BookingCancellation.vue';
import BookingPayments from '@/views/Travel/Bookings/Partials/BookingPayments.vue';
import DepositAccountDetails from '@/views/Travel/Bookings/Partials/DepositAccountDetails.vue';
import HotelRating from '@/views/Travel/Hotels/Partials/HotelRating.vue';
import PayableAtProperty from '@/views/Travel/Hotels/Partials/PayableAtProperty.vue';
import Order from '@/models/travel/orders/order.js';
import {getCustomerMessage, reportUnexpectedError} from '@/composables/api_utils.js';
import {CONFIRMATION_POLL_MS, useOrderUtils} from '@/composables/travel/order_utils.js';
import {getGuestBreakdown, getIncludedNote, getPriceLines, getStayLabel} from '@/composables/travel/hotels/hotel_utils.js';
import {ChevronLeftIcon, ExclamationTriangleIcon, MapPinIcon} from '@heroicons/vue/24/outline';
import {customerChannel, leaveCustomerChannel} from '@/realtime.js';

const props = defineProps({
  orderId: {
    type: String,
    required: true,
  },
});

const {getOrder, cancelOrder} = useOrderUtils();

const router = useRouter();

const order = ref(null);

/**
 * An open payment waiting for the customer to send money to their deposit
 * account. Repeated here because this is where somebody who closed the payment
 * screen comes back to, and paying again would be refused while it is open.
 */
const waitingPayment = computed(() => {
  const latest = order.value?.latestPayment ?? null;

  return latest?.hasAccountDetails ? latest : null;
});

function paymentSent() {
  router.push({name: 'travelPaymentStatus', params: {id: props.orderId}, query: {sent: '1'}});
}
const isLoading = ref(true);
const hasFailed = ref(false);
const failureMessage = ref(null);

// Only a console that says nothing was paid changes the words. One too old to
// say keeps the ones this page always had (SD-1230).
const isUnpaid = computed(() => order.value?.isPaid === false);

const stay = computed(() => getStayLabel(order.value?.checkIn, order.value?.checkOut));

const guests = computed(() => {
  const rooms = (order.value?.occupancy?.rooms ?? []).map(room => ({
    adults: room.adults ?? 0,
    children: room.children_ages ?? [],
  }));

  return rooms.length ? getGuestBreakdown(rooms) : [];
});

// The order's lines are its quote's, so a line of nothing is left out here as
// it is on the quote, and the taxes inside the room are named under it
// (SD-2006).
const chargedLines = computed(() => getPriceLines(order.value?.breakdown));

const guestNames = computed(() => {
  return (order.value?.guests ?? [])
      .map(guest => [guest.firstName, guest.lastName].filter(Boolean).join(' '))
      .filter(Boolean);
});

let pollTimer = null;

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}

function schedulePoll() {
  stopPolling();

  if (!order.value?.isAwaitingHotel) {
    return;
  }

  pollTimer = setTimeout(() => load({quiet: true}), CONFIRMATION_POLL_MS);
}

// The broadcast is for whoever is watching. Anyone who closed the tab or lost
// signal missed it, so the poll above stays as the source of truth and this only
// shortens the wait for the customer who is actually looking at the screen.
//
// The event carries only what the wait needs, so it is treated as a signal to
// re-read rather than as data to render — that way the socket can never become a
// second version of the booking that disagrees with the endpoint.
//
// The API sends these on `private-client-service-order.{id}`. This page asked
// for `service-order.{id}`, which nothing sends on, so until SD-2391 no booking
// event ever reached it and the poll did all the work.
let subscribedOrderId = null;

function subscribeToConfirmation() {
  if (subscribedOrderId === props.orderId) {
    return;
  }

  unsubscribeFromConfirmation();
  subscribedOrderId = props.orderId;

  customerChannel(`client-service-order.${subscribedOrderId}`)
      .listen('.booking.confirmed', () => load({quiet: true}))
      .listen('.booking.failed', () => load({quiet: true}));
}

function unsubscribeFromConfirmation() {
  if (!subscribedOrderId) {
    return;
  }

  leaveCustomerChannel(`client-service-order.${subscribedOrderId}`);
  subscribedOrderId = null;
}

/**
 * The cancellation quote moves with the clock, so this is read fresh on every
 * open rather than cached — a booking free until midnight is not free at 00:01.
 *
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
    order.value = Order.getInstance(response.data);
  }).catch((error) => {
    reportUnexpectedError(error, t('travel.travelBooking'));

    // A booking that is not this customer's answers 404 rather than 403, and so
    // does a deployment without the travel licence.
    hasFailed.value = true;
    failureMessage.value = getCustomerMessage(error)
        ?? (error.response?.status === 404 ? t('travel.weCouldntFindThis') : null);
  }).finally(() => {
    isLoading.value = false;
    schedulePoll();
  });
}

const route = useRoute();

/**
 * The customer let a waiting payment go, and their deposit account is free at
 * once. Somebody sent here because this payment was holding the account goes
 * back to the payment they were making (SD-1261). Anybody else is taken to
 * where this booking's payment methods are, since it still has to be paid for
 * and this page has no way to pay of its own.
 */
function paymentCancelled() {
  router.push(safeReturnTo(route.query.returnTo) ?? {name: 'travelBookingPayment', params: {id: props.orderId}});
}

// Too late to cancel a payment: the api's own words, shown above the list the
// re-read order then corrects.
const paymentCancelRefusal = ref(null);

/**
 * @param {string} message
 */
function paymentCancelRefused(message) {
  paymentCancelRefusal.value = message;
  load({quiet: true});
}

const isCancelling = ref(false);
const cancelError = ref(null);

/**
 * Asks the supplier to cancel. Nothing is settled by this call — they can refuse,
 * and an answer nobody can act on leaves it unresolved — so the order is re-read
 * for the outcome rather than assumed from a 2xx.
 */
async function cancel() {
  isCancelling.value = true;
  cancelError.value = null;

  await cancelOrder(props.orderId).then(() => {
    return load({quiet: true});
  }).catch((error) => {
    // A stay that has already started is refused rather than priced, which is an
    // answer about this booking rather than a failure of the request.
    cancelError.value = getCustomerMessage(error)
        ?? (error.response?.status === 409
            ? t('travel.thisBookingCanNo')
            : t('travel.weCouldNotAsk'));
  }).finally(() => {
    isCancelling.value = false;
  });
}

watch(() => props.orderId, () => {
  subscribeToConfirmation();
  load();
}, {immediate: true});

onUnmounted(() => {
  stopPolling();
  unsubscribeFromConfirmation();
});
</script>

<template>
  <CustomerLayout>
    <main class="-mt-24 bg-gray-50 pb-12">
      <div class="mx-auto max-w-3xl px-4 pt-8 sm:px-6 lg:px-8">
        <RouterLink
            :to="{name: 'travelBookings'}"
            class="inline-flex items-center gap-1 text-sm/6 font-medium text-gray-500 transition hover:text-gray-900"
        >
          <ChevronLeftIcon class="size-4" aria-hidden="true" />{{ $t('travel.allBookings') }}</RouterLink>
        <!-- Loading -->
        <div v-if="isLoading" class="mt-6 animate-pulse space-y-4">
          <div class="h-32 rounded-2xl border border-gray-200 bg-white" />
          <div class="h-48 rounded-2xl border border-gray-200 bg-white" />
        </div>
        <!-- Failed -->
        <div v-else-if="hasFailed" class="mt-6 flex flex-col items-center justify-center rounded-2xl border border-danger-200 bg-white px-8 py-16 text-center">
          <div class="flex size-14 items-center justify-center rounded-full bg-danger-50 text-danger-600">
            <ExclamationTriangleIcon class="size-7" aria-hidden="true" />
          </div>
          <h1 class="mt-6 text-base font-semibold text-gray-900">{{ $t('travel.weCouldntLoadThisBooking') }}</h1>
          <p v-if="failureMessage" class="mt-2 max-w-md text-sm/6 text-gray-500">{{ failureMessage }}</p>
          <p v-else class="mt-2 max-w-md text-sm/6 text-gray-500">{{ $t('travel.somethingWentWrongOnOur') }}</p>
        </div>
        <template v-else-if="order">
          <!-- Heading -->
          <header class="mt-6 rounded-2xl border border-gray-200 bg-white p-5">
            <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h1 class="text-xl font-semibold tracking-tight text-gray-900">{{ order.hotel?.name }}</h1>
                  <HotelRating :stars="order.hotel?.starRating" />
                </div>
                <p v-if="order.hotel?.address" class="mt-1.5 flex items-start gap-1 text-sm/6 text-gray-500">
                  <MapPinIcon class="mt-0.5 size-4 shrink-0 text-gray-400" aria-hidden="true" />
                  <span>{{ order.hotel.address }}</span>
                </p>
              </div>
              <div class="shrink-0 text-right">
                <p class="text-xs/5 font-medium tracking-wide text-gray-500 uppercase">{{ isUnpaid ? $t('account.total') : $t('travel.totalPaid') }}</p>
                <p class="mt-1 text-2xl font-semibold tracking-tight text-gray-900">{{ order.total.currencyPrefixed }}</p>
              </div>
            </div>
            <div class="mt-4">
              <BookingStateBadge :order="order" />
            </div>
            <!-- The order's own words say what happens next. For a paid booking the
            hotel could not provide, that is the team getting in touch about the
            refund, so it is set apart rather than read as one more line. -->
            <p
                v-if="order.stateDescription"
                :class="order.isUndelivered
                  ? 'mt-3 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700'
                  : 'mt-2 text-sm/6 text-gray-600'"
            >{{ order.stateDescription }}</p>
            <BookingNextStep :order="order" class="mt-4" />
            <p v-if="order.reference" class="mt-3 text-xs/5 text-gray-500">{{ $t('travel.bookingReference', {reference: order.reference}) }}</p>
          </header>
          <div class="mt-4 space-y-4">
            <DepositAccountDetails v-if="waitingPayment" :payment="waitingPayment" @paid="paymentSent" />
            <!-- Stay -->
            <section class="overflow-hidden rounded-2xl border border-gray-200 bg-white">
              <header class="border-b border-gray-100 px-5 py-4">
                <h2 class="text-sm/6 font-semibold text-gray-900">{{ $t('travel.yourStay') }}</h2>
              </header>
              <dl class="divide-y divide-gray-100">
                <div v-if="stay" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.dates') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">
                    {{ stay }}
                    <span v-if="order.nights" class="font-normal text-gray-500">· {{ $t('travel.nightCount', order.nights, {count: order.nights}) }}</span>
                  </dd>
                </div>
                <div v-if="order.roomName" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.room') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ order.roomName }}</dd>
                </div>
                <div v-if="guests.length" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.occupancy') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ guests.join(' · ') }}</dd>
                </div>
                <div v-if="guestNames.length" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.guests') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ guestNames.join(', ') }}</dd>
                </div>
                <div v-if="order.contact?.email || order.contact?.phone" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.contact') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ [order.contact.email, order.contact.phone].filter(Boolean).join(' · ') }}</dd>
                </div>
                <div v-if="order.bookedAt" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.booked') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ moment(order.bookedAt).format('lll') }}</dd>
                </div>
                <div v-if="order.confirmedAt" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.confirmedByTheHotel') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ moment(order.confirmedAt).format('lll') }}</dd>
                </div>
                <!-- The confirmation stays: the hotel did confirm the room. This
                says, after it, that the booking no longer stands. -->
                <div v-if="order.cancelledAt" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
                  <dt class="text-sm/6 text-gray-500">{{ $t('travel.cancelled') }}</dt>
                  <dd class="text-sm/6 font-medium text-gray-900">{{ moment(order.cancelledAt).format('lll') }}</dd>
                </div>
              </dl>
            </section>
            <!-- What was charged, as written when the booking was made -->
            <section v-if="order.breakdown.length" class="overflow-hidden rounded-2xl border border-gray-200 bg-white">
              <header class="border-b border-gray-100 px-5 py-4">
                <h2 class="text-sm/6 font-semibold text-gray-900">{{ isUnpaid ? $t('travel.whatYourePayingFor') : $t('travel.whatYouPaidFor') }}</h2>
              </header>
              <dl class="divide-y divide-gray-100">
                <div v-for="line in chargedLines" :key="line.key" class="flex items-baseline justify-between gap-4 px-5 py-3">
                  <dt class="min-w-0 text-sm/6 text-gray-500">
                    {{ line.label }}
                    <!-- Under the label and out of the amounts' column, so a tax
                    inside the room never reads as a charge beside it. -->
                    <span v-if="line.included.length" class="block pl-3 text-xs/5">{{ getIncludedNote(line) }}</span>
                  </dt>
                  <dd class="shrink-0 text-sm/6 text-gray-900 tabular-nums">{{ line.amount.currencyPrefixed }}</dd>
                </div>
                <div class="flex items-baseline justify-between gap-4 bg-gray-50/70 px-5 py-3">
                  <dt class="text-sm/6 font-semibold text-gray-900">{{ $t('account.total') }}</dt>
                  <dd class="text-sm/6 font-semibold text-gray-900 tabular-nums">{{ order.total.currencyPrefixed }}</dd>
                </div>
              </dl>
              <!-- Not part of the total: the hotel collects this on arrival. -->
              <PayableAtProperty :charges="order.payableAtProperty" class="border-t border-gray-100 px-5 py-3" />
            </section>
            <BookingCancellation
                :cancellation="order.cancellation"
                :is-unpaid="order.isAwaitingPayment"
                :has-waiting-payment="!!order.waitingPayment"
                :is-cancelling="isCancelling"
                :cancel-error="cancelError"
                @cancel="cancel"
            />
            <p v-if="paymentCancelRefusal" class="flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700">{{ paymentCancelRefusal }}</p>
            <BookingPayments
                :order-id="orderId"
                :payments="order.payments"
                @payment-cancelled="paymentCancelled"
                @cancel-refused="paymentCancelRefused"
            />
          </div>
        </template>
      </div>
    </main>
  </CustomerLayout>
</template>
