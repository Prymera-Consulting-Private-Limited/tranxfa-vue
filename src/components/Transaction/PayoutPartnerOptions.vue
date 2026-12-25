<script setup>
import {computed} from 'vue';
import {RadioGroup, RadioGroupOption} from '@headlessui/vue';
import {CheckCircleIcon} from '@heroicons/vue/20/solid';

/**
 * Who pays the money out, where the corridor asks the customer to choose
 * (SD-2460). The one picker: the calculator and Send again both use it, and
 * both show it only for two partners or more. One is no choice, and the quote
 * already has them.
 *
 * Only Get Quote says a corridor asks, through require_payout_company_selection
 * and payout_companies; a saved quote never carries either. The entries are
 * id, code and title only, best rate first, with no rate of their own, so a
 * partner's price is the one the quote shows once it is chosen.
 *
 * The checked partner is always the quote's own payout_company, never the
 * one pressed: the console keeps a chosen partner only while it can pay the
 * amount, and otherwise prices the best-rate one that can (SD-1753). So the
 * choice goes up as an event, the host re-prices, and the answer comes back
 * down as modelValue.
 */
const props = defineProps({
  /**
   * @type {Company[]}
   */
  partners: {
    type: Array,
    required: true,
  },

  /**
   * The partner the quote is priced with.
   *
   * @type {Company|null}
   */
  modelValue: {
    type: Object,
    default: null,
  },

  /**
   * The partner the quote was asked for, so one the console did not price
   * (it put another in its place, or refused it the amount) can say so
   * instead of the picker appearing to ignore the press. Only a partner the
   * console answered for: a request that failed decided nothing, and the line
   * would rule a partner out when nobody had.
   *
   * The line does not say the partner is at fault. For an amount to receive it
   * can be the customer's own sending limit, reached at that partner's rate.
   *
   * @type {Company|null}
   */
  requested: {
    type: Object,
    default: null,
  },

  // While the host re-prices.
  disabled: {
    type: Boolean,
    default: false,
  },

  // The group's accessible name; the host shows its own heading.
  label: {
    type: String,
    required: true,
  },
});

const emit = defineEmits([
  'update:modelValue',
]);

const replaced = computed(() => {
  const requested = props.requested;
  if (props.disabled || !requested || !props.modelValue || requested.id === props.modelValue.id) {
    return null;
  }

  // A partner from another corridor was not replaced; it was never offered.
  return props.partners.some(partner => partner.id === requested.id) ? requested : null;
});

function choose(partner) {
  if (partner?.id !== props.modelValue?.id) {
    emit('update:modelValue', partner);
  }
}
</script>

<template>
  <div>
    <!-- by="id": every re-price hands back a new quote, and with it a new
    Company for the same partner.

    The selected look follows checked alone, and focus has an outline of its
    own: a pressed partner keeps the focus, so where the console put another in
    its place a shared look shows two partners chosen. -->
    <RadioGroup :model-value="modelValue" @update:model-value="choose" by="id" :disabled="disabled" :aria-label="label" class="space-y-3">
      <RadioGroupOption as="template" v-for="partner in partners" :key="partner.id" :value="partner" :aria-label="partner.title" v-slot="{ checked }">
        <div :class="[checked ? 'border-brand-600 ring-1 ring-brand-600 bg-brand-50' : 'border-gray-300 bg-white', 'relative flex cursor-pointer rounded-lg border px-4 py-2.5 shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-75']">
          <span class="flex flex-1">
            <span class="block text-sm/6 font-medium text-gray-900">{{ partner.title }}</span>
          </span>
          <CheckCircleIcon v-if="checked" class="text-brand-600 size-5" aria-hidden="true" />
          <div v-else class="size-4 mt-0.5 mr-0.5 border-2 border-gray-300 rounded-full" aria-hidden="true" />
        </div>
      </RadioGroupOption>
    </RadioGroup>
    <!-- White of its own: the calculator draws its timeline behind this. -->
    <p v-if="replaced" role="status" class="bg-white pt-2 text-xs/5 text-gray-500">{{ $t('transfer.payoutPartner.amountCannotGoThrough',{requested: replaced.title, partner: modelValue.title}) }}</p>
  </div>
</template>
