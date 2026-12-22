<script setup>
import {computed, onUnmounted, ref, watch} from 'vue';
import moment from 'moment';
import VueDatePicker from '@vuepic/vue-datepicker';
import {Popover, PopoverButton, PopoverPanel} from '@headlessui/vue';
import {ArrowsRightLeftIcon, CalendarDaysIcon, ChevronDownIcon, MagnifyingGlassIcon, MinusIcon, PlusIcon, UserGroupIcon} from '@heroicons/vue/24/outline';
import {useI18n} from 'vue-i18n';
import AirportPicker from '@/views/Travel/Flights/Partials/AirportPicker.vue';
import FlightLocation from '@/models/travel/flights/flight_location.js';
import {
  cabinLabel,
  DEFAULT_DEPARTURE_TIME,
  isSearchable,
  MAX_TRAVELLERS,
  MIN_ADULTS,
  SEARCH_MODE,
  TRAVEL_CLASSES,
} from '@/composables/travel/flights/flight_utils.js';

const {t} = useI18n();

/**
 * The flight search, either way: by price, one way or return; or by schedule,
 * one way on a day from a time. It edits a copy of the criteria and hands the
 * whole thing back on Search, so the page can put it on the url.
 */
const props = defineProps({
  criteria: {
    type: Object,
    required: true,
  },

  origin: {
    type: FlightLocation,
    default: null,
  },

  destination: {
    type: FlightLocation,
    default: null,
  },

  isLoading: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(['search']);

const draft = ref({...props.criteria});

/**
 * Return unless the url said otherwise: a one-way link has a departure and no
 * return, but a fresh page, with no dates at all, offers the commoner trip. A
 * schedule is always one way.
 *
 * @param {object} criteria
 * @returns {boolean}
 */
function getIsReturn(criteria) {
  return criteria.mode === SEARCH_MODE.PRICE && (criteria.returnDate !== null || criteria.departureDate === null);
}

const isReturn = ref(getIsReturn(props.criteria));

const dates = ref(getDates(props.criteria));

watch(() => props.criteria, (criteria) => {
  draft.value = {...criteria};
  isReturn.value = getIsReturn(criteria);
  dates.value = getDates(criteria);
});

/**
 * @param {object} criteria
 * @returns {Array<string>|string|null}
 */
function getDates(criteria) {
  return criteria.returnDate ? [criteria.departureDate, criteria.returnDate] : criteria.departureDate;
}

const isSchedule = computed(() => draft.value.mode === SEARCH_MODE.SCHEDULE);

// A schedule is one way, so choosing it puts the calendar on a single date.
function setMode(mode) {
  draft.value.mode = mode;

  if (mode === SEARCH_MODE.SCHEDULE) {
    isReturn.value = false;
    dates.value = Array.isArray(dates.value) ? dates.value[0] : dates.value;
  }
}

function setReturn(value) {
  isReturn.value = value;
  const first = Array.isArray(dates.value) ? dates.value[0] : dates.value;

  dates.value = value && first ? [first, null] : first;
}

function swap() {
  const origin = draft.value.origin;

  draft.value.origin = draft.value.destination;
  draft.value.destination = origin;
}

// Whichever airport the customer picked last, remembered so the swap shows
// names and not bare codes.
const originLocation = computed(() => props.origin?.iataCode === draft.value.origin ? props.origin : (props.destination?.iataCode === draft.value.origin ? props.destination : null));
const destinationLocation = computed(() => props.destination?.iataCode === draft.value.destination ? props.destination : (props.origin?.iataCode === draft.value.destination ? props.origin : null));

// The calendar shows two months only once the bar is laid out across.
const wideViewport = window.matchMedia('(min-width: 1024px)');
const isWide = ref(wideViewport.matches);

function trackViewport(event) {
  isWide.value = event.matches;
}

wideViewport.addEventListener('change', trackViewport);
onUnmounted(() => wideViewport.removeEventListener('change', trackViewport));

const departureDate = computed(() => {
  const first = Array.isArray(dates.value) ? dates.value[0] : dates.value;

  return first ? moment(first).format('YYYY-MM-DD') : null;
});

const returnDate = computed(() => {
  if (!isReturn.value || !Array.isArray(dates.value) || !dates.value[1]) {
    return null;
  }

  return moment(dates.value[1]).format('YYYY-MM-DD');
});

const datesLabel = computed(() => {
  if (!departureDate.value) {
    return t('flights.search.chooseDates');
  }

  const out = moment(departureDate.value).format('ddd, D MMM');

  if (!isReturn.value) {
    return out;
  }

  return returnDate.value
      ? t('flights.search.dateRange', {from: out, to: moment(returnDate.value).format('ddd, D MMM')})
      : t('flights.search.chooseReturnDate', {from: out});
});

const TRAVELLER_KINDS = computed(() => [
  {key: 'adults', label: t('flights.travellers.adults'), hint: t('flights.travellers.adultsHint')},
  {key: 'children', label: t('flights.travellers.children'), hint: t('flights.travellers.childrenHint')},
  {key: 'infants', label: t('flights.travellers.infants'), hint: t('flights.travellers.infantsHint')},
]);

const travellerCount = computed(() => draft.value.adults + draft.value.children + draft.value.infants);

/**
 * Nine in all, at least one adult, and an infant needs an adult's lap: the
 * rules the api enforces, applied before anything is sent.
 *
 * @param {string} key
 * @returns {boolean}
 */
function canIncrease(key) {
  if (travellerCount.value >= MAX_TRAVELLERS) {
    return false;
  }

  return key !== 'infants' || draft.value.infants < draft.value.adults;
}

/**
 * @param {string} key
 * @returns {boolean}
 */
function canDecrease(key) {
  if (key === 'adults') {
    return draft.value.adults > MIN_ADULTS && draft.value.adults > draft.value.infants;
  }

  return draft.value[key] > 0;
}

function step(key, amount) {
  if (amount > 0 ? canIncrease(key) : canDecrease(key)) {
    draft.value[key] += amount;
  }
}

const travellersLabel = computed(() => t('flights.travellers.summary', {count: travellerCount.value}, travellerCount.value));

/**
 * The cabin choice. "Any cabin" is a price search only: a schedule is made
 * for one cabin, ECONOMY unless another is chosen.
 */
const cabin = computed({
  get: () => draft.value.travelClass ?? (isSchedule.value ? 'ECONOMY' : ''),
  set: value => {
    draft.value.travelClass = value || null;
  },
});

const canSearch = computed(() => {
  const criteria = {...draft.value, departureDate: departureDate.value};

  return isSearchable(criteria) && (!isReturn.value || returnDate.value !== null);
});

const sameAirport = computed(() => Boolean(draft.value.origin) && draft.value.origin === draft.value.destination);

function search() {
  if (!canSearch.value) {
    return;
  }

  emit('search', {
    ...draft.value,
    departureDate: departureDate.value,
    returnDate: isSchedule.value ? null : returnDate.value,
    departureTime: isSchedule.value ? (draft.value.departureTime || DEFAULT_DEPARTURE_TIME) : DEFAULT_DEPARTURE_TIME,
    travelClass: draft.value.travelClass ?? (isSchedule.value ? 'ECONOMY' : null),
  });
}
</script>

<template>
  <div class="bg-white p-2 shadow-lg ring-1 ring-black/5">
    <!-- How to choose, and which trip -->
    <div class="flex flex-wrap items-center justify-between gap-3 px-2 pt-1 pb-3">
      <div class="inline-flex rounded-xl bg-gray-100 p-1" role="radiogroup" :aria-label="$t('flights.search.howToChoose')">
        <button
            type="button"
            role="radio"
            :aria-checked="!isSchedule"
            @click="setMode(SEARCH_MODE.PRICE)"
            :class="[!isSchedule ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900', 'cursor-pointer rounded-lg px-3 py-1.5 text-sm/6 font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700']"
        >{{ $t('flights.search.byPrice') }}</button>
        <button
            type="button"
            role="radio"
            :aria-checked="isSchedule"
            @click="setMode(SEARCH_MODE.SCHEDULE)"
            :class="[isSchedule ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900', 'cursor-pointer rounded-lg px-3 py-1.5 text-sm/6 font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700']"
        >{{ $t('flights.search.bySchedule') }}</button>
      </div>
      <div v-if="!isSchedule" class="flex items-center gap-4 text-sm/6 text-gray-700">
        <label class="flex cursor-pointer items-center gap-2">
          <input type="radio" name="trip" :checked="isReturn" @change="setReturn(true)" class="size-4 cursor-pointer accent-brand-700" />
          {{ $t('flights.search.returnTrip') }}
        </label>
        <label class="flex cursor-pointer items-center gap-2">
          <input type="radio" name="trip" :checked="!isReturn" @change="setReturn(false)" class="size-4 cursor-pointer accent-brand-700" />
          {{ $t('flights.search.oneWay') }}
        </label>
      </div>
      <p v-else class="text-xs/5 text-gray-500">{{ $t('flights.search.scheduleHint') }}</p>
    </div>
    <div class="flex flex-col divide-y divide-gray-200 border-t border-gray-200 lg:flex-row lg:items-stretch lg:divide-x lg:divide-y-0">
      <!-- From and to -->
      <div class="relative flex flex-col divide-y divide-gray-200 lg:flex-[2] lg:flex-row lg:divide-x lg:divide-y-0">
        <AirportPicker v-model="draft.origin" :location="originLocation" :label="$t('flights.search.from')" />
        <button
            type="button"
            @click="swap"
            :aria-label="$t('flights.search.swap')"
            class="absolute top-1/2 right-4 z-10 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 shadow-xs transition hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 lg:right-auto lg:left-1/2 lg:-translate-x-1/2"
        >
          <ArrowsRightLeftIcon class="size-4 rotate-90 lg:rotate-0" aria-hidden="true" />
        </button>
        <AirportPicker v-model="draft.destination" :location="destinationLocation" :label="$t('flights.search.to')" />
      </div>
      <!-- Dates -->
      <Popover as="div" class="relative flex flex-1">
        <PopoverButton class="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          <CalendarDaysIcon class="size-5 shrink-0 text-gray-400" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="text-xs/5 text-gray-500">{{ isReturn ? $t('flights.search.departReturn') : $t('flights.search.depart') }}</p>
            <p class="truncate text-sm/6 font-medium text-gray-900">{{ datesLabel }}</p>
          </div>
        </PopoverButton>
        <PopoverPanel v-slot="{ close }" class="flight-calendar absolute top-full left-0 z-20 mt-2 rounded-xl border border-gray-200 bg-white shadow-lg">
          <VueDatePicker
              v-if="isReturn"
              v-model="dates"
              inline
              range
              :multi-calendars="isWide ? 2 : 1"
              :min-date="new Date()"
              :enable-time-picker="false"
              :clearable="false"
              auto-apply
              @range-end="close()"
          />
          <VueDatePicker
              v-else
              v-model="dates"
              inline
              :min-date="new Date()"
              :enable-time-picker="false"
              :clearable="false"
              auto-apply
              @update:model-value="close()"
          />
        </PopoverPanel>
      </Popover>
      <!-- From what time, for a schedule -->
      <label v-if="isSchedule" class="flex flex-1 items-center gap-3 px-4 py-3">
        <div class="min-w-0 flex-1">
          <span class="block text-xs/5 text-gray-500">{{ $t('flights.search.leavingFrom') }}</span>
          <input
              v-model="draft.departureTime"
              type="time"
              step="1800"
              class="w-full border-0 p-0 text-sm/6 font-medium text-gray-900 focus:outline-0"
          />
        </div>
      </label>
      <!-- Travellers and cabin -->
      <Popover as="div" class="relative flex flex-1" v-slot="{ open }">
        <PopoverButton class="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          <UserGroupIcon class="size-5 shrink-0 text-gray-400" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="text-xs/5 text-gray-500">{{ $t('flights.search.travellersAndCabin') }}</p>
            <p class="truncate text-sm/6 font-medium text-gray-900">{{ travellersLabel }} · {{ cabin ? cabinLabel(cabin) : $t('flights.cabin.any') }}</p>
          </div>
          <ChevronDownIcon :class="[open ? 'rotate-180' : '', 'size-4 shrink-0 text-gray-400 transition']" aria-hidden="true" />
        </PopoverButton>
        <PopoverPanel v-slot="{ close }" class="absolute top-full right-0 z-20 mt-2 w-80 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-lg">
          <div v-for="kind in TRAVELLER_KINDS" :key="kind.key" class="flex items-center justify-between gap-3 py-2">
            <p class="truncate text-sm/6 text-gray-700">
              {{ kind.label }}
              <span class="ml-0.5 text-xs/5 text-gray-500">{{ kind.hint }}</span>
            </p>
            <div class="flex shrink-0 items-center gap-2.5">
              <button
                  type="button"
                  :disabled="!canDecrease(kind.key)"
                  @click="step(kind.key, -1)"
                  class="flex size-6 cursor-pointer items-center justify-center rounded-full border border-gray-300 text-gray-600 transition hover:border-gray-400 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-30"
                  :aria-label="$t('flights.travellers.fewer', {kind: kind.label})"
              >
                <MinusIcon class="size-3" aria-hidden="true" />
              </button>
              <span class="w-4 text-center text-sm/6 font-medium tabular-nums">{{ draft[kind.key] }}</span>
              <button
                  type="button"
                  :disabled="!canIncrease(kind.key)"
                  @click="step(kind.key, 1)"
                  class="flex size-6 cursor-pointer items-center justify-center rounded-full border border-gray-300 text-gray-600 transition hover:border-gray-400 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-30"
                  :aria-label="$t('flights.travellers.more', {kind: kind.label})"
              >
                <PlusIcon class="size-3" aria-hidden="true" />
              </button>
            </div>
          </div>
          <p class="pt-1 text-xs/5 text-gray-500">{{ $t('flights.travellers.rules', {max: MAX_TRAVELLERS}) }}</p>
          <label class="mt-3 block border-t border-gray-100 pt-3">
            <span class="block text-xs/5 text-gray-500">{{ $t('flights.search.cabin') }}</span>
            <select
                v-model="cabin"
                class="mt-1 w-full cursor-pointer rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm/6 font-medium text-gray-700 transition hover:border-gray-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <option v-if="!isSchedule" value="">{{ $t('flights.cabin.any') }}</option>
              <option v-for="option in TRAVEL_CLASSES" :key="option" :value="option">{{ cabinLabel(option) }}</option>
            </select>
          </label>
          <div class="mt-3 flex justify-end">
            <button
                type="button"
                @click="close()"
                class="cursor-pointer rounded-xl bg-brand-700 px-4 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >{{ $t('common.done') }}</button>
          </div>
        </PopoverPanel>
      </Popover>
      <!-- Search -->
      <div class="flex items-center p-2 lg:pl-4">
        <button
            type="button"
            @click="search"
            :disabled="isLoading || !canSearch"
            class="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand-700 px-6 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60 lg:w-auto"
        >
          <MagnifyingGlassIcon class="size-4" aria-hidden="true" />{{ $t('flights.search.search') }}</button>
      </div>
    </div>
    <p v-if="sameAirport" class="px-4 pt-2 pb-1 text-xs/5 font-medium text-danger-600">{{ $t('flights.search.sameAirport') }}</p>
  </div>
</template>

<style scoped>
/* The panel already provides the chrome, so drop the picker's own frame. */
.flight-calendar :deep(.dp__menu) {
    border: 0;
}
</style>
