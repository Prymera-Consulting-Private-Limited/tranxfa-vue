<script setup>
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import {SORT} from '@/composables/travel/flights/flight_filters.js';

const {t} = useI18n();

/**
 * SD-2450: the order of the results. Cheapest is the api's own order; a
 * schedule, which has no prices, is offered no cheapest at all.
 *
 * A native select rather than the hotel results' menu (HotelSort), because the
 * options change with the mode: a schedule offers three and fares four.
 */
defineProps({
  modelValue: {
    type: String,
    required: true,
  },

  /**
   * SORT values, in the order offered (getSortOptions).
   */
  options: {
    type: Array,
    required: true,
  },
});

defineEmits(['update:modelValue']);

const labels = computed(() => ({
  [SORT.CHEAPEST]: t('flights.sort.cheapest'),
  [SORT.FASTEST]: t('flights.sort.fastest'),
  [SORT.EARLIEST]: t('flights.sort.earliest'),
  [SORT.LATEST]: t('flights.sort.latest'),
}));
</script>

<template>
  <label class="flex shrink-0 items-center gap-2">
    <span class="text-sm/6 text-gray-500">{{ $t('flights.sort.label') }}</span>
    <select
        :value="modelValue"
        @change="$emit('update:modelValue', $event.target.value)"
        class="cursor-pointer rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm/6 font-medium text-gray-700 shadow-xs transition hover:border-gray-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    >
      <option v-for="option in options" :key="option" :value="option">{{ labels[option] }}</option>
    </select>
  </label>
</template>
