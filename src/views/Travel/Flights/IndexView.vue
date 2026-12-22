<script setup>
import {computed, onUnmounted, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {useI18n} from 'vue-i18n';
import CustomerLayout from '@/components/CustomerLayout.vue';
import FlightSearchBar from '@/views/Travel/Flights/Partials/FlightSearchBar.vue';
import FlightOfferCard from '@/views/Travel/Flights/Partials/FlightOfferCard.vue';
import FareOptions from '@/views/Travel/Flights/Partials/FareOptions.vue';
import FlightSearch from '@/models/travel/flights/flight_search.js';
import FlightOffer from '@/models/travel/flights/flight_offer.js';
import {
  getAvailabilityPayload,
  getCriteria,
  getQuery,
  getSearchPayload,
  isSearchable,
  SEARCH_MODE,
  useFlightUtils,
} from '@/composables/travel/flights/flight_utils.js';
import {getCustomerMessage, reportUnexpectedError} from '@/composables/api_utils.js';
import {ArrowPathIcon, ExclamationTriangleIcon, PaperAirplaneIcon} from '@heroicons/vue/24/outline';

const {t} = useI18n();

const route = useRoute();
const router = useRouter();

const {search, availability, brandedFares, createQuote} = useFlightUtils();

const criteria = ref(getCriteria(route.query));

/**
 * @type {import('vue').Ref<FlightSearch|null>}
 */
const results = ref(null);

const isLoading = ref(false);
const hasFailed = ref(false);
const failureMessage = ref(null);

// What the results on screen were asked with, so they are named by the search
// that produced them and not by whatever the bar now holds.
const resultsMode = ref(SEARCH_MODE.PRICE);

const isSchedule = computed(() => resultsMode.value === SEARCH_MODE.SCHEDULE);

const offers = computed(() => results.value?.offers ?? []);

const hasSearch = computed(() => isSearchable(criteria.value));

// Choosing a fare: its options first where it is a priced fare, then a quote.
// Declared before the watch below, which searches as the page is set up.
const busyId = ref(null);

/**
 * The api's words about why a choice could not be priced, on the card that was
 * chosen.
 *
 * @type {import('vue').Ref<{offerId: string, message: string}|null>}
 */
const chooseError = ref(null);

/**
 * @type {import('vue').Ref<{offer: FlightOffer, fares: FlightOffer[]}|null>}
 */
const fareChoice = ref(null);

// Every offer id dies when its search expires, so the page says so at that
// moment rather than letting the customer pick something already dead.
const isExpired = ref(false);
let expiryTimer = null;

function watchExpiry() {
  clearTimeout(expiryTimer);
  isExpired.value = false;

  const expiresAt = results.value?.expiresAt ? new Date(results.value.expiresAt).getTime() : null;

  if (expiresAt === null) {
    return;
  }

  const wait = expiresAt - Date.now();

  if (wait <= 0) {
    isExpired.value = true;

    return;
  }

  // setTimeout cannot wait longer than about 24 days; a search lives minutes.
  expiryTimer = setTimeout(() => {
    isExpired.value = true;
  }, Math.min(wait, 2 ** 31 - 1));
}

onUnmounted(() => clearTimeout(expiryTimer));

// Answers can arrive out of order when the customer searches twice quickly.
let latestSearch = 0;

async function runSearch() {
  const ticket = ++latestSearch;
  const asked = criteria.value;

  isLoading.value = true;
  hasFailed.value = false;
  failureMessage.value = null;
  chooseError.value = null;
  fareChoice.value = null;

  const request = asked.mode === SEARCH_MODE.SCHEDULE
      ? availability(getAvailabilityPayload(asked)).then(response => FlightSearch.getSchedule(response.data))
      : search(getSearchPayload(asked)).then(response => FlightSearch.getInstance(response.data));

  await request.then((answer) => {
    if (ticket !== latestSearch) {
      return;
    }

    results.value = answer;
    resultsMode.value = asked.mode;
    watchExpiry();
  }).catch((error) => {
    if (ticket !== latestSearch) {
      return;
    }

    reportUnexpectedError(error, t('flights.search.searchFlights'));
    results.value = null;
    hasFailed.value = true;
    failureMessage.value = getCustomerMessage(error);
  }).finally(() => {
    if (ticket === latestSearch) {
      isLoading.value = false;
    }
  });
}

/**
 * The url is the only thing that starts a search, so a refresh, a shared link
 * and the back button all ask the same question again.
 */
watch(() => route.query, (query) => {
  criteria.value = getCriteria(query);

  if (!isSearchable(criteria.value)) {
    results.value = null;
    hasFailed.value = false;

    return;
  }

  runSearch();
}, {immediate: true});

/**
 * @param {object} next
 */
function updateSearch(next) {
  const query = getQuery(next);

  // The same search again is a refresh: the bar's Search button after the
  // results expired, or a customer checking for new fares.
  if (JSON.stringify(query) === JSON.stringify(getQuery(criteria.value))) {
    runSearch();

    return;
  }

  router.replace({query});
}

function searchAgain() {
  runSearch();
}

/**
 * @param {FlightOffer} offer
 */
async function choose(offer) {
  if (busyId.value) {
    return;
  }

  chooseError.value = null;

  // A flight from a schedule has no fare options: the answer is always empty.
  if (isSchedule.value) {
    await quote(offer);

    return;
  }

  busyId.value = offer.id;

  const fares = await brandedFares(offer.id).then((response) => {
    return FlightOffer.getCollection(response.data?.fares);
  }).catch((error) => {
    // Out of date: the same answer a quote would give, said now.
    if (error.response?.status === 409) {
      chooseError.value = {offerId: offer.id, message: getCustomerMessage(error) ?? t('flights.offer.outOfDate')};

      return null;
    }

    // Fare options are an extra, never a gate. Without them the customer
    // carries on with the fare they chose.
    reportUnexpectedError(error, t('flights.fares.title'));

    return [];
  });

  busyId.value = null;

  if (fares === null) {
    return;
  }

  if (fares.length === 0) {
    await quote(offer);

    return;
  }

  fareChoice.value = {offer, fares};
}

/**
 * Confirms the fare with the airline and moves on to its held price. A 409 is
 * ordinary: the fare has gone, the search expired, or a scheduled flight has
 * no fare in the cabin asked for. The customer chooses again.
 *
 * @param {FlightOffer} offer
 */
async function quote(offer) {
  busyId.value = offer.id;
  chooseError.value = null;

  await createQuote(offer.id).then((response) => {
    router.push({name: 'flightQuote', params: {id: response.data.id}});
  }).catch((error) => {
    if (error.response?.status !== 409) {
      reportUnexpectedError(error, t('flights.offer.select'));
    }

    chooseError.value = {
      offerId: fareChoice.value?.offer.id ?? offer.id,
      message: getCustomerMessage(error) ?? t('flights.offer.couldNotPrice'),
    };
    fareChoice.value = null;
  }).finally(() => {
    busyId.value = null;
  });
}

const heading = computed(() => {
  if (!hasSearch.value) {
    return t('flights.results.whereTo');
  }

  if (isLoading.value) {
    return t('flights.results.searching');
  }

  if (hasFailed.value || !results.value) {
    return t('flights.results.title');
  }

  return isSchedule.value
      ? t('flights.results.flightsFound', {count: offers.value.length}, offers.value.length)
      : t('flights.results.faresFound', {count: offers.value.length}, offers.value.length);
});

const subheading = computed(() => {
  if (!hasSearch.value) {
    return t('flights.results.whereToHint');
  }

  if (!results.value || isLoading.value) {
    return null;
  }

  return isSchedule.value ? t('flights.results.scheduleHint') : t('flights.results.priceHint');
});
</script>

<template>
  <CustomerLayout>
    <main class="-mt-24 pb-12 bg-gray-50">
      <div class="mx-auto max-w-3xl px-4 sm:px-6 lg:max-w-7xl lg:px-8">
        <FlightSearchBar
            :criteria="criteria"
            :origin="results?.origin ?? null"
            :destination="results?.destination ?? null"
            :is-loading="isLoading"
            @search="updateSearch"
        />
        <div class="mt-8">
          <h1 class="text-base font-semibold text-gray-900">{{ heading }}</h1>
          <p v-if="subheading" class="mt-1 text-sm/6 text-gray-500">{{ subheading }}</p>
        </div>
        <section class="mt-6 space-y-4">
          <!-- Nothing asked yet -->
          <div v-if="!hasSearch" class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-300 bg-white px-8 py-16 text-center">
            <div class="flex size-14 items-center justify-center rounded-full bg-brand-50 text-brand-700">
              <PaperAirplaneIcon class="size-7" aria-hidden="true" />
            </div>
            <h2 class="mt-6 text-base font-semibold text-gray-900">{{ $t('flights.results.startTitle') }}</h2>
            <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ $t('flights.results.startBody') }}</p>
          </div>
          <!-- Searching -->
          <template v-else-if="isLoading">
            <div v-for="index in 4" :key="index" class="h-36 animate-pulse rounded-2xl bg-white ring-1 ring-gray-200" />
          </template>
          <!-- The search itself could not be made. Never shown for an empty answer. -->
          <div v-else-if="hasFailed" class="flex flex-col items-center justify-center rounded-2xl border border-danger-200 bg-white px-8 py-16 text-center">
            <div class="flex size-14 items-center justify-center rounded-full bg-danger-50 text-danger-600">
              <ExclamationTriangleIcon class="size-7" aria-hidden="true" />
            </div>
            <h2 class="mt-6 text-base font-semibold text-gray-900">{{ $t('flights.results.failedTitle') }}</h2>
            <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ failureMessage ?? $t('flights.results.failedBody') }}</p>
            <button
                type="button"
                @click="searchAgain"
                class="mt-6 cursor-pointer rounded-xl bg-brand-700 px-5 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >{{ $t('common.tryAgain') }}</button>
          </div>
          <!-- An empty list is an answer: nothing flies that day -->
          <div v-else-if="offers.length === 0" class="flex flex-col items-center justify-center rounded-2xl border border-gray-200 bg-white px-8 py-16 text-center">
            <h2 class="text-base font-semibold text-gray-900">{{ $t('flights.results.noneTitle') }}</h2>
            <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ isSchedule ? $t('flights.results.noneScheduleBody') : $t('flights.results.noneBody') }}</p>
          </div>
          <template v-else>
            <!-- Every offer id has died with its search -->
            <div v-if="isExpired" class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning-200 bg-warning-50 px-5 py-4">
              <p class="text-sm/6 text-warning-900">{{ $t('flights.results.expired') }}</p>
              <button
                  type="button"
                  @click="searchAgain"
                  class="flex cursor-pointer items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-sm/6 font-semibold text-gray-900 ring-1 ring-gray-200 transition hover:bg-gray-50"
              >
                <ArrowPathIcon class="size-4" aria-hidden="true" />{{ $t('flights.results.searchAgain') }}</button>
            </div>
            <FareOptions
                v-if="fareChoice"
                :offer="fareChoice.offer"
                :fares="fareChoice.fares"
                :busy-id="busyId"
                @select="quote"
                @back="fareChoice = null"
            />
            <template v-else>
              <div v-for="offer in offers" :key="offer.id">
                <FlightOfferCard
                    :offer="offer"
                    :is-busy="busyId === offer.id"
                    :disabled="(busyId !== null && busyId !== offer.id) || isExpired"
                    @select="choose"
                />
                <p v-if="chooseError?.offerId === offer.id" class="mt-2 flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700">
                  <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{{ chooseError.message }}</span>
                </p>
              </div>
            </template>
          </template>
        </section>
      </div>
    </main>
  </CustomerLayout>
</template>
