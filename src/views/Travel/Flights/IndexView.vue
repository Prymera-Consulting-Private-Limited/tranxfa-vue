<script setup>
import {computed, nextTick, onUnmounted, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {useI18n} from 'vue-i18n';
import CustomerLayout from '@/components/CustomerLayout.vue';
import FlightSearchBar from '@/views/Travel/Flights/Partials/FlightSearchBar.vue';
import FlightOfferCard from '@/views/Travel/Flights/Partials/FlightOfferCard.vue';
import FareOptions from '@/views/Travel/Flights/Partials/FareOptions.vue';
import FlightFilters from '@/views/Travel/Flights/Partials/FlightFilters.vue';
import FlightSort from '@/views/Travel/Flights/Partials/FlightSort.vue';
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
import {
  getDefaultSort,
  getFacets,
  getFilteredResults,
  getFilters,
  getFiltersFromQuery,
  getFiltersQuery,
  getSortedResults,
  getSortFromQuery,
  getSortOptions,
  getSortQuery,
} from '@/composables/travel/flights/flight_filters.js';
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

// SD-2450: filters and sort narrow and order the offers already here, and
// nothing else: the fare options and the choosing work on the offer chosen.
// They live on the url beside the criteria, as the hotel results' filters and
// sort do, and are read from it by applyQuery below and never set directly, so
// a refresh, the back button and a shared link all show what was on screen.
const filters = ref(getFilters());
const sort = ref(getDefaultSort(false));

const sortOptions = computed(() => getSortOptions(isSchedule.value));

// The answer's own currency and decimal places, for the price slider's label.
const money = computed(() => ({
  currency: results.value?.currency ?? '',
  decimalPlaces: results.value?.currencyDecimalPlaces ?? null,
}));

// From the unfiltered offers, so no option vanishes while it is in use.
const facets = computed(() => getFacets(offers.value, money.value));

const filteredOffers = computed(() => getFilteredResults(offers.value, filters.value));

const shownOffers = computed(() => getSortedResults(filteredOffers.value, sort.value));

/**
 * The criteria, then the filters and the sort, as one url, so a filter or a
 * sort replays the way the search does. Defaults stay off it, as they do for
 * the criteria.
 *
 * @param {{filters?: object, sort?: string}} patch
 * @returns {object}
 */
function getListQuery(patch = {}) {
  const isScheduleSearch = criteria.value.mode === SEARCH_MODE.SCHEDULE;

  return {
    ...getQuery(criteria.value),
    ...getFiltersQuery(patch.filters ?? filters.value),
    sort: getSortQuery(patch.sort ?? sort.value, isScheduleSearch),
  };
}

/**
 * A change of url and nothing more, replacing this one as the hotel filters
 * do: applyQuery finds the criteria unchanged and asks the api nothing.
 *
 * @param {object} next
 * @returns {Promise}
 */
function updateFilters(next) {
  return router.replace({query: getListQuery({filters: next})});
}

const resultsHeading = ref(null);

// Clear filters goes with the empty state it sits in, and focus would go with
// it to the page itself. It is handed to the results heading instead, once
// the url has landed, so a screen reader reads out the count the clearing
// brought back.
async function clearFilters() {
  await updateFilters(getFilters());

  await nextTick();
  resultsHeading.value?.focus();
}

/**
 * @param {string} value
 */
function updateSort(value) {
  router.replace({query: getListQuery({sort: value})});
}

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
  // The filters and the sort are the url's, and stay as they are: a different
  // search arrives on a url without them (updateSearch), and the same search
  // asked again keeps them.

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
 * The criteria as the url writes them, so the same search reads the same
 * however its url was spelt. A schedule whose link names no cabin is made for
 * economy (getAvailabilityPayload), and the bar shows and sends economy for
 * it, so the two are one search and its filters stay.
 *
 * @param {object} next As getCriteria answers it.
 * @returns {string}
 */
function getSignature(next) {
  const isScheduleSearch = next.mode === SEARCH_MODE.SCHEDULE;

  return JSON.stringify(getQuery({...next, travelClass: next.travelClass ?? (isScheduleSearch ? 'ECONOMY' : null)}));
}

// Nothing has been searched yet, so the first url always runs.
let appliedSearch = null;

/**
 * The url is the only thing that starts a search, so a refresh, a shared link
 * and the back button all ask the same question again. The filters and the
 * sort are read from it every time, but only a change of criteria searches:
 * a filter, the sort, or a step back to the same search with other filters
 * narrows and orders the answer already here and asks the api nothing.
 *
 * A sort is read against the url's own mode, so cheapest on a schedule link
 * is the schedule's first order.
 *
 * @param {object} query
 */
function applyQuery(query) {
  const next = getCriteria(query);
  const isScheduleSearch = next.mode === SEARCH_MODE.SCHEDULE;

  filters.value = getFiltersFromQuery(query, isScheduleSearch);
  sort.value = getSortFromQuery(query, isScheduleSearch);

  const signature = getSignature(next);

  if (signature === appliedSearch) {
    return;
  }

  appliedSearch = signature;
  criteria.value = next;

  if (!isSearchable(next)) {
    results.value = null;
    hasFailed.value = false;

    return;
  }

  runSearch();
}

watch(() => route.query, applyQuery, {immediate: true});

/**
 * A different search is a navigation, and applyQuery runs it from there. Its
 * url carries none of this search's filters or sort: a stop, an airline or a
 * price ceiling chosen on one search says nothing about the next, and the
 * other mode may not offer the sort.
 *
 * @param {object} next
 */
function updateSearch(next) {
  // The same search again is a refresh: the bar's Search button after the
  // results expired, or a customer checking for new fares. The url stays as
  // it is, and the filters and the sort on it with it, as they do for hotels.
  if (getSignature(next) === appliedSearch) {
    runSearch();

    return;
  }

  router.replace({query: getQuery(next)});
}

// The same search, so the filters and the sort stay.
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

  const total = offers.value.length;
  const shown = filteredOffers.value.length;

  // The named values go before the count, or vue-i18n reads them as options.
  if (shown < total) {
    return isSchedule.value
        ? t('flights.results.flightsShowing', {matchCount: shown, totalCount: total}, total)
        : t('flights.results.faresShowing', {matchCount: shown, totalCount: total}, total);
  }

  return isSchedule.value
      ? t('flights.results.flightsFound', {count: total}, total)
      : t('flights.results.faresFound', {count: total}, total);
});

const subheading = computed(() => {
  if (!hasSearch.value) {
    return t('flights.results.whereToHint');
  }

  if (!results.value || isLoading.value) {
    return null;
  }

  // The hints name the order the results first come in, which the sort can change.
  const isResorted = sort.value !== getDefaultSort(isSchedule.value);

  if (isSchedule.value) {
    return isResorted ? t('flights.results.scheduleHintSorted') : t('flights.results.scheduleHint');
  }

  return isResorted ? t('flights.results.priceHintSorted') : t('flights.results.priceHint');
});

// Something to narrow and order: answered, more than one offer, and not while
// the fare options for one of them are open.
const showFilters = computed(() => {
  return hasSearch.value && !isLoading.value && !hasFailed.value && offers.value.length > 1 && fareChoice.value === null;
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
        <div class="mt-8 sm:flex sm:items-end sm:justify-between sm:gap-4">
          <div>
            <!-- Where focus lands after Clear filters. A place to read from,
            not a control, so it is out of the tab order; ringed only when a
            keyboard brought it here. -->
            <h1 ref="resultsHeading" tabindex="-1" class="text-base font-semibold text-gray-900 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">{{ heading }}</h1>
            <p v-if="subheading" class="mt-1 text-sm/6 text-gray-500">{{ subheading }}</p>
          </div>
          <FlightSort v-if="showFilters" :model-value="sort" @update:model-value="updateSort" :options="sortOptions" class="mt-3 sm:mt-0" />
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
          <!-- SD-2450: the filters in a column of their own beside the results
          from lg, as the hotel results have them, and behind a button above
          them until then. -->
          <div v-else class="lg:grid lg:grid-cols-4 lg:items-start lg:gap-6">
            <FlightFilters
                v-if="showFilters"
                :facets="facets"
                :filters="filters"
                :money="money"
                :match-count="filteredOffers.length"
                :total-count="offers.length"
                :origin="results.origin?.iataCode ?? criteria.origin"
                :destination="results.destination?.iataCode ?? criteria.destination"
                :is-schedule="isSchedule"
                @update:filters="updateFilters"
                class="lg:col-span-1"
            />
            <div :class="[showFilters ? 'mt-4 lg:col-span-3 lg:mt-0' : 'lg:col-span-4', 'min-w-0 space-y-4']">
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
              <!-- The filters left nothing: the search itself found plenty -->
              <div v-else-if="shownOffers.length === 0" class="flex flex-col items-center justify-center rounded-2xl border border-gray-200 bg-white px-8 py-16 text-center">
                <h2 class="text-base font-semibold text-gray-900">{{ isSchedule ? $t('flights.results.noneMatchScheduleTitle') : $t('flights.results.noneMatchTitle') }}</h2>
                <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ $t('flights.results.noneMatchBody') }}</p>
                <button
                    type="button"
                    @click="clearFilters"
                    class="mt-6 cursor-pointer rounded-xl bg-white px-4 py-2 text-sm/6 font-semibold text-gray-900 ring-1 ring-gray-200 transition hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >{{ $t('flights.results.clearFilters') }}</button>
              </div>
              <template v-else>
                <div v-for="offer in shownOffers" :key="offer.id">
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
            </div>
          </div>
        </section>
      </div>
    </main>
  </CustomerLayout>
</template>
