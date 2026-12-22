<script setup>
import {computed, ref, watch} from 'vue';
import {debounce} from 'lodash';
import {Combobox, ComboboxInput, ComboboxLabel, ComboboxOption, ComboboxOptions} from '@headlessui/vue';
import {ExclamationTriangleIcon} from '@heroicons/vue/24/outline';
import FlightLocation from '@/models/travel/flights/flight_location.js';
import {LOCATION_QUERY_MIN, useFlightUtils} from '@/composables/travel/flights/flight_utils.js';
import {reportUnexpectedError} from '@/composables/api_utils.js';
import {useI18n} from 'vue-i18n';

const {t} = useI18n();

/**
 * An airport, picked by typing a city, an airport name or a code. What it
 * hands back is the three-letter code every search takes.
 */
const props = defineProps({
  /**
   * The chosen code, or null.
   */
  modelValue: {
    type: String,
    default: null,
  },

  /**
   * The airport the code belongs to, once a search has named it, so a page
   * opened from a link shows a name rather than a bare code.
   */
  location: {
    type: FlightLocation,
    default: null,
  },

  label: {
    type: String,
    required: true,
  },

  placeholder: {
    type: String,
    default: null,
  },
});

const emit = defineEmits(['update:modelValue']);

const {locations} = useFlightUtils();

const selected = ref(null);
const options = ref([]);
const isSearching = ref(false);
const hasFailed = ref(false);
const query = ref('');

// Answers can arrive out of order; only the latest one typed is kept.
let latest = 0;

// A link opened on a code shows that code until the customer picks.
watch(() => [props.modelValue, props.location], ([code, location]) => {
  if (selected.value?.iataCode === code) {
    return;
  }

  selected.value = location?.iataCode === code ? location : (code ? Object.assign(new FlightLocation(), {iataCode: code}) : null);
}, {immediate: true});

const lookup = debounce(async (text) => {
  const ticket = ++latest;

  isSearching.value = true;
  hasFailed.value = false;

  await locations(text).then((response) => {
    if (ticket === latest) {
      options.value = FlightLocation.getCollection(response.data?.locations);
    }
  }).catch((error) => {
    reportUnexpectedError(error, t('flights.search.airportLookup'));

    if (ticket === latest) {
      options.value = [];
      hasFailed.value = true;
    }
  }).finally(() => {
    if (ticket === latest) {
      isSearching.value = false;
    }
  });
}, 300);

function onQuery(value) {
  query.value = value.trim();

  if (query.value.length < LOCATION_QUERY_MIN) {
    lookup.cancel();
    latest += 1;
    options.value = [];
    isSearching.value = false;
    hasFailed.value = false;

    return;
  }

  lookup(query.value);
}

function retry() {
  lookup.cancel();
  lookup(query.value);
  lookup.flush();
}

function choose(location) {
  selected.value = location;
  emit('update:modelValue', location?.iataCode ?? null);
}

const isTooShort = computed(() => query.value.length < LOCATION_QUERY_MIN);

/**
 * @param {FlightLocation|null} location
 * @returns {string}
 */
function display(location) {
  if (!location?.iataCode) {
    return '';
  }

  return location.cityName || location.name
      ? t('flights.search.airportDisplay', {place: location.cityName || location.name, code: location.iataCode})
      : location.iataCode;
}
</script>

<template>
  <Combobox as="div" :model-value="selected" @update:model-value="choose" nullable class="relative flex flex-1">
    <div class="flex w-full items-center gap-3 px-4 py-3">
      <slot name="icon" />
      <div class="min-w-0 flex-1">
        <ComboboxLabel class="block text-xs/5 text-gray-500">{{ label }}</ComboboxLabel>
        <ComboboxInput
            class="w-full truncate border-0 p-0 text-sm/6 font-medium text-gray-900 placeholder:font-normal placeholder:text-gray-500 focus:outline-0"
            :placeholder="placeholder ?? $t('flights.search.cityOrAirport')"
            :display-value="display"
            autocomplete="off"
            @change="onQuery($event.target.value)"
        />
      </div>
    </div>
    <ComboboxOptions class="absolute top-full left-0 z-20 mt-2 max-h-80 w-full min-w-72 overflow-y-auto rounded-xl border border-gray-200 bg-white py-2 shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
      <li v-if="isTooShort" class="px-4 py-3 text-sm/6 text-gray-500">{{ $t('flights.search.typeAtLeast', {count: LOCATION_QUERY_MIN}) }}</li>
      <li v-else-if="isSearching" class="px-4 py-3 text-sm/6 text-gray-500">{{ $t('flights.search.searchingAirports') }}</li>
      <!-- A lookup that could not be made is not "no such airport". -->
      <li v-else-if="hasFailed" class="px-4 py-3">
        <p class="flex items-center gap-1.5 text-sm/6 font-medium text-gray-900">
          <ExclamationTriangleIcon class="size-4 shrink-0 text-warning-500" aria-hidden="true" />{{ $t('flights.search.airportsFailed') }}</p>
        <button
            type="button"
            @mousedown.prevent
            @click="retry"
            class="mt-2 cursor-pointer text-xs/5 font-medium text-brand-700 transition hover:text-brand-800"
        >{{ $t('common.tryAgain') }}</button>
      </li>
      <li v-else-if="options.length === 0" class="px-4 py-3 text-sm/6 text-gray-500">{{ $t('flights.search.noAirports') }}</li>
      <ComboboxOption v-for="option in options" :key="option.iataCode" :value="option" as="template" v-slot="{active, selected: isSelected}">
        <li :class="[active ? 'bg-gray-50' : '', 'flex cursor-pointer items-center justify-between gap-3 px-4 py-2']">
          <div class="min-w-0">
            <p :class="[isSelected ? 'font-semibold' : 'font-medium', 'truncate text-sm/6 text-gray-900']">{{ option.cityName || option.name }}</p>
            <p class="truncate text-xs/5 text-gray-500">{{ option.name }}<template v-if="option.countryCode"> · {{ option.countryCode }}</template></p>
          </div>
          <span class="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-xs/5 font-semibold text-gray-700 tabular-nums">{{ option.iataCode }}</span>
        </li>
      </ComboboxOption>
    </ComboboxOptions>
  </Combobox>
</template>
