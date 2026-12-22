<script setup>
import Money from '@/models/travel/money.js';

/**
 * A flight's price, line by line, then its total. Each line's label is shown as
 * the api sent it, because the fee line carries whatever name the operator
 * gave it. Nothing is added, and nothing is summed here: the lines already add
 * up to the total.
 */
defineProps({
  /**
   * @type {import('@/models/travel/flights/flight_price_line.js').default[]}
   */
  lines: {
    type: Array,
    default: () => [],
  },

  total: {
    type: Money,
    default: null,
  },
});
</script>

<template>
  <dl class="space-y-2 text-sm/6">
    <div v-for="line in lines" :key="line.key" class="flex items-baseline justify-between gap-4">
      <dt class="text-gray-600">{{ line.label }}</dt>
      <dd class="text-gray-900 tabular-nums">{{ line.amount?.currencyPrefixed }}</dd>
    </div>
    <div v-if="total?.isStated" class="flex items-baseline justify-between gap-4 border-t border-gray-100 pt-3">
      <dt class="font-semibold text-gray-900">{{ $t('flights.price.total') }}</dt>
      <dd class="text-base font-semibold text-gray-900 tabular-nums">{{ total.currencyPrefixed }}</dd>
    </div>
  </dl>
</template>
