<script setup>
import {useI18n} from "vue-i18n";

const {t} = useI18n();

import {computed, onUnmounted, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import CustomerLayout from '@/components/CustomerLayout.vue';
import DepositAccountDetails from '@/views/Travel/Bookings/Partials/DepositAccountDetails.vue';
import CancelPaymentAction from '@/views/Travel/Bookings/Partials/CancelPaymentAction.vue';
import Processing from '@/components/Payment/State/Processing.vue';
import PaymentCompleted from '@/components/Payment/State/PaymentCompleted.vue';
import AwaitingPending from '@/components/Payment/State/AwaitingPending.vue';
import Failed from '@/components/Payment/State/Failed.vue';
import Order from '@/models/travel/orders/order.js';
import {getCustomerMessage, reportUnexpectedError} from '@/composables/api_utils.js';
import {orderRoutes, PAYMENT_POLL_MS, useOrderUtils} from '@/composables/travel/order_utils.js';
import FlightOrder from '@/models/travel/flights/flight_order.js';
import PayByCountdown from '@/views/Travel/Flights/Partials/PayByCountdown.vue';
import FlightSeatsReleased from '@/views/Travel/Flights/Partials/FlightSeatsReleased.vue';
import {usePayBy} from '@/composables/travel/flights/pay_by.js';
import {PRODUCT} from '@/licensed_products.js';
import {ExclamationTriangleIcon} from '@heroicons/vue/24/outline';

const props = defineProps({
  orderId: {
    type: String,
    required: true,
  },

  /**
   * Hotels and flights wait on a payment the same way (SD-2397). What a paid
   * order does next differs: a hotel room is booked, a flight is ticketed.
   */
  product: {
    type: String,
    default: PRODUCT.HOTELS,
  },
});

const isFlight = props.product === PRODUCT.FLIGHTS;
const routes = orderRoutes(props.product);

const {getOrder} = useOrderUtils(props.product);

/**
 * @type {import('vue').Ref<Order|null>}
 */
const order = ref(null);

/**
 * "I've made payment" records nothing and stops no clock, so a flight's time
 * left stays on screen until the order reads paid (SD-2408). Money that lands
 * after pay_by does not buy the seats.
 */
const {secondsLeft, isReleased} = isFlight
    ? usePayBy(order, () => load(true))
    : {secondsLeft: computed(() => null), isReleased: computed(() => false)};

const isLoading = ref(true);
const hasFailed = ref(false);
const failureMessage = ref(null);

const payment = computed(() => order.value?.latestPayment ?? null);

/**
 * The customer has said they sent the money to the deposit account, here or on
 * the payment screen. Nothing records it server-side — the money is matched
 * when it arrives — so it only decides whether they are shown the account again
 * or told how long the money usually takes.
 */
const route = useRoute();
const router = useRouter();
const declaredSent = ref(route.query.sent === '1');

// Too late to cancel: what the api said, kept here because the payment it was
// said about is re-read straight afterwards.
const cancelRefusal = ref(null);

/**
 * A handful of states rather than every code the enum carries. A customer
 * waiting on a payment wants to know whether it worked, or what they still have
 * to do, not which of five machine states it passed through on the way.
 */
const status = computed(() => {
  if (!payment.value) {
    return 'waiting';
  }

  // Before the successful check, which counts a refunded payment as successful —
  // it did succeed, and the money then went back. Telling somebody who cancelled
  // that their payment has gone through is true and useless.
  if (payment.value.isRefunded) {
    return 'refunded';
  }

  if (payment.value.isSuccessful) {
    return 'paid';
  }

  if (payment.value.hasFailed) {
    return 'failed';
  }

  // A deposit rail waits on the customer, not on a provider: until they say
  // they have sent it, the useful thing on this screen is where to send it.
  if (payment.value.hasAccountDetails && !declaredSent.value) {
    return 'details';
  }

  // The deposit account is still being opened. The poll below moves this on to
  // the details, or to failed if the account could not be opened.
  if (payment.value.isSettingUp) {
    return 'setting-up';
  }

  return payment.value.state === 'REDIRECTED' ? 'processing' : 'waiting';
});

const heading = computed(() => {
  switch (status.value) {
    case 'refunded':
      return payment.value.isPartlyRefunded ? t('travel.partOfYourPayment') : t('travel.yourPaymentHasBeen');

    case 'paid':
      return t('travel.paymentWentThrough');

    case 'failed':
      return t('travel.paymentDidNotGoThrough');

    case 'processing':
      return t('travel.finishingYourPayment');

    case 'setting-up':
      return t('travel.gettingYourPaymentReady');

    default:
      return t('travel.waitingForYourPayment');
  }
});

const note = computed(() => {
  switch (status.value) {
    case 'refunded':
      // What was kept is the hotel's rule rather than ours, and the booking screen
      // is where the cancellation quote that explains it lives. A flight's is
      // the airline's.
      if (isFlight) {
        return payment.value.isPartlyRefunded
            ? t('flights.payment.partRefunded')
            : t('travel.thisBookingWasCancelled2');
      }

      return payment.value.isPartlyRefunded
          ? t('travel.thisBookingWasCancelled')
          : t('travel.thisBookingWasCancelled2');

    case 'paid':
      // A cancelled booking can still hold a captured payment for a while, since
      // the refund is worked out and sent after the cancellation itself.
      if (order.value?.isCancelled) {
        return isFlight ? t('flights.payment.cancelledRefundFollows') : t('travel.bookingCancelledRefundFollows');
      }

      // A flight's seats were held before it was paid for. What follows is the
      // tickets, issued by the ticketing office and emailed when they are.
      if (isFlight) {
        return order.value?.isTicketed ? t('flights.payment.ticketsIssued') : t('flights.payment.ticketsBeingIssued');
      }

      // Paid, not yet booked: the room is placed once the payment arrives
      // (SD-1282), and the hotel confirms it after that.
      return t('travel.paymentReceivedRoomBeingBooked');

    case 'failed':
      // Always our own words. The create answer carries the provider's reason,
      // and it is written for integrators; the order this screen reads does
      // not carry it at all, on purpose. The order outlives the payment and can
      // be paid again, which is the one thing worth saying here.
      return t('travel.notChargedTryPayingAgain');

    case 'processing':
      return t('travel.waitingForYourBank');

    case 'setting-up':
      return t('travel.paymentDetailsAppearOnTheirOwn');

    default:
      // Sent to a deposit account: how long the money usually takes is the
      // rail's to say. Not on a flight: the rail's words are written for
      // transfers ("up to 24 hours"), and a flight's seats are released at
      // pay_by, which the countdown above says (SD-2408 handout, 23 Dec).
      if (!isFlight && payment.value?.clientPaymentAccount?.waitTimeMessage) {
        return payment.value.clientPaymentAccount.waitTimeMessage;
      }

      // True the moment the Volume hand-off is wired. Until then nothing takes
      // the customer to their bank, so a Volume payment rests here for good.
      // Left as it reads rather than rewritten for a gap that closes when the
      // api starts sending what the sdk needs — see PaymentView's pay().
      return t('travel.updatesOnItsOwn');
  }
});

// Polling only, for now. The transfer flow watches a payment settle over a
// broadcast, but the channel travel payments publish on has not been given to us
// and a guessed channel name fails silently — it subscribes, is refused, and
// waits for ever. Asking works today and the socket can shorten it later.
let pollTimer = null;

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}

function schedulePoll() {
  stopPolling();

  if (payment.value?.isSettled) {
    return;
  }

  pollTimer = setTimeout(() => load(true), PAYMENT_POLL_MS);
}

/**
 * @param {boolean} quiet A poll leaves the screen alone rather than flashing it
 * back to a skeleton every few seconds.
 */
async function load(quiet = false) {
  if (!quiet) {
    isLoading.value = true;
  }

  hasFailed.value = false;
  failureMessage.value = null;

  await getOrder(props.orderId).then((response) => {
    order.value = isFlight ? FlightOrder.getInstance(response.data) : Order.getInstance(response.data);
  }).catch((error) => {
    reportUnexpectedError(error, t('travel.travelPaymentStatus'));

    // A poll that fails is not worth tearing the page down for — the payment is
    // settling regardless of whether this tab can see it.
    if (quiet) {
      return;
    }

    hasFailed.value = true;
    failureMessage.value = getCustomerMessage(error);
  }).finally(() => {
    isLoading.value = false;
    schedulePoll();
  });
}

/**
 * The customer let the waiting payment go, so there is nothing left here to
 * wait for. Their account is free at once, and the payment screen offers the
 * methods again.
 */
function paymentCancelled() {
  stopPolling();
  router.push({name: routes.pay, params: {id: props.orderId}});
}

/**
 * @param {string} message The api's own words: paid, failed or already cancelled.
 */
function cancelRefused(message) {
  cancelRefusal.value = message;
  load(true);
}

watch(() => props.orderId, () => load(), {immediate: true});

onUnmounted(stopPolling);
</script>

<template>
  <CustomerLayout>
    <main class="-mt-24 bg-gray-50 pb-12">
      <div class="mx-auto max-w-2xl px-4 pt-8 sm:px-6 lg:px-8">
        <!-- Loading -->
        <div v-if="isLoading" class="h-80 animate-pulse rounded-3xl bg-white ring-1 ring-gray-200" />
        <!-- Failed -->
        <div v-else-if="hasFailed" class="flex flex-col items-center justify-center rounded-3xl bg-white px-8 py-16 text-center ring-1 ring-danger-200">
          <div class="flex size-14 items-center justify-center rounded-full bg-danger-50 text-danger-600">
            <ExclamationTriangleIcon class="size-7" aria-hidden="true" />
          </div>
          <h1 class="mt-6 text-base font-semibold text-gray-900">{{ $t('transfer.payment.weCouldntCheckYourPayment') }}</h1>
          <p v-if="failureMessage" class="mt-2 max-w-md text-sm/6 text-gray-500">{{ failureMessage }}</p>
          <p v-else class="mt-2 max-w-md text-sm/6 text-gray-500">{{ $t('travel.yourBookingAndAnyPayment') }}</p>
          <button
              type="button"
              @click="load()"
              class="mt-6 cursor-pointer rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-0"
          >{{ $t('common.tryAgain') }}</button>
        </div>
        <!-- A flight's time to pay ran out and its seats were given back. The
        payment waiting on them was cancelled with them, which is not a
        payment that failed (SD-2408). -->
        <FlightSeatsReleased v-else-if="isReleased" />
        <template v-else-if="status === 'details'">
          <PayByCountdown v-if="secondsLeft !== null" :seconds-left="secondsLeft" class="mb-4" />
          <DepositAccountDetails :payment="payment" :shows-instruction="!isFlight" @paid="declaredSent = true" />
          <p v-if="cancelRefusal" class="mt-4 text-center text-sm/6 text-danger-700">{{ cancelRefusal }}</p>
          <CancelPaymentAction
              :order-id="orderId"
              :payment="payment"
              :product="product"
              class="mt-4 text-center"
              @cancelled="paymentCancelled"
              @refused="cancelRefused"
          />
          <RouterLink
              :to="{name: routes.booking, params: {id: orderId}}"
              class="mt-4 block text-center text-sm/6 font-medium text-gray-500 transition hover:text-gray-900"
          >{{ $t('travel.viewThisBooking') }}</RouterLink>
        </template>
        <template v-else>
          <PayByCountdown v-if="secondsLeft !== null" :seconds-left="secondsLeft" class="mb-4" />
          <div class="flex flex-col items-center rounded-3xl bg-white px-8 pt-6 pb-10 text-center ring-1 ring-gray-200">
            <!-- The animations carry their own whitespace, which the crop removes. -->
            <PaymentCompleted v-if="status === 'paid' || status === 'refunded'" class="-my-12" />
            <Failed v-else-if="status === 'failed'" class="-my-12" />
            <Processing v-else-if="status === 'processing'" class="-my-12" />
            <AwaitingPending v-else class="-my-12" />
            <h1 class="mt-6 text-lg font-semibold tracking-tight text-gray-900">{{ heading }}</h1>
            <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ note }}</p>
            <p v-if="payment" class="mt-4 text-sm/6 text-gray-700">
              <span class="font-medium">{{ payment.amount.currencyPrefixed }}</span>
              <span v-if="payment.method" class="text-gray-500"> · {{ payment.method }}</span>
            </p>
            <div class="mt-8 flex flex-col gap-2 sm:flex-row-reverse">
              <RouterLink
                  :to="{name: routes.booking, params: {id: orderId}}"
                  class="cursor-pointer rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-0"
              >{{ $t('travel.viewYourBooking') }}</RouterLink>
              <RouterLink
                  v-if="status === 'failed'"
                  :to="{name: routes.pay, params: {id: orderId}}"
                  class="cursor-pointer rounded-xl px-5 py-2.5 text-sm/6 font-medium text-gray-600 ring-1 ring-gray-200 transition hover:text-gray-900 focus-visible:outline-0"
              >{{ $t('travel.tryPayingAgain') }}</RouterLink>
            </div>
            <p v-if="cancelRefusal" class="mt-6 max-w-md text-sm/6 text-danger-700">{{ cancelRefusal }}</p>
            <!-- Not once they have said the money is sent: cancelling then is the
            one case that leaves a deposit unmatched, and the booking page still
            offers it to somebody who really means to. -->
            <CancelPaymentAction
                v-if="payment && !declaredSent"
                :order-id="orderId"
                :payment="payment"
                :product="product"
                class="mt-6 w-full max-w-md"
                @cancelled="paymentCancelled"
                @refused="cancelRefused"
            />
          </div>
        </template>
      </div>
    </main>
  </CustomerLayout>
</template>
