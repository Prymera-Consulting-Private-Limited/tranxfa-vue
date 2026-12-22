<script setup>
import {computed, onUnmounted, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {useI18n} from 'vue-i18n';
import CustomerLayout from '@/components/CustomerLayout.vue';
import Pagination from '@/components/Pagination.vue';
import BookingSkeleton from '@/views/Travel/Bookings/Partials/BookingSkeleton.vue';
import FlightOrderCard from '@/views/Travel/Flights/Partials/FlightOrderCard.vue';
import FlightOrder from '@/models/travel/flights/flight_order.js';
import {PRODUCT} from '@/licensed_products.js';
import {getCustomerMessage, reportUnexpectedError} from '@/composables/api_utils.js';
import {useOrderUtils} from '@/composables/travel/order_utils.js';
import {FLIGHT_ORDER_POLL_MS} from '@/composables/travel/flights/flight_utils.js';
import {ExclamationTriangleIcon, PaperAirplaneIcon} from '@heroicons/vue/24/outline';

const {t} = useI18n();

const route = useRoute();
const router = useRouter();

const {orders} = useOrderUtils(PRODUCT.FLIGHTS);

const bookings = ref([]);
const pagination = ref(null);
const isLoading = ref(true);
const hasFailed = ref(false);
const failureMessage = ref(null);

// The url owns the view, so a filtered page survives a refresh and can be shared.
const page = computed(() => {
  const value = Number.parseInt(route.query.page, 10);

  return Number.isInteger(value) && value > 0 ? value : 1;
});

const upcoming = computed(() => route.query.upcoming === '1');

// Nothing is pushed when tickets are issued or a pending booking is found at
// the airline, so a list showing either is read again on a slow timer.
let pollTimer = null;

const isWaiting = computed(() => bookings.value.some(order => order.isAwaitingConfirmation || order.isAwaitingTickets));

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}

function schedulePoll() {
  stopPolling();

  if (!isWaiting.value) {
    return;
  }

  pollTimer = setTimeout(() => getBookings({quiet: true}), FLIGHT_ORDER_POLL_MS);
}

/**
 * @param {{quiet: boolean}} options A poll leaves the list on screen.
 */
async function getBookings({quiet = false} = {}) {
  if (!quiet) {
    isLoading.value = true;
  }

  hasFailed.value = false;
  failureMessage.value = null;

  await orders({page: page.value, upcoming: upcoming.value}).then((response) => {
    bookings.value = FlightOrder.getCollection(response.data.data ?? []);
    pagination.value = response.data.pagination ?? null;
  }).catch((error) => {
    reportUnexpectedError(error, t('flights.bookings.title'));

    bookings.value = [];
    pagination.value = null;
    hasFailed.value = true;
    failureMessage.value = getCustomerMessage(error)
        ?? (error.response?.status === 404 ? t('flights.bookings.notAvailable') : null);
  }).finally(() => {
    isLoading.value = false;
    schedulePoll();
  });
}

function toggleUpcoming() {
  router.replace({query: {...route.query, page: undefined, upcoming: upcoming.value ? undefined : '1'}});
}

function goToPage(next) {
  router.replace({query: {...route.query, page: next > 1 ? String(next) : undefined}});
}

watch(() => route.query, () => getBookings(), {immediate: true});

onUnmounted(stopPolling);

const hasBookings = computed(() => bookings.value.length > 0);
</script>

<template>
  <CustomerLayout>
    <main class="-mt-24 bg-gray-50 pb-12">
      <div class="mx-auto max-w-3xl px-4 sm:px-6 lg:max-w-5xl lg:px-8">
        <div class="pt-8 sm:flex sm:items-end sm:justify-between sm:gap-4">
          <div>
            <h1 class="text-base font-semibold text-gray-900">{{ $t('flights.bookings.title') }}</h1>
            <p class="mt-1 text-sm/6 text-gray-500">{{ $t('flights.bookings.intro') }}</p>
          </div>
          <div class="mt-4 flex flex-wrap items-center gap-2 sm:mt-0">
            <button
                type="button"
                @click="toggleUpcoming"
                :aria-pressed="upcoming"
                :class="[
                  upcoming ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300',
                  'cursor-pointer rounded-xl border px-3 py-2 text-sm/6 font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700',
                ]"
            >{{ $t('travel.upcomingOnly') }}</button>
          </div>
        </div>
        <div class="mt-6 space-y-4">
          <template v-if="isLoading">
            <BookingSkeleton v-for="index in 3" :key="index" />
          </template>
          <div v-else-if="hasFailed" class="flex flex-col items-center justify-center rounded-2xl border border-danger-200 bg-white px-8 py-16 text-center">
            <div class="flex size-14 items-center justify-center rounded-full bg-danger-50 text-danger-600">
              <ExclamationTriangleIcon class="size-7" aria-hidden="true" />
            </div>
            <h2 class="mt-6 text-base font-semibold text-gray-900">{{ $t('travel.weCouldntLoadYourBookings') }}</h2>
            <p class="mt-2 max-w-md text-sm/6 text-gray-500">{{ failureMessage ?? $t('travel.somethingWentWrongOnOur') }}</p>
          </div>
          <div v-else-if="!hasBookings" class="flex flex-col items-center justify-center rounded-2xl border border-gray-200 bg-white px-8 py-16 text-center">
            <div class="flex size-14 items-center justify-center rounded-full bg-gray-100 text-gray-400">
              <PaperAirplaneIcon class="size-7" aria-hidden="true" />
            </div>
            <h2 class="mt-6 text-base font-semibold text-gray-900">
              {{ upcoming ? $t('flights.bookings.noneUpcoming') : $t('flights.bookings.none') }}
            </h2>
            <p class="mt-2 max-w-md text-sm/6 text-gray-500">
              {{ upcoming ? $t('travel.tryClearingAFilter') : $t('flights.bookings.noneBody') }}
            </p>
            <RouterLink
                v-if="!upcoming"
                :to="{name: 'flights'}"
                class="mt-6 cursor-pointer rounded-xl bg-brand-700 px-4 py-2.5 text-sm/6 font-semibold text-white shadow-xs transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >{{ $t('flights.bookings.findAFlight') }}</RouterLink>
          </div>
          <template v-else>
            <FlightOrderCard v-for="order in bookings" :key="order.id" :order="order" />
            <Pagination
                v-if="pagination && pagination.total_pages > 1"
                :pagination="pagination"
                @pageClicked="goToPage"
                class="pt-2"
            />
          </template>
        </div>
      </div>
    </main>
  </CustomerLayout>
</template>
