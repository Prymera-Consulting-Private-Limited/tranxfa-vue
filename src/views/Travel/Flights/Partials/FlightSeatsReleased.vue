<script setup>
import {XCircleIcon} from '@heroicons/vue/24/outline';

/**
 * The seats were given back because the payment did not arrive by pay_by
 * (SD-2408). Nothing was paid, so nothing is refunded, and the only way on is
 * a new search.
 */
</script>

<template>
  <section class="rounded-2xl border border-danger-200 bg-white p-5">
    <h2 class="flex items-start gap-2 text-sm/6 font-semibold text-gray-900">
      <XCircleIcon class="mt-0.5 size-5 shrink-0 text-danger-600" aria-hidden="true" />{{ $t('flights.booking.releasedTitle') }}</h2>
    <p class="mt-1 text-sm/6 text-gray-600">{{ $t('flights.booking.releasedBody') }}</p>
    <RouterLink :to="{name: 'flights'}" class="mt-4 inline-flex cursor-pointer rounded-xl bg-brand-700 px-4 py-2.5 text-sm/6 font-semibold text-white transition hover:bg-brand-800">{{ $t('flights.bookings.findAFlight') }}</RouterLink>
  </section>
</template>
