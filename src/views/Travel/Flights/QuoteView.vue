<script setup>
import {computed, onUnmounted, ref, watch} from 'vue';
import moment from 'moment';
import {useRouter} from 'vue-router';
import {useI18n} from 'vue-i18n';
import CustomerLayout from '@/components/CustomerLayout.vue';
import FlightItinerary from '@/views/Travel/Flights/Partials/FlightItinerary.vue';
import FlightPriceLines from '@/views/Travel/Flights/Partials/FlightPriceLines.vue';
import FlightFareSummary from '@/views/Travel/Flights/Partials/FlightFareSummary.vue';
import TravellerForm from '@/views/Travel/Flights/Partials/TravellerForm.vue';
import FlightQuote from '@/models/travel/flights/flight_quote.js';
import FlightBooking from '@/models/travel/flights/flight_booking.js';
import {useFlightUtils} from '@/composables/travel/flights/flight_utils.js';
import {firstCabin} from '@/composables/travel/flights/fare_lines.js';
import {getCustomerMessage, reportUnexpectedError} from '@/composables/api_utils.js';
import {ClockIcon, ExclamationTriangleIcon} from '@heroicons/vue/24/outline';

const {t} = useI18n();

const props = defineProps({
  quoteId: {
    type: String,
    required: true,
  },
});

const router = useRouter();

const {getQuote, book} = useFlightUtils();

/**
 * @type {import('vue').Ref<FlightQuote|null>}
 */
const quote = ref(null);

const isLoading = ref(true);
const hasFailed = ref(false);
const failureMessage = ref(null);
const hasExpired = ref(false);

// Ticks so the countdown moves and the page notices the hold running out.
const now = ref(moment());
let clock = null;

function startClock() {
  clearInterval(clock);
  clock = setInterval(() => {
    now.value = moment();
  }, 1000);
}

onUnmounted(() => clearInterval(clock));

const secondsLeft = computed(() => {
  if (!quote.value?.expiresAt) {
    return null;
  }

  return Math.max(0, moment(quote.value.expiresAt).diff(now.value, 'seconds'));
});

const countdown = computed(() => {
  if (secondsLeft.value === null) {
    return null;
  }

  return t('flights.quote.countdown', {
    minutes: Math.floor(secondsLeft.value / 60),
    seconds: String(secondsLeft.value % 60).padStart(2, '0'),
  });
});

const isRunningOut = computed(() => secondsLeft.value !== null && secondsLeft.value <= 120);

const isHeld = computed(() => !hasExpired.value && (secondsLeft.value === null || secondsLeft.value > 0));

const party = computed(() => {
  const passengers = quote.value?.passengers;

  if (!passengers) {
    return null;
  }

  return [
    t('flights.travellers.adultsCount', {count: passengers.adults}, passengers.adults),
    passengers.children ? t('flights.travellers.childrenCount', {count: passengers.children}, passengers.children) : null,
    passengers.infants ? t('flights.travellers.infantsCount', {count: passengers.infants}, passengers.infants) : null,
  ].filter(Boolean).join(', ');
});

async function load() {
  isLoading.value = true;
  hasFailed.value = false;
  hasExpired.value = false;
  failureMessage.value = null;

  await getQuote(props.quoteId).then((response) => {
    quote.value = FlightQuote.getInstance(response.data);
    startClock();
  }).catch((error) => {
    quote.value = null;
    hasExpired.value = error.response?.status === 410;
    hasFailed.value = !hasExpired.value;

    if (!hasExpired.value) {
      reportUnexpectedError(error, t('flights.quote.title'));
    }

    failureMessage.value = getCustomerMessage(error)
        ?? (error.response?.status === 404 ? t('flights.quote.notFound') : null);
  }).finally(() => {
    isLoading.value = false;
  });
}

watch(() => props.quoteId, load, {immediate: true});

const isBooking = ref(false);
const bookingError = ref(null);
const validationErrors = ref(null);

/**
 * The request never reached the airline (502). The booking and its order are
 * now FAILED and this quote cannot be booked again, so the form gives way to
 * choosing the fare again.
 */
const bookingFailed = ref(false);

/**
 * Pay: books the seats with the airline, then goes straight on to paying for
 * them (SD-2408). Nothing is charged here, so an airline that refuses costs the
 * customer nothing, and they are never shown a step for the booking itself.
 *
 * Sent once. A booking that comes back UNRESOLVED may already hold seats too,
 * and a second call could hold another set, so it goes to the order, where it
 * shows as pending, and this form is not offered again.
 *
 * @param {object} payload
 */
async function submit(payload) {
  if (isBooking.value || bookingFailed.value) {
    return;
  }

  isBooking.value = true;
  bookingError.value = null;
  validationErrors.value = null;

  await book(props.quoteId, payload).then((response) => {
    const booking = FlightBooking.getInstance(response.data);

    if (booking.order.id) {
      router.push({name: booking.isHeld ? 'flightBookingPayment' : 'flightBooking', params: {id: booking.order.id}});

      return;
    }

    // A 201 without an order cannot be followed anywhere. Bookings lists it
    // once it is there, and the form stays closed so it is not booked twice.
    bookingFailed.value = true;
    bookingError.value = t('flights.quote.bookedNoOrder');
  }).catch((error) => {
    const status = error.response?.status;

    if (status === 422) {
      validationErrors.value = error.response.data?.errors ?? null;
      bookingError.value = getCustomerMessage(error);

      return;
    }

    if (status === 502) {
      bookingFailed.value = true;
    } else if (status !== 409) {
      reportUnexpectedError(error, t('flights.quote.title'));
    }

    // 409: nothing booked and nothing charged. The message says why: the fare
    // moved, the price lapsed, or the airline needs something it was not given.
    bookingError.value = getCustomerMessage(error) ?? t('flights.quote.couldNotConfirm');
  }).finally(() => {
    isBooking.value = false;
  });
}
</script>

<template>
  <CustomerLayout>
    <main class="-mt-24 bg-gray-50 pb-12">
      <div class="mx-auto max-w-6xl px-4 pt-8 sm:px-6 lg:px-8">
        <div v-if="isLoading" class="animate-pulse space-y-4">
          <div class="h-40 rounded-3xl bg-white ring-1 ring-gray-200" />
          <div class="h-72 rounded-3xl bg-white ring-1 ring-gray-200" />
        </div>
        <!-- The held price has lapsed: quote again from the search. -->
        <div v-else-if="hasExpired" class="flex flex-col items-center justify-center rounded-3xl bg-white px-8 py-16 text-center ring-1 ring-gray-200">
          <div class="flex size-14 items-center justify-center rounded-full bg-warning-50 text-warning-700">
            <ClockIcon class="size-7" aria-hidden="true" />
          </div>
          <h1 class="mt-6 text-base font-semibold text-gray-900">{{ $t('flights.quote.expiredTitle') }}</h1>
          <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ failureMessage ?? $t('flights.quote.expiredBody') }}</p>
          <RouterLink
              :to="{name: 'flights'}"
              class="mt-6 cursor-pointer rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800"
          >{{ $t('flights.results.searchAgain') }}</RouterLink>
        </div>
        <div v-else-if="hasFailed" class="flex flex-col items-center justify-center rounded-3xl bg-white px-8 py-16 text-center ring-1 ring-danger-200">
          <div class="flex size-14 items-center justify-center rounded-full bg-danger-50 text-danger-600">
            <ExclamationTriangleIcon class="size-7" aria-hidden="true" />
          </div>
          <h1 class="mt-6 text-base font-semibold text-gray-900">{{ $t('flights.quote.loadFailed') }}</h1>
          <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ failureMessage ?? $t('flights.quote.loadFailedBody') }}</p>
          <button
              type="button"
              @click="load"
              class="mt-6 cursor-pointer rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800"
          >{{ $t('common.tryAgain') }}</button>
        </div>
        <div v-else-if="quote" class="lg:grid lg:grid-cols-3 lg:items-start lg:gap-8">
          <div class="space-y-6 lg:col-span-2">
            <section class="rounded-3xl bg-white p-6 ring-1 ring-gray-200">
              <h1 class="text-lg font-semibold text-gray-900">{{ $t('flights.quote.title') }}</h1>
              <p v-if="party" class="mt-1 text-sm/6 text-gray-500">{{ party }}</p>
              <div class="mt-6 space-y-6">
                <FlightItinerary
                    v-for="(itinerary, index) in quote.itineraries"
                    :key="index"
                    :itinerary="itinerary"
                    :label="quote.itineraries.length > 1 ? (index === 0 ? $t('flights.itinerary.outbound') : $t('flights.itinerary.return')) : null"
                    detailed
                />
              </div>
              <!-- SD-2438: what the fare is, as quoted. The booking shows the
              same, written down here and never changed after. A quote made
              before that has no fare and shows nothing. -->
              <FlightFareSummary
                  v-if="quote.fare"
                  :fare="quote.fare"
                  :cabin="firstCabin(quote.itineraries)"
                  :label="$t('flights.fare.yourFare')"
                  shows-cabin
                  class="mt-6 border-t border-gray-100 pt-6"
              />
            </section>
            <!-- Who is flying. Gone once the request could not be sent: that
            quote cannot be booked again. -->
            <section v-if="!bookingFailed">
              <h2 class="mb-3 text-base font-semibold text-gray-900">{{ $t('flights.quote.whoIsFlying') }}</h2>
              <p class="mb-4 text-sm/6 text-gray-500">{{ $t('flights.quote.namesAsOnDocuments') }}</p>
              <TravellerForm
                  :passengers="quote.passengers"
                  :document-required="quote.travelDocumentRequired"
                  :phone-required="quote.contactPhoneRequired"
                  :is-submitting="isBooking"
                  :pay-amount="quote.total?.currencyPrefixed ?? null"
                  :validation-errors="validationErrors"
                  @submit="submit"
              >
                <template #before-submit>
                  <div v-if="bookingError" class="flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700">
                    <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{{ bookingError }}</span>
                  </div>
                  <p v-if="!isHeld" class="text-sm/6 text-warning-800">{{ $t('flights.quote.priceLapsed') }}</p>
                </template>
              </TravellerForm>
            </section>
            <section v-else class="rounded-3xl bg-white px-8 py-10 text-center ring-1 ring-danger-200">
              <h2 class="text-base font-semibold text-gray-900">{{ $t('flights.quote.couldNotConfirmTitle') }}</h2>
              <p class="mt-2 text-sm/6 text-gray-500">{{ bookingError }}</p>
              <p class="mt-1 text-sm/6 text-gray-500">{{ $t('flights.quote.chooseAgain') }}</p>
              <RouterLink
                  :to="{name: 'flights'}"
                  class="mt-6 inline-flex cursor-pointer rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800"
              >{{ $t('flights.results.searchAgain') }}</RouterLink>
            </section>
          </div>
          <!-- The price, held -->
          <aside class="mt-6 space-y-4 lg:sticky lg:top-6 lg:mt-0">
            <section class="rounded-3xl bg-white p-6 ring-1 ring-gray-200">
              <h2 class="text-sm/6 font-semibold text-gray-900">{{ $t('flights.price.title') }}</h2>
              <FlightPriceLines :lines="quote.breakdown" :total="quote.total" class="mt-4" />
              <p class="mt-4 text-xs/5 text-gray-500">{{ $t('flights.price.confirmedByAirline') }}</p>
            </section>
            <div v-if="countdown" :class="[isRunningOut ? 'border-danger-200 bg-danger-50 text-danger-800' : 'border-warning-200 bg-warning-50 text-warning-900', 'flex items-start gap-3 rounded-2xl border px-5 py-4']">
              <ClockIcon class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div class="text-sm/6">
                <p class="font-medium">{{ isHeld ? $t('flights.quote.priceHeldFor', {time: countdown}) : $t('flights.quote.priceLapsedShort') }}</p>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </main>
  </CustomerLayout>
</template>
