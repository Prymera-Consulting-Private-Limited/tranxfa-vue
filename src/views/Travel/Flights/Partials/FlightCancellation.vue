<script setup>
import {computed, ref, watch} from 'vue';
import moment from 'moment';
import {useI18n} from 'vue-i18n';
import Spinner from '@/components/Spinner.vue';
import FlightOrder from '@/models/travel/flights/flight_order.js';
import FlightCancellation from '@/models/travel/flights/flight_cancellation.js';
import FlightCancellationQuote from '@/models/travel/flights/flight_cancellation_quote.js';
import {useFlightUtils} from '@/composables/travel/flights/flight_utils.js';
import {getCustomerMessage, reportUnexpectedError} from '@/composables/api_utils.js';
import {CheckCircleIcon, ClockIcon, ExclamationTriangleIcon, XCircleIcon} from '@heroicons/vue/24/outline';

const {t} = useI18n();

/**
 * Cancelling a flight, in two calls on purpose: what it would cost now, then
 * asking for it. Asking the price cancels nothing.
 *
 * Only is_cancelled says the seats are gone. A request still with a person, or
 * one the airline refused, leaves a booking that can still be flown, and it is
 * never shown as cancelled.
 */
const props = defineProps({
  order: {
    type: FlightOrder,
    required: true,
  },
});

const emit = defineEmits(['changed']);

const {cancellationQuote, cancel} = useFlightUtils();

const request = computed(() => props.order.cancellation?.request ?? null);

const canCancelNow = computed(() => props.order.cancellation?.canCancelNow === true);

/**
 * @type {import('vue').Ref<FlightCancellationQuote|null>}
 */
const quote = ref(null);
const isPricing = ref(false);

// The price could not be worked out (409) or not asked (anything else). Never
// shown as free.
const priceError = ref(null);

/**
 * What asking answered, kept for the words only it carries: awaiting_agent.
 *
 * @type {import('vue').Ref<FlightCancellation|null>}
 */
const answer = ref(null);
const isCancelling = ref(false);
const cancelError = ref(null);

// The airline could not be reached, but the request is on record (502).
const isOnRecord = ref(false);

// A different order on the same page starts again.
watch(() => props.order.id, () => {
  quote.value = null;
  priceError.value = null;
  answer.value = null;
  cancelError.value = null;
  isOnRecord.value = false;
});

async function askPrice() {
  isPricing.value = true;
  priceError.value = null;
  cancelError.value = null;

  await cancellationQuote(props.order.id).then((response) => {
    quote.value = FlightCancellationQuote.getInstance(response.data);
  }).catch((error) => {
    if (error.response?.status !== 409) {
      reportUnexpectedError(error, t('travel.cancellation'));
    }

    quote.value = null;
    priceError.value = error.response?.status === 409
        ? t('flights.cancel.cannotPrice')
        : (getCustomerMessage(error) ?? t('flights.cancel.couldNotAsk'));
  }).finally(() => {
    isPricing.value = false;
  });
}

async function confirm() {
  if (isCancelling.value) {
    return;
  }

  isCancelling.value = true;
  cancelError.value = null;

  await cancel(props.order.id).then((response) => {
    answer.value = FlightCancellation.getInstance(response.data);
    quote.value = null;
    emit('changed');
  }).catch((error) => {
    const status = error.response?.status;

    if (status === 502) {
      isOnRecord.value = true;
      quote.value = null;
      emit('changed');

      return;
    }

    if (status !== 409) {
      reportUnexpectedError(error, t('travel.cancelThisBooking'));
    }

    // 409: refused - the journey has started, it is already cancelled, or a
    // request is already in progress. The order says which once read again.
    cancelError.value = getCustomerMessage(error) ?? t('flights.cancel.refused');
    quote.value = null;
    emit('changed');
  }).finally(() => {
    isCancelling.value = false;
  });
}

const isCancelled = computed(() => answer.value?.isCancelled === true || props.order.isCancelled);

/**
 * A request is out and the booking still stands: with a person at the
 * airline, or not yet answered.
 */
const isInProgress = computed(() => {
  if (isCancelled.value) {
    return false;
  }

  if (isOnRecord.value || answer.value?.awaitingAgent) {
    return true;
  }

  return request.value !== null && request.value.state !== 'REFUSED';
});

const isRefused = computed(() => !isCancelled.value && !isInProgress.value && (answer.value?.state === 'REFUSED' || request.value?.state === 'REFUSED'));

/**
 * Once tickets exist a person arranges the void or refund with the office that
 * issued them, which can take days (SD-2375): the tickets stay valid until it
 * is confirmed, and nothing is owed yet.
 */
const inProgressBody = computed(() => {
  if (isOnRecord.value) {
    return t('flights.cancel.onRecordBody');
  }

  return props.order.isTicketed ? t('flights.cancel.requestedTicketedBody') : t('flights.cancel.inProgressBody');
});

// What was charged and what is owed, from the answer if this page asked, or
// from the order's record of the request.
const charged = computed(() => answer.value?.charged ?? request.value?.charged ?? null);
const refundOwed = computed(() => answer.value?.refundOwed ?? request.value?.refundOwed ?? null);

/**
 * Nothing was paid, so nothing comes back. The api answered refund_now and
 * refund_owed with the whole price on an unpaid booking (a staging
 * installation, 17 Dec: AUD 260.21 "back" on a booking nobody paid for, raised
 * in SD-2408), so the order's is_paid decides, and neither figure is shown. A
 * missing is_paid leaves the figures as the api gave them.
 */
const isUnpaid = computed(() => props.order.isPaid === false);

const isOwedMoney = computed(() => isCancelled.value && !isUnpaid.value && (refundOwed.value?.amount ?? 0) > 0);

const requestedOn = computed(() => (request.value?.requestedAt ? moment(request.value.requestedAt).format('lll') : null));

// The order is refused cancellation while a payment is open on it, and letting
// a payment go has a warning of its own, so it is done there.
const hasWaitingPayment = computed(() => Boolean(props.order.waitingPayment));
</script>

<template>
  <section class="overflow-hidden rounded-2xl border border-gray-200 bg-white">
    <header class="border-b border-gray-100 px-5 py-4">
      <h2 class="text-sm/6 font-semibold text-gray-900">{{ $t('travel.cancellation') }}</h2>
    </header>
    <div class="p-5">
      <!-- Gone. -->
      <template v-if="isCancelled">
        <div class="flex items-start gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4 text-gray-500">
          <CheckCircleIcon class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div class="min-w-0">
            <p class="text-sm/6 font-medium text-gray-900">{{ $t('flights.cancel.cancelledTitle') }}</p>
            <p class="mt-1 text-sm/6 text-gray-600">{{ $t('flights.cancel.cancelledBody') }}</p>
            <p v-if="requestedOn" class="mt-1.5 text-xs/5 text-gray-500">{{ $t('travel.cancellationRequested', {requestedOn}) }}</p>
          </div>
        </div>
        <dl v-if="charged || (refundOwed && !isUnpaid)" class="mt-4 space-y-2 text-sm/6">
          <div v-if="charged" class="flex items-baseline justify-between gap-3">
            <dt class="text-gray-500">{{ $t('travel.chargedForCancelling') }}</dt>
            <dd class="font-medium text-gray-900 tabular-nums">{{ charged.currencyPrefixed }}</dd>
          </div>
          <div v-if="refundOwed && !isUnpaid" class="flex items-baseline justify-between gap-3">
            <dt class="text-gray-500">{{ $t('travel.refundOwedToYou') }}</dt>
            <dd class="font-medium text-gray-900 tabular-nums">{{ refundOwed.currencyPrefixed }}</dd>
          </div>
        </dl>
        <!-- Owed is not sent. Only the order's record says when it was. -->
        <p v-if="isOwedMoney && request?.refundSent" class="mt-3 flex items-start gap-1.5 text-sm/6 text-success-700">
          <CheckCircleIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />{{ $t('travel.yourRefundHasBeenSent') }}</p>
        <p v-else-if="isOwedMoney" class="mt-3 flex items-start gap-1.5 text-sm/6 text-gray-500">
          <ClockIcon class="mt-0.5 size-4 shrink-0 text-gray-400" aria-hidden="true" />{{ $t('travel.yourRefundHasntBeenSent') }}</p>
        <p v-else-if="isUnpaid" class="mt-3 text-sm/6 text-gray-600">{{ $t('flights.cancel.nothingPaid') }}</p>
      </template>
      <!-- Asked, and the booking still stands. -->
      <div v-else-if="isInProgress" class="flex items-start gap-3 rounded-xl border border-warning-200 bg-warning-50 p-4 text-warning-700">
        <ClockIcon class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div class="min-w-0">
          <p class="text-sm/6 font-medium text-gray-900">{{ $t('flights.cancel.inProgressTitle') }}</p>
          <p class="mt-1 text-sm/6 text-gray-600">{{ inProgressBody }}</p>
          <p v-if="requestedOn" class="mt-1.5 text-xs/5 text-gray-500">{{ $t('travel.cancellationRequested', {requestedOn}) }}</p>
        </div>
      </div>
      <template v-else>
        <div v-if="isRefused" class="mb-4 flex items-start gap-3 rounded-xl border border-danger-200 bg-danger-50 p-4 text-danger-600">
          <XCircleIcon class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div class="min-w-0">
            <p class="text-sm/6 font-medium text-gray-900">{{ $t('flights.cancel.refusedTitle') }}</p>
            <p class="mt-1 text-sm/6 text-gray-600">{{ $t('flights.cancel.refusedBody') }}</p>
          </div>
        </div>
        <div v-if="cancelError" class="mb-4 flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700">
          <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{{ cancelError }}</span>
        </div>
        <template v-if="canCancelNow">
          <p v-if="hasWaitingPayment" class="flex items-start gap-1.5 text-sm/6 text-gray-600">
            <ClockIcon class="mt-0.5 size-4 shrink-0 text-gray-400" aria-hidden="true" />{{ $t('travel.cancelTheWaitingPaymentFirst') }}</p>
          <!-- The price, asked fresh: it moves with the clock. -->
          <template v-else-if="quote">
            <p v-if="!quote.canBeCancelled" class="flex items-start gap-1.5 text-sm/6 text-gray-600">
              <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0 text-gray-400" aria-hidden="true" />{{ quote.reason ?? $t('flights.cancel.cannotCancel') }}</p>
            <template v-else>
              <p v-if="quote.isFree" class="flex items-start gap-1.5 text-sm/6 text-success-700">
                <CheckCircleIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />{{ $t('flights.cancel.free') }}</p>
              <dl class="mt-3 space-y-2 text-sm/6">
                <div class="flex items-baseline justify-between gap-3">
                  <dt class="text-gray-500">{{ quote.isFinal ? $t('travel.cancellationCharge') : $t('flights.cancel.estimatedCharge') }}</dt>
                  <dd class="font-medium text-gray-900 tabular-nums">{{ quote.costsNow?.currencyPrefixed }}</dd>
                </div>
                <div v-if="!isUnpaid" class="flex items-baseline justify-between gap-3">
                  <dt class="text-gray-500">{{ quote.isFinal ? $t('travel.youWouldGetBack') : $t('flights.cancel.estimatedBack') }}</dt>
                  <dd class="font-medium text-gray-900 tabular-nums">{{ quote.refundNow?.currencyPrefixed }}</dd>
                </div>
              </dl>
              <p v-if="isUnpaid" class="mt-3 text-sm/6 text-gray-600">{{ $t('flights.cancel.nothingPaid') }}</p>
              <!-- Once tickets exist the airline decides, so the figures are
              its estimate and are called one. -->
              <p v-if="!quote.isFinal" class="mt-3 text-xs/5 text-gray-500">{{ $t('flights.cancel.estimateNote') }}</p>
              <div class="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-4">
                <p class="text-sm/6 text-gray-700">{{ $t('flights.cancel.confirmBody') }}</p>
                <div class="mt-3 flex flex-col gap-2 sm:flex-row-reverse">
                  <button
                      type="button"
                      :disabled="isCancelling"
                      @click="confirm"
                      class="flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-danger-700 px-4 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-danger-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500"
                  >
                    <Spinner v-if="isCancelling" class="size-4" />
                    {{ isCancelling ? $t('flights.cancel.asking') : $t('flights.cancel.confirm') }}
                  </button>
                  <button
                      type="button"
                      :disabled="isCancelling"
                      @click="quote = null"
                      class="cursor-pointer rounded-xl px-4 py-2.5 text-sm/6 font-medium text-gray-600 transition hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                  >{{ $t('travel.keepMyBooking') }}</button>
                </div>
              </div>
            </template>
          </template>
          <template v-else>
            <p v-if="priceError" class="mb-4 flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700">
              <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{{ priceError }}</span>
            </p>
            <p class="text-sm/6 text-gray-600">{{ $t('flights.cancel.askFirst') }}</p>
            <button
                type="button"
                :disabled="isPricing"
                @click="askPrice"
                class="mt-4 flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm/6 font-semibold text-danger-600 ring-1 ring-danger-200 transition hover:bg-danger-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Spinner v-if="isPricing" class="size-4" />
              {{ isPricing ? $t('flights.cancel.checkingCost') : $t('flights.cancel.seeCost') }}
            </button>
          </template>
        </template>
        <!-- Awaiting the airline, past its deadline, or already flying. -->
        <p v-else class="flex items-start gap-1.5 text-sm/6 text-gray-500">
          <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0 text-gray-400" aria-hidden="true" />{{ order.isAwaitingConfirmation ? $t('flights.cancel.notWhilePending') : $t('flights.cancel.cannotCancel') }}</p>
      </template>
    </div>
  </section>
</template>
