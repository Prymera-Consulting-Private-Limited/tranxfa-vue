<script setup>
import {useI18n} from "vue-i18n";
import {computed, nextTick, onMounted, ref} from "vue";
import {RadioGroup, RadioGroupOption} from "@headlessui/vue";
import {ArrowRightIcon, CheckCircleIcon, ExclamationTriangleIcon} from "@heroicons/vue/20/solid";
import CustomerLayout from "@/components/CustomerLayout.vue";
import LoadFailurePanel from "@/components/LoadFailurePanel.vue";
import InlineFailure from "@/components/InlineFailure.vue";
import MoneyInput from "@/components/MoneyInput.vue";
import QuoteDisplay from "@/components/QuoteDisplay.vue";
import Spinner from "@/components/Spinner.vue";
import PayoutPartnerOptions from "@/components/Transaction/PayoutPartnerOptions.vue";
import {useTransactionUtils} from "@/composables/transaction_utils.js";
import {PricingRefusal, pricingRefusal, useQuoteUtils} from "@/composables/quote_utils.js";
import {useRecipientUtils} from "@/composables/recipient_utils.js";
import {failureMessage, getCustomerMessage, logRequestFailure} from "@/composables/api_utils.js";
import {useCustomerStore} from "@/stores/customer.js";
import Transaction from "@/models/transaction.js";
import TransactionQuote from "@/models/transaction_quote.js";
import AmountType from "@/enums/amount_type.js";
import router from "@/router/index.js";

/**
 * Send again (SD-2460): a past transfer's corridor and recipient, priced
 * today, then on into the usual transfer wizard.
 *
 * Repeat Transaction makes the new quote. It is priced as a POST, so it
 * refuses a corridor it cannot honour (SD-1752), though not every amount: see
 * pricedAnotherAmount(). It names no payout partner. Whether the corridor asks
 * the customer to choose one is said only by Get Quote, so that is asked once
 * Repeat has answered; where it does, the old transfer's partner is chosen
 * again while it is still offered.
 */
const {t} = useI18n();

const props = defineProps({
  id: {
    type: String,
    required: true,
  },
});

const transactionUtils = useTransactionUtils();
const quoteUtils = useQuoteUtils();
const recipientUtils = useRecipientUtils();
const customerStore = useCustomerStore();

const QUOTE_CORRIDOR = ['paymentCountry', 'paymentCurrency', 'payoutCountry', 'payoutCurrency', 'payoutMethod'];

/**
 * @type {Ref<Transaction|null>}
 */
const transaction = ref(null);
const isLoading = ref(true);
const loadFailure = ref(null);

/**
 * Which amount the customer is setting: what they send, or what the recipient
 * receives. A transfer does not say which it was made with, so it starts at
 * what they send.
 */
const amountType = ref(AmountType.SEND);

/**
 * What goes back to Repeat as `amount`, for each amount_type. Until the
 * customer types another figure these are the transfer's own amounts exactly
 * as the API gave them ("100.00"): local_amount, sent before fees, and
 * payout_amount. Each is in its own currency, so a figure typed for one never
 * becomes the other.
 */
const amounts = ref({[AmountType.SEND]: null, [AmountType.RECEIVE]: null});
const amount = computed(() => amounts.value[amountType.value]);
const amountErrors = ref([]);
const amountField = ref(null);

const setsReceive = computed(() => amountType.value === AmountType.RECEIVE);
const amountTypes = computed(() => [
  {type: AmountType.SEND, label: t('transfer.sendAgain.whatYouSend')},
  {type: AmountType.RECEIVE, label: t('transfer.sendAgain.whatTheyReceive')},
]);

/**
 * What the customer asked for, {amountType, amount}: priced by Repeat, then
 * again with each partner they try.
 */
const askedAmount = ref(null);

const isRepeating = ref(false);
const failure = ref(null);

/**
 * A refusal that ends the page: {message, to, label}, where `to` is the one
 * way on. Nothing here offers to ask again.
 */
const halt = ref(null);
const haltMessage = ref(null);

/**
 * @type {Ref<TransactionQuote|null>}
 */
const quote = ref(null);

/**
 * @type {Ref<Company[]>}
 */
const partners = ref([]);

/**
 * The partner the customer wants: the one they chose here, asked for again
 * after Change amount. Until they choose, the old transfer's.
 *
 * @type {Ref<Company|null>}
 */
const requestedPartner = ref(null);

/**
 * The partner the quote on screen was asked for, once the console has
 * answered for it: priced it, put another in its place (SD-1753), or refused
 * it the amount. The picker says so when the quote's own partner is another.
 * Null for Repeat's quote, which names none, and never set by a request that
 * failed: the console decided nothing then.
 *
 * @type {Ref<Company|null>}
 */
const askedPartner = ref(null);

// Send Money to Recipient refused the recipient for this corridor, so the
// quote was saved without them: still saved, but now paid another way.
const recipientPaidElsewhere = ref(false);

const isRepricing = ref(false);
const partnerFailure = ref(null);
const isContinuing = ref(false);
const quoteHeading = ref(null);

/**
 * Why the console will not take a transfer on this corridor and amount, as
 * the calculator shows it in place of Send money. Only Get Quote carries it:
 * Repeat answers as a saved quote, which never does, so it is read from the
 * Get Quote partnersFor() makes, and is unknown when that fails.
 *
 * @type {Ref<string|null>}
 */
const transferDisableReason = ref(null);

// Read as the calculator reads it; the route guard loads the customer first.
const isBlockedForSending = computed(() => !!customerStore.customer.data?.isBlockedForSending);

// The calculator's two checks before it offers Send money. Send again offers
// the same wizard, so it is held to them before it offers Continue.
const mayContinue = computed(() => !isBlockedForSending.value && !transferDisableReason.value);

// MoneyInput renders a number with the currency's places. Only the field
// sees it; the request still carries the raw string in `amount`.
const fieldAmount = computed(() => (amount.value === null || amount.value === undefined ? null : Number(amount.value)));

/**
 * Below the least or above the most a payment channel takes, the console
 * prices that limit instead and calls it an amount to send, even on a POST
 * (TransactionQuote.php 688-721). Only a Get Quote says so, in its alerts, so
 * the customer would otherwise find another figure with no reason given.
 *
 * @param {TransactionQuote} priced
 * @returns {boolean}
 */
function pricedAnotherAmount(priced) {
  return priced.amountType !== askedAmount.value.amountType || Number(priced.amount) !== Number(askedAmount.value.amount);
}

const quotedAnotherAmount = computed(() => !!quote.value && pricedAnotherAmount(quote.value));

const previousPartnerGone = computed(() => {
  const previous = transaction.value?.payoutCompany;

  return partners.value.length > 0 && !!previous && !partners.value.some(partner => partner.id === previous.id);
});

async function loadTransfer() {
  isLoading.value = true;
  loadFailure.value = null;
  try {
    const response = await transactionUtils.getTransaction(props.id);
    transaction.value = Transaction.getInstance(response.data);
    amounts.value = {
      [AmountType.SEND]: transaction.value.localAmount,
      [AmountType.RECEIVE]: transaction.value.foreignAmount,
    };
  } catch (error) {
    logRequestFailure(error, 'send-again');
    loadFailure.value = getCustomerMessage(error) ?? true;
  } finally {
    isLoading.value = false;
  }
}

onMounted(loadTransfer);

function amountChanged(value) {
  amounts.value[amountType.value] = value;
  amountErrors.value = [];
}

function amountTypeChanged(value) {
  amountType.value = value;
  // They were about the other amount.
  amountErrors.value = [];
}

async function halted(message, to, label) {
  halt.value = {message, to, label};
  // The form, or the quote with the partner just pressed, has gone, and focus
  // would go with it to the page itself. The message is where the customer
  // reads on from, and its link is the next stop.
  await nextTick();
  haltMessage.value?.focus();
}

/**
 * @param {*} error from Repeat
 */
function repeatRefused(error) {
  const refusal = pricingRefusal(error);

  switch (refusal.kind) {
    case PricingRefusal.MFA_REQUIRED:
      return;
    case PricingRefusal.COMPLIANCE_REVIEW:
      // The console's own words. Ours only when it sent none (PM-009).
      halted(refusal.message ?? t('transfer.sendAgain.accountUnderReview'), {name: 'viewTransaction', params: {transactionId: transaction.value.id}}, t('transfer.sendAgain.backToYourTransfer'));
      return;
    case PricingRefusal.CORRIDOR:
      halted(t('transfer.sendAgain.noLongerOffered'), {name: 'dashboard'}, t('transfer.sendAgain.startANewTransfer'));
      return;
    case PricingRefusal.AMOUNT:
      amountErrors.value = refusal.messages;
      return;
    case PricingRefusal.NOT_FOUND:
      // Never the framework's 404 text, which names a model and an id.
      halted(t('transfer.sendAgain.transferNotFound'), {name: 'transactions'}, t('transfer.sendAgain.allTransfers'));
      return;
    case PricingRefusal.UNAVAILABLE:
      failure.value = t('transfer.sendAgain.pricingUnavailable');
      return;
    default:
      logRequestFailure(error, 'send-again');
      failure.value = failureMessage(error, t('transfer.sendAgain.weCouldNotGetAQuote'));
  }
}

/**
 * A re-price with another partner that did not come back with a quote. The
 * quote on screen stays as it was.
 *
 * @param {*} error from reprice()
 * @param {Company} partner the partner asked for
 * @param {boolean} pressed the customer chose it here. The old transfer's
 *   partner chosen again for them is a step they never took, so its failure
 *   says nothing; only what ends the page still ends it.
 */
function repriceRefused(error, partner, pressed) {
  const refusal = pricingRefusal(error);

  switch (refusal.kind) {
    case PricingRefusal.MFA_REQUIRED:
      return;
    // reprice() has already taken a recipient refused for the corridor to
    // Save Quote, so a corridor refusal here means the corridor has gone.
    case PricingRefusal.COMPLIANCE_REVIEW:
    case PricingRefusal.CORRIDOR:
      repeatRefused(error);
      return;
    case PricingRefusal.AMOUNT:
      // A named partner whose rates stop short of the amount is refused
      // before the console would put another in its place (TransactionQuote.php
      // 513-516). So is one whose rate takes an amount to receive over the
      // customer's own sending limit. Nothing but the words tells the two
      // apart, so the picker says what is true of both, never "Amount is too
      // big.", which reads as the amount refused: the quote on screen, with a
      // partner that can pay, stands.
      requestedPartner.value = partner;
      askedPartner.value = partner;
      return;
  }
  logRequestFailure(error, 'send-again-partner');
  if (pressed) {
    partnerFailure.value = failureMessage(error, t('transfer.payoutPartner.weCouldNotChangePartner'));
  }
}

/**
 * The partners to choose from, or none when the corridor does not ask or has
 * only one: that is no choice, and the quote already has them.
 *
 * Read from an unsaved Get Quote for the same corridor and amount, and only
 * the fields named here: its prices are not the saved quote's, and its id can
 * be another saved quote's. A GET that cannot price the corridor quietly
 * prices another one (SD-1752), so an answer for a different corridor offers
 * nothing. Nor does a GET that fails: the API does not require a choice, and
 * the quote already has the best-rate partner that can pay.
 *
 * Besides require_payout_company_selection and payout_companies, that is the
 * answer's transfer_disable_reason, kept whichever corridor it answered for:
 * nothing says a reason belongs to the corridor rather than the customer, and
 * a check the calculator makes is not set aside on a guess.
 *
 * @param {TransactionQuote} repeated
 * @returns {Promise<Company[]>}
 */
async function partnersFor(repeated) {
  try {
    await quoteUtils.getQuote({
      amountType: repeated.amountType,
      amount: repeated.amount,
      paymentCountry: repeated.paymentCountry,
      paymentCurrency: repeated.paymentCurrency,
      payoutCountry: repeated.payoutCountry,
      payoutCurrency: repeated.payoutCurrency,
      payoutMethod: repeated.payoutMethod,
    });
  } catch (error) {
    logRequestFailure(error, 'send-again-partners');
    return [];
  }
  const priced = quoteUtils.quote.data;
  transferDisableReason.value = priced.transferDisableReason || null;
  const sameCorridor = QUOTE_CORRIDOR.every(field => priced[field]?.id && priced[field].id === repeated[field]?.id);
  const asksForPartner = sameCorridor && priced.requirePayoutCompanySelection === true;

  return asksForPartner && priced.payoutCompanies.length > 1 ? priced.payoutCompanies : [];
}

/**
 * The same transfer priced with another payout partner, for the amount the
 * customer asked for. Not the amount on the quote in hand: that can be a
 * channel's limit another partner's rate ran into, which this one may not.
 *
 * Send Money to Recipient keeps the recipient and takes payout_company_id;
 * a quote whose recipient has since been deleted has none to keep, so it is
 * saved as Save Quote does, which takes the partner too. Either way it is a
 * new saved quote, as every press of the calculator's button is.
 *
 * The quote in hand can name a recipient Send Money to Recipient will never
 * take, and asking again would only be refused again. One deleted after
 * Repeat answered is a 404: the route binds the recipient, and a deleted one
 * is not found. One now paid on another channel than this corridor (Repeat
 * keeps them on the quote anyway, SD-1752) is a 422 naming the corridor's
 * fields, though Repeat has just priced that corridor. Both are saved as Save
 * Quote does, without them, and the wizard asks who receives it.
 *
 * @param {TransactionQuote} base
 * @param {Company} partner
 * @returns {Promise<TransactionQuote>}
 */
async function reprice(base, partner) {
  const asked = {
    amountType: askedAmount.value.amountType,
    amount: askedAmount.value.amount,
    paymentCountry: base.paymentCountry,
    paymentCurrency: base.paymentCurrency,
    payoutCountry: base.payoutCountry,
    payoutCurrency: base.payoutCurrency,
    payoutMethod: base.payoutMethod,
    payoutCompany: partner,
  };
  let recipientRefused = null;
  if (base.recipient) {
    try {
      const response = await recipientUtils.getQuote(base.recipient, asked);

      return TransactionQuote.getInstance(response.data);
    } catch (error) {
      recipientRefused = pricingRefusal(error).kind;
      if (recipientRefused !== PricingRefusal.NOT_FOUND && recipientRefused !== PricingRefusal.CORRIDOR) {
        throw error;
      }
    }
  }
  const response = await quoteUtils.saveQuote(asked);
  if (recipientRefused === PricingRefusal.CORRIDOR) {
    recipientPaidElsewhere.value = true;
  }

  return TransactionQuote.getInstance(response.data);
}

/**
 * Repeat picks the best-rate partner, not the one the transfer used. Where
 * the customer chooses, the one they chose last (here, or on the earlier
 * transfer) is chosen again while it is still offered. They did not press it
 * for this quote, so it does not cost them the amount they asked for: where
 * only Repeat's partner prices that amount, Repeat's quote stays.
 *
 * @param {TransactionQuote} repeated
 * @returns {Promise<TransactionQuote>}
 */
async function withChosenPartner(repeated) {
  const wanted = requestedPartner.value ?? transaction.value.payoutCompany;
  if (!wanted || !partners.value.some(partner => partner.id === wanted.id) || repeated.payoutCompany?.id === wanted.id) {
    return repeated;
  }
  try {
    const repriced = await reprice(repeated, wanted);
    askedPartner.value = wanted;

    return pricedAnotherAmount(repriced) && !pricedAnotherAmount(repeated) ? repeated : repriced;
  } catch (error) {
    repriceRefused(error, wanted, false);
    return repeated;
  }
}

async function getTodaysQuote() {
  if (isRepeating.value) {
    return;
  }
  amountErrors.value = [];
  failure.value = null;
  partnerFailure.value = null;

  // Typed and submitted with Enter, so the field has not been left yet.
  const typed = amountField.value?.pendingAmount() ?? null;
  if (typed !== null) {
    amounts.value[amountType.value] = typed;
  }
  // Repeat's own rule (gt:0, with no numeric rule) lets "0" through and then
  // prices some other amount, so an empty or zero amount stops at the field.
  // An emptied field sends nothing up and leaves `amount` at the figure it
  // held before, so only the field can say it is empty.
  if ((amountField.value?.currentAmount() ?? null) === null || !(Number(amount.value) > 0)) {
    amountErrors.value = [t('transfer.sendAgain.enterAnAmount')];
    return;
  }

  isRepeating.value = true;
  askedPartner.value = null;
  recipientPaidElsewhere.value = false;
  transferDisableReason.value = null;
  askedAmount.value = {amountType: amountType.value, amount: amount.value};
  try {
    const response = await transactionUtils.repeat(transaction.value.id, {
      amount_type: askedAmount.value.amountType,
      amount: askedAmount.value.amount,
    });
    const repeated = TransactionQuote.getInstance(response.data);
    partners.value = await partnersFor(repeated);
    quote.value = await withChosenPartner(repeated);
    // The form and the button just pressed have gone; focus would go with
    // them to the page itself, and nothing would read the quote out.
    await nextTick();
    quoteHeading.value?.focus();
  } catch (error) {
    repeatRefused(error);
  } finally {
    isRepeating.value = false;
  }
}

async function choosePartner(partner) {
  if (isRepricing.value || !quote.value) {
    return;
  }
  partnerFailure.value = null;
  isRepricing.value = true;
  try {
    quote.value = await reprice(quote.value, partner);
    requestedPartner.value = partner;
    askedPartner.value = partner;
  } catch (error) {
    repriceRefused(error, partner, true);
  } finally {
    isRepricing.value = false;
  }
}

async function changeAmount() {
  quote.value = null;
  partners.value = [];
  partnerFailure.value = null;
  // The button just pressed has gone with the quote.
  await nextTick();
  amountField.value?.focus();
}

function continueToTransfer() {
  if (!mayContinue.value || isContinuing.value || isRepricing.value || !quote.value) {
    return;
  }
  isContinuing.value = true;
  router.push({name: 'transferWizard', params: {quoteId: quote.value.id}});
}
</script>

<template>
  <CustomerLayout>
    <main class="-mt-24 py-8">
      <div class="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8">
        <div v-if="isLoading" role="status" class="flex min-h-64 items-center justify-center rounded-lg bg-white p-10 shadow-lg">
          <Spinner class="size-10" />
          <span class="sr-only">{{ $t('transfer.sendAgain.loading') }}</span>
        </div>
        <LoadFailurePanel
          v-else-if="loadFailure"
          :title="$t('transfer.sendAgain.weCouldntLoadThisTransfer')"
          :message="typeof loadFailure === 'string' ? loadFailure : null"
          :retryLabel="$t('common.tryAgain')"
          @retry="loadTransfer"
          :backTo="{name: 'transactions'}"
          :backLabel="$t('transfer.sendAgain.allTransfers')"
        />
        <div v-else-if="transaction" class="rounded-lg bg-white p-5 shadow-lg sm:p-8">
          <h1 class="text-base font-semibold text-gray-900">{{ $t('transfer.sendAgain.sendAgainToRecipient', {recipient: transaction.recipient?.wholeName}) }}</h1>
          <p class="mt-1 text-sm/6 text-gray-500">{{ $t('transfer.sendAgain.methodInCountry', {method: transaction.payoutMethod?.title, country: transaction.payoutCountry?.commonName}) }}</p>

          <div v-if="halt" role="alert" class="mt-6 border-l-4 border-warning-400 bg-warning-50 p-4">
            <div class="flex">
              <div class="shrink-0">
                <ExclamationTriangleIcon class="size-5 text-warning-400" aria-hidden="true" />
              </div>
              <div class="ml-3">
                <!-- Where focus goes once the halt replaces the page: not a
                     control, so out of the tab order, as the quote's heading
                     is. -->
                <p ref="haltMessage" tabindex="-1" class="text-sm/6 text-warning-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">{{ halt.message }}</p>
                <router-link :to="halt.to" class="mt-3 inline-flex min-h-11 items-center rounded-xl border border-gray-300 bg-white px-4 text-sm/6 font-semibold text-gray-700 transition hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">{{ halt.label }}</router-link>
              </div>
            </div>
          </div>

          <form v-else-if="!quote" @submit.prevent="getTodaysQuote" class="mt-6">
            <p class="text-sm/6 font-medium text-gray-800">{{ $t('transfer.sendAgain.whichAmount') }}</p>
            <RadioGroup :model-value="amountType" @update:model-value="amountTypeChanged" :disabled="isRepeating" :aria-label="$t('transfer.sendAgain.whichAmount')" class="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <RadioGroupOption as="template" v-for="option in amountTypes" :key="option.type" :value="option.type" :aria-label="option.label" v-slot="{ checked }">
                <div :class="[checked ? 'border-brand-600 ring-1 ring-brand-600 bg-brand-50' : 'border-gray-300 bg-white', 'relative flex cursor-pointer rounded-lg border px-4 py-2.5 shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 aria-disabled:cursor-not-allowed aria-disabled:opacity-75']">
                  <span class="flex flex-1">
                    <span class="block text-sm/6 font-medium text-gray-900">{{ option.label }}</span>
                  </span>
                  <CheckCircleIcon v-if="checked" class="text-brand-600 size-5" aria-hidden="true" />
                  <div v-else class="size-4 mt-0.5 mr-0.5 border-2 border-gray-300 rounded-full" aria-hidden="true" />
                </div>
              </RadioGroupOption>
            </RadioGroup>
            <label for="send-again-amount" class="mt-6 block text-sm/6 font-medium text-gray-800">{{ setsReceive ? $t('transfer.sendAgain.recipientReceives', {recipient: transaction.recipient?.wholeName}) : $t('transfer.sendAgain.youSend') }}</label>
            <div class="mt-2">
              <!-- Keyed, so each amount has a field of its own. The field keeps
                   its own text until its amount changes, so one emptied would
                   stay empty where both amounts are the same number. -->
              <MoneyInput
                ref="amountField"
                :key="amountType"
                v-bind:country="setsReceive ? transaction.payoutCountry : transaction.paymentCountry"
                v-bind:currency="setsReceive ? transaction.payoutCurrency : transaction.paymentCurrency"
                v-bind:options="[]"
                v-bind:disableSelection="true"
                v-bind:amount="fieldAmount"
                v-bind:readonly="isRepeating"
                inputId="send-again-amount"
                v-bind:errors="amountErrors"
                v-on:update:amount="amountChanged"
              />
            </div>
            <!-- Never that it was sent or received: this page opens on an
                 unpaid or cancelled transfer too. -->
            <p class="mt-3 text-xs/5 text-gray-500">{{ $t('transfer.sendAgain.earlierTransferWasFor', {amount: setsReceive ? transaction.foreignAmountCurrencyPrefixed : transaction.localAmountCurrencyPrefixed}) }}</p>
            <button type="submit" :disabled="isRepeating" class="mt-6 flex w-full cursor-pointer items-center justify-center gap-x-2 rounded-xl bg-brand-700 px-3.5 py-2.5 text-sm/6 font-semibold text-white shadow-xs transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-75">
              <template v-if="isRepeating"><Spinner class="-ml-0.5 size-5" aria-hidden="true" />{{ $t('transfer.sendAgain.gettingTodaysQuote') }}</template>
              <template v-else>{{ $t('transfer.sendAgain.seeTodaysQuote') }}<ArrowRightIcon class="-mr-0.5 size-5" aria-hidden="true" /></template>
            </button>
            <InlineFailure :message="failure" />
          </form>

          <div v-else class="mt-6">
            <!-- Where focus goes once the quote replaces the form: not a
                 control, so out of the tab order, and ringed only when a
                 keyboard brought it here. -->
            <h2 ref="quoteHeading" tabindex="-1" class="text-sm/6 font-medium text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">{{ $t('transfer.sendAgain.todaysQuote') }}</h2>
            <p class="mt-3 rounded-md bg-brand-50 px-4 py-3 text-sm/6 text-brand-800">{{ $t('transfer.sendAgain.todaysRate') }}</p>
            <p v-if="quotedAnotherAmount" class="mt-3 border-l-4 border-warning-400 bg-warning-50 p-4 text-sm/6 text-warning-700">{{ $t('transfer.sendAgain.quotedAnotherAmount', {amount: quote.localAmountCurrencyPrefixed}) }}</p>
            <!-- Repeat answers even when the recipient has been deleted since,
                 with no recipient on the quote, and a re-price saves the quote
                 without one Send Money to Recipient would not take (reprice()).
                 The wizard then asks for one. -->
            <p v-if="!quote.recipient && recipientPaidElsewhere" class="mt-3 border-l-4 border-warning-400 bg-warning-50 p-4 text-sm/6 text-warning-700">{{ $t('transfer.sendAgain.recipientPaidAnotherWay', {recipient: transaction.recipient?.wholeName}) }}</p>
            <p v-else-if="!quote.recipient" class="mt-3 border-l-4 border-warning-400 bg-warning-50 p-4 text-sm/6 text-warning-700">{{ $t('transfer.sendAgain.recipientNoLongerSaved', {recipient: transaction.recipient?.wholeName}) }}</p>
            <QuoteDisplay :quote="quote" class="mt-4" />
            <div v-if="partners.length > 0" class="mt-6">
              <h2 class="text-sm/6 font-medium text-gray-900">{{ $t('transfer.sendAgain.payoutPartner') }}</h2>
              <p v-if="previousPartnerGone" class="mt-1 text-xs/5 text-gray-500">{{ $t('transfer.sendAgain.previousPartnerGone', {partner: transaction.payoutCompany.title}) }}</p>
              <PayoutPartnerOptions
                v-bind:modelValue="quote.payoutCompany"
                v-bind:partners="partners"
                v-bind:requested="askedPartner"
                v-bind:disabled="isRepricing"
                v-bind:label="$t('transfer.sendAgain.payoutPartner')"
                v-on:update:modelValue="choosePartner"
                class="mt-3"
              />
              <InlineFailure :message="partnerFailure" />
            </div>
            <!-- The calculator's two checks, in its words and its look, where
                 Continue would be: a customer blocked from sending first, then
                 the console's reason. Not bled to the card's edges as the
                 calculator's are, since Change amount still follows. -->
            <div v-if="isBlockedForSending" class="mt-8 rounded-md bg-warning-50 p-4">
              <div class="flex">
                <div class="shrink-0">
                  <ExclamationTriangleIcon class="size-5 mt-0.5 text-warning-400" aria-hidden="true" />
                </div>
                <div class="ml-3">
                  <h3 class="text-sm/6 font-medium text-warning-800">{{ $t('calculator.yourAbilityToSendMoney') }}</h3>
                  <div class="mt-2 text-sm/6 text-warning-700">
                    <p>{{ $t('calculator.pleaseReachOutToOur') }}</p>
                  </div>
                </div>
              </div>
            </div>
            <div v-else-if="transferDisableReason" class="mt-8 rounded-md bg-warning-50 p-4">
              <div class="flex">
                <div class="shrink-0">
                  <ExclamationTriangleIcon class="size-5 mt-0.5 text-warning-400" aria-hidden="true" />
                </div>
                <div class="ml-3">
                  <div class="text-sm/6 text-warning-700">
                    <p>{{ transferDisableReason }}</p>
                  </div>
                </div>
              </div>
            </div>
            <div class="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
              <button type="button" @click="changeAmount" :disabled="isRepricing || isContinuing" class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-gray-300 bg-white px-4 text-sm/6 font-semibold text-gray-700 transition hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-75">{{ $t('transfer.sendAgain.changeAmount') }}</button>
              <button v-if="mayContinue" type="button" @click="continueToTransfer" :disabled="isRepricing || isContinuing" class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-x-2 rounded-xl bg-brand-700 px-4 text-sm/6 font-semibold text-white shadow-xs transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-75">{{ $t('transfer.sendAgain.continue') }}<ArrowRightIcon class="-mr-0.5 size-5" aria-hidden="true" /></button>
            </div>
          </div>
        </div>
      </div>
    </main>
  </CustomerLayout>
</template>
