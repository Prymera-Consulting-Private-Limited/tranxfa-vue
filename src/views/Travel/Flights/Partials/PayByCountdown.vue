<script setup>
import {computed} from 'vue';
import {ClockIcon} from '@heroicons/vue/24/outline';

/**
 * The time left to pay for held seats, and what happens when it runs out
 * (SD-2408). Shown wherever the customer pays, and after they say they have,
 * until the order reads paid: money sent late does not buy the seats and has
 * to be returned by hand, so the limit is said in plain words beside the clock.
 */
const props = defineProps({
  secondsLeft: {
    type: Number,
    required: true,
  },
});

const minutes = computed(() => Math.floor(props.secondsLeft / 60));

const seconds = computed(() => String(props.secondsLeft % 60).padStart(2, '0'));

const isRunningOut = computed(() => props.secondsLeft <= 120);
</script>

<template>
  <div
      role="timer"
      :class="[isRunningOut ? 'border-danger-200 bg-danger-50 text-danger-800' : 'border-warning-200 bg-warning-50 text-warning-900', 'flex items-start gap-3 rounded-2xl border px-5 py-4']"
  >
    <ClockIcon class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
    <div class="text-sm/6">
      <p class="font-medium">{{ $t('flights.pay.timeLeftTitle') }} <span class="tabular-nums">{{ $t('flights.pay.timeLeft', {minutes, seconds}) }}</span></p>
      <p class="mt-0.5">{{ $t('flights.pay.releasedIfLate') }}</p>
    </div>
  </div>
</template>
