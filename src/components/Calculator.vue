<script setup>
import {useI18n} from "vue-i18n";

const {t} = useI18n();

import {failureMessage} from "@/composables/api_utils.js";
import InlineFailure from "@/components/InlineFailure.vue";
import {
  ArrowRightIcon,
  CheckIcon, ChevronDownIcon,
  ClockIcon,
  PaperAirplaneIcon,
  PlusIcon,
  TruckIcon,
  UserIcon, XMarkIcon, DivideIcon, BanknotesIcon, ExclamationTriangleIcon,
    PercentBadgeIcon, InformationCircleIcon, BuildingLibraryIcon
} from "@heroicons/vue/20/solid/index.js";
import PayoutPartnerOptions from "@/components/Transaction/PayoutPartnerOptions.vue";
import {
  Listbox,
  ListboxButton,
  ListboxLabel,
  ListboxOption,
  ListboxOptions,

} from "@headlessui/vue";
import {computed, onMounted, onUnmounted, reactive, ref} from "vue";
import { useQuoteUtils } from "@/composables/quote_utils.js";
import MoneyInput from "@/components/MoneyInput.vue";
import MoneyInputShimmer from "@/components/MoneyInputShimmer.vue";
import AmountType from "@/enums/amount_type.js";
import Recipient from "@/models/recipient.js";
import Spinner from "@/components/Spinner.vue";
import router from "@/router/index.js";
import TransactionQuote from "@/models/transaction_quote.js";
import {useRecipientUtils} from "@/composables/recipient_utils.js";
import {useCustomerStore} from "@/stores/customer.js";
import {debounce} from "lodash";
import axios from "axios";

const customerStore = useCustomerStore();

/**
 * @type {{data: Customer|null}}
 */
const customer = customerStore.customer;

const pendingPoi = customer.data?.pendingDocuments?.find(cat => cat.code === 'POI');

const props = defineProps({
  recipient: {
    type: Recipient,
    required: false,
    default: null,
  }
})

const isFetchingQuote = ref(true);
const isSavingQuote = ref(false);
const saveFailure = ref(null);

const sendMoneyInput = ref(null);
const receiveMoneyInput = ref(null);

const quoteUtil = useQuoteUtils();
const recipientUtil = useRecipientUtils();

const query = reactive({
  amountType: quoteUtil.quote.data?.amountType,
  amount: quoteUtil.quote.data?.amount,
  paymentCountry: quoteUtil.quote.data?.paymentCountry,
  paymentCurrency: quoteUtil.quote.data?.paymentCurrency,
  payoutCountry: props.recipient?.channel?.country || quoteUtil.quote.data?.payoutCountry,
  payoutCurrency: props.recipient?.channel?.currency || quoteUtil.quote.data?.payoutCurrency,
  payoutMethod: props.recipient?.channel?.payoutMethod || quoteUtil.quote.data?.payoutMethod,
  payoutCompany: quoteUtil.quote.data?.payoutCompany,
});

const quoteErrors = reactive({
  payment: [],
  payout: [],
});

const quoteFailureReason = ref('');

/**
 * How long the calculator waits after a keystroke before it prices.
 *
 * Every character typed into an amount fired its own /quote request, so "1000"
 * was four calls and only the last one was ever wanted. Each of those hits a
 * rate provider, and the three that are thrown away still cost a round trip and
 * still count against whatever the provider meters.
 *
 * 300ms is the same figure the recipient name lookup uses. It is long enough to
 * swallow ordinary typing and short enough that pausing feels like the answer
 * arriving rather than a wait.
 */
const QUOTE_DEBOUNCE_MS = 300;

/**
 * The in-flight quote, so one that has been overtaken can be abandoned.
 *
 * The amount fields stay mounted across a re-quote now, which is what lets the
 * price follow the typing - and it also means a customer can carry on typing,
 * or change the currency, while a request is still out. Whichever reply lands
 * second would win, and on this screen that means a rate and a total for a
 * figure they are no longer looking at.
 *
 * Aborted rather than ignored on arrival, because ignoring is not available:
 * quote_utils assigns quote.data inside its own `then` and the template renders
 * straight from there, so by the time this component could check anything the
 * stale quote is already on screen.
 */
let inFlightQuote = null;

/**
 * @returns {Promise<boolean>} whether the quote now on screen answers this
 *   request. False when it was refused, failed or was overtaken by a newer one,
 *   all of which leave another quote standing.
 */
async function getQuote() {
  inFlightQuote?.abort();
  const controller = new AbortController();
  inFlightQuote = controller;
  isFetchingQuote.value = true;
  quoteErrors.payment = [];
  quoteErrors.payout = [];
  quoteFailureReason.value = '';
  return quoteUtil.getQuote(query, {signal: controller.signal}).then(() => {
    query.amountType = quoteUtil.quote.data?.amountType;
    query.amount = quoteUtil.quote.data?.amount;
    query.paymentCountry = quoteUtil.quote.data?.paymentCountry;
    query.paymentCurrency = quoteUtil.quote.data?.paymentCurrency;
    query.payoutCountry = quoteUtil.quote.data?.payoutCountry;
    query.payoutCurrency = quoteUtil.quote.data?.payoutCurrency;
    query.payoutMethod = quoteUtil.quote.data?.payoutMethod;
    // A partner the customer chose is asked for again on every re-quote, so
    // it comes back as soon as the amount is one it can pay (SD-1753).
    query.payoutCompany = requestedPayoutCompany.value ?? quoteUtil.quote.data?.payoutCompany;
    answeredPayoutCompany.value = requestedPayoutCompany.value;
    if (quoteUtil.quote.data.alerts?.send_amount) {
      quoteErrors.payment.push(quoteUtil.quote.data.alerts.send_amount);
      quoteErrors.payout = [];
    }
    if (quoteUtil.quote.data.alerts?.payout_amount) {
      quoteErrors.payment = [];
      quoteErrors.payout.push(quoteUtil.quote.data.alerts.payout_amount);
    }
    return true;
  }).catch((e) => {
    // An abort is this component superseding itself, not a failure. Surfacing it
    // would flash an error for a quote nobody is waiting on any more.
    if (axios.isCancel?.(e) || e?.code === 'ERR_CANCELED' || e?.name === 'CanceledError') {
      return false;
    }
    // A failed re-quote says nothing about who priced it, so the line saying
    // one partner was put in another's place goes too: left beside an amount
    // refused outright, it would describe a quote that cannot be sent.
    answeredPayoutCompany.value = null;
    // Optional chaining because a request that never got a response has no
    // `response` at all. Reading through it threw inside this catch, and now
    // that getQuote can be called from a timer there is no caller left to
    // notice - it would surface as an unhandled rejection and nothing else.
    if (e.response?.status === 422) {
      const errors = e.response.data.errors;
      if (errors?.amount?.length > 0) {
        if ((query?.amountType || AmountType.SEND) === AmountType.SEND) {
          for (const error of errors.amount) {
            quoteErrors.payment.push(error);
          }
        } else {
          for (const error of errors.amount) {
            quoteErrors.payout.push(error);
          }
        }
      } else if (errors?.send_amount?.length > 0) {
        for (const error of errors.send_amount) {
          quoteErrors.payment.push(error);
        }
      } else if (errors?.payout_amount?.length > 0) {
        for (const error of errors.payout_amount) {
          quoteErrors.payout.push(error);
        }
      } else if (isSavingQuote.value) {
        // Refused for the corridor, which has no field here to show it beside.
        // The customer pressed Send money, so the press has to be answered.
        saveFailure.value = failureMessage(e, t('calculator.weCouldntStartYour'));
      }
    } else if (e.response?.status === 503) {
      quoteFailureReason.value = e.response.data.message;
    } else {
      // Says something rather than leaving the last good quote on screen
      // looking current.
      quoteFailureReason.value = t('calculator.weCouldNotPrice');
      console.error(e);
    }
    return false;
  }).finally(() => {
    // A superseded request must not clear the spinner - the newer one that
    // replaced it is still running.
    if (inFlightQuote !== controller) {
      return;
    }
    inFlightQuote = null;
    isFetchingQuote.value = false;
  });
}

const debouncedGetQuote = debounce(getQuote, QUOTE_DEBOUNCE_MS);

/**
 * Typing an amount. Debounced, and deliberately without raising
 * isFetchingQuote here.
 *
 * That flag disables Send money, and a browser ignores Enter while the button
 * is disabled: type an amount, press Enter, and nothing would happen. The total
 * beside a newly typed figure is stale for the length of the debounce instead,
 * and saveQuote prices the new one before it saves anything.
 *
 * The request still out is for an amount that has just been typed over, so it
 * is abandoned now. Left until the next one starts, its reply has the whole
 * debounce to land in, and is written over what the customer has typed.
 *
 * Not async, so nobody awaits it for a price. It only starts the timer, and
 * saveQuote once saved the previous amount by waiting on it.
 */
function sentAmountUpdated(amount) {
  query.amountType = AmountType.SEND;
  query.amount = amount;
  inFlightQuote?.abort();
  debouncedGetQuote();
}

async function sourceUpdated(option) {
  query.paymentCountry = option.country;
  query.paymentCurrency = option.currency;
  debouncedGetQuote.cancel();
  await getQuote();
}

function receiveAmountUpdated(amount) {
  query.amountType = AmountType.RECEIVE;
  query.amount = amount;
  inFlightQuote?.abort();
  debouncedGetQuote();
}

async function targetUpdated(option) {
  query.payoutCountry = option.country;
  query.payoutCurrency = option.currency;
  debouncedGetQuote.cancel();
  await getQuote();
}

const selectedPayoutMethod = computed({
  get: () => quoteUtil.quote.data?.payoutMethod,
  set: (value) => {
    query.payoutMethod = value;
    debouncedGetQuote.cancel();
    getQuote();
  }
})

/**
 * The payout partner the customer chose in the picker, null until they do.
 *
 * Kept apart from the quote's own partner because the two can differ: the
 * console replaces a chosen partner that cannot pay the amount (SD-1753), and
 * the picker says so rather than appearing to ignore the press.
 */
const requestedPayoutCompany = ref(null);

/**
 * The same partner once a quote has come back for them. A re-quote that was
 * refused leaves the last good quote on screen and says nothing about who can
 * pay it out, so the picker must not either.
 */
const answeredPayoutCompany = ref(null);

// Only Get Quote says whether the corridor asks the customer to choose. One
// partner is no choice: the quote already has them, and is saved with them.
const offersPayoutPartners = computed(() => quoteUtil.quote.data?.requirePayoutCompanySelection === true
    && quoteUtil.quote.data?.payoutCompanies?.length > 1);

const selectedPayoutCompany = computed({
  get: () => quoteUtil.quote.data?.payoutCompany,
  set: (value) => {
    requestedPayoutCompany.value = value;
    query.payoutCompany = value;
    debouncedGetQuote.cancel();
    getQuote();
  }
})

onMounted(getQuote)

onUnmounted(() => {
  // A keystroke still waiting would otherwise fire after the component is gone,
  // pricing a screen nobody is looking at and writing into a store it no longer
  // renders from.
  debouncedGetQuote.cancel();
  inFlightQuote?.abort();
  inFlightQuote = null;
})

/**
 * The side whose field needs an amount before anything can be sent, null when
 * neither does.
 *
 * Emptying a field asks for no price, so the quote behind it is still for the
 * figure that was there, and saving that starts a transfer for an amount the
 * customer has deleted. The side the amount is typed on also has to be more
 * than zero. The other side only has to be there, and not even that while a
 * new amount is waiting for its price: the reply fills it in.
 */
function getSideWithoutAmount(isAmountPending) {
  const isReceiving = query.amountType === AmountType.RECEIVE;
  const [typedField, otherField] = isReceiving
      ? [receiveMoneyInput.value, sendMoneyInput.value]
      : [sendMoneyInput.value, receiveMoneyInput.value];

  if (typedField && ! (typedField.currentAmount() > 0)) {
    return isReceiving ? AmountType.RECEIVE : AmountType.SEND;
  }
  if (otherField && ! isAmountPending && otherField.currentAmount() === null) {
    return isReceiving ? AmountType.SEND : AmountType.RECEIVE;
  }
  return null;
}

async function saveQuote() {
  saveFailure.value = null;

  // The quote on screen is still for the amount before this one when the
  // customer submits inside the debounce, so price what the field says first.
  const pendingSendAmount = sendMoneyInput.value?.pendingAmount() ?? null;
  const pendingReceiveAmount = receiveMoneyInput.value?.pendingAmount() ?? null;
  const isAmountPending = pendingSendAmount !== null || pendingReceiveAmount !== null;
  if (isAmountPending) {
    // Both are pending when a refused amount is still in one field and the
    // customer has typed in the other. query already holds the side typed last.
    if (pendingReceiveAmount === null) {
      query.amountType = AmountType.SEND;
    } else if (pendingSendAmount === null) {
      query.amountType = AmountType.RECEIVE;
    }
    query.amount = query.amountType === AmountType.RECEIVE ? pendingReceiveAmount : pendingSendAmount;
  }

  const sideWithoutAmount = getSideWithoutAmount(isAmountPending);
  if (sideWithoutAmount !== null) {
    // A keystroke still waiting to be priced would take the message away again.
    debouncedGetQuote.cancel();
    const errors = [t('calculator.enterAnAmount')];
    quoteErrors.payment = sideWithoutAmount === AmountType.SEND ? errors : [];
    quoteErrors.payout = sideWithoutAmount === AmountType.RECEIVE ? errors : [];
    return;
  }

  isSavingQuote.value = true;
  if (isAmountPending) {
    debouncedGetQuote.cancel();

    const isPriced = await getQuote();
    if (! isPriced || quoteErrors.payment.length > 0 || quoteErrors.payout.length > 0 || quoteUtil.quote.data?.transferDisableReason) {
      isSavingQuote.value = false;
      return;
    }
  }

  if (props.recipient) {
    recipientUtil.getQuote(props.recipient, quoteUtil.quote.data).then((response) => {
      const quote = TransactionQuote.getInstance(response.data);
      router.push({name: 'transferWizard', params: {quoteId: quote.id}});
    }).catch((e) => {
      isSavingQuote.value = false;
      saveFailure.value = failureMessage(e, t('calculator.weCouldntStartYour'));
    });
  } else {
    quoteUtil.saveQuote(quoteUtil.quote.data).then((response) => {
      const quote = TransactionQuote.getInstance(response.data);
      router.push({name: 'transferWizard', params: {quoteId: quote.id}});
    }).catch((e) => {
      isSavingQuote.value = false;
      saveFailure.value = failureMessage(e, t('calculator.weCouldntStartYour'));
    });
  }

}

</script>
<template>
  <div v-if="quoteFailureReason" class="rounded-b-md bg-danger-50 px-8 py-12">
    <div class="flex-col text-center">
      <div class="mx-auto">
        <ExclamationTriangleIcon class="size-8 mt-0.5 text-danger-700 mx-auto" aria-hidden="true" />
      </div>
      <div class="mt-3">
        <div class="text-sm/6 text-danger-700">
          <p>{{ quoteFailureReason }}</p>
        </div>
      </div>
    </div>
  </div>
  <template v-else>
    <form @submit.prevent="saveQuote" class="flow-root">
      <ul role="list" class="-mb-8">
        <li>
          <div class="relative pb-4">
            <span class="absolute top-6 left-4 -ml-px h-full w-[2px]" :class="[!isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div class="flex flex-1 justify-between space-x-4 pt-1.5">
                <div class="flex-1">
                  <div>
                    <div class="flex items-center justify-start">
                    <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                      <PaperAirplaneIcon class="size-4 text-white"/>
                    </span>
                      <label :class="[! isFetchingQuote ? 'text-gray-800' : 'text-gray-300']" for="send-money-input" class="block text-sm/6 font-medium ml-2  tracking-wider">{{ $t('calculator.youSend') }}</label>
                    </div>
                    <div class="mt-2">
                      <MoneyInput
                          v-if="quoteUtil.quote.data?.paymentCurrency"
                          ref="sendMoneyInput"
                          v-bind:country="quoteUtil.quote.data.paymentCountry"
                          v-bind:currency="quoteUtil.quote.data.paymentCurrency"
                          v-bind:options="quoteUtil.quote.data.sources"
                          v-bind:amount="quoteUtil.quote.data.localAmount"
                          v-bind:inputId="`send-money-input`"
                          v-bind:readonly="isSavingQuote"
                          v-bind:errors="quoteErrors.payment"
                          v-on:update:amount="sentAmountUpdated"
                          v-on:option:updated="sourceUpdated"
                      />
                      <MoneyInputShimmer v-else />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </li>
        <li>
          <div class="relative pb-4">
            <span class="absolute top-4 left-4 -ml-px h-full w-[2px]" :class="[!isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div>
              <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                  <DivideIcon v-if="! isFetchingQuote && quoteUtil.quote.data?.exchangeRateIsInverse" class="size-5 text-white"/>
                  <XMarkIcon v-else-if="! isFetchingQuote && !quoteUtil.quote.data?.exchangeRateIsInverse" class="size-4 text-white"/>
                  <BanknotesIcon v-else class="size-4 text-white" />
              </span>
              </div>
              <div class="flex min-w-0 flex-1 justify-between space-x-4 pt-1.5">
                <div>
                  <p v-if="! isFetchingQuote" class="text-sm/6 text-gray-900 font-semibold tracking-wider">{{ quoteUtil.quote.data?.exchangeRateFormatted }}</p>
                  <p v-else class="text-sm/6 bg-gray-300 h-5 w-36 font-semibold tracking-wider pulse"></p>
                </div>
                <div :class="[! isFetchingQuote ? 'text-gray-800' : 'text-gray-300']" class="text-right text-sm/6 whitespace-nowrap font-semibold tracking-wider">
                  <span>{{ $t('calculator.ourRate') }}</span>
                </div>
              </div>
            </div>
          </div>
        </li>
        <li>
          <div class="relative pb-2">
            <span class="absolute top-4 left-4 -ml-px h-full w-[2px]" :class="[! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div>
              <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                  <PlusIcon class="size-5 text-white"/>
              </span>
              </div>
              <div class="flex min-w-0 flex-1 justify-between space-x-4 pt-1.5">
                <div>
                  <p v-if="! isFetchingQuote" class="text-sm/6 tracking-wider">
                    <span class="text-success-700 font-semibold" v-if="quoteUtil.quote.data.baseFees === 0">{{ $t('calculator.zero') }}</span>
                    <span class="text-gray-700 font-semibold" v-else>{{ quoteUtil.quote.data.baseFeesCurrencyPrefixed }}</span>
                  </p>
                  <p v-else class="text-sm/6 bg-gray-300 h-5 w-24 font-semibold tracking-wider pulse"></p>
                </div>
                <div :class="[! isFetchingQuote ? 'text-gray-800' : 'text-gray-300']" class="text-right text-sm/6 whitespace-nowrap font-semibold tracking-wider">
                  <span>{{ $t('calculator.fees') }}</span>
                </div>
              </div>
            </div>
          </div>
        </li>
        <li>
          <div class="relative pb-4">
            <span class="absolute top-4 left-4 -ml-px h-full w-[2px]" :class="[!isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div class="flex flex-1 justify-between space-x-4 pt-1.5">
                <div class="flex-1">
                  <div>
                    <div class="flex items-center justify-start">
                    <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                      <UserIcon class="size-4 text-white"/>
                    </span>
                      <label :class="[! isFetchingQuote ? 'text-gray-800' : 'text-gray-300']" for="receive-money-input" class="block text-sm/6 font-medium ml-2 tracking-wider">{{ $t('calculator.recipientGets', {recipient: recipient?.wholeName || $t('calculator.theRecipient')}) }}</label>
                    </div>
                    <div class="mt-4">
                      <MoneyInput
                          v-if="quoteUtil.quote.data?.payoutCurrency"
                          ref="receiveMoneyInput"
                          v-bind:country="quoteUtil.quote.data.payoutCountry"
                          v-bind:currency="quoteUtil.quote.data.payoutCurrency"
                          v-bind:options="quoteUtil.quote.data.targets"
                          v-bind:amount="quoteUtil.quote.data.foreignAmount"
                          v-bind:disableSelection="!!recipient"
                          v-bind:inputId="`receive-money-input`"
                          v-bind:readonly="isSavingQuote"
                          v-bind:errors="quoteErrors.payout"
                          v-on:update:amount="receiveAmountUpdated"
                          v-on:option:updated="targetUpdated"
                      />
                      <MoneyInputShimmer v-else />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </li>
        <li>
          <div class="relative pb-4">
            <span class="absolute top-4 left-4 -ml-px h-full w-[2px]" :class="[!isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div class="flex flex-1 justify-between space-x-4 pt-1.5">
                <div class="flex-1">
                  <div>
                    <div class="flex items-center justify-start">
                    <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                      <TruckIcon class="size-4 text-white"/>
                    </span>
                      <label :class="[! isFetchingQuote ? 'text-gray-800' : 'text-gray-300']" for="price" class="block text-sm/6 font-medium ml-2 tracking-wider">{{ $t('calculator.deliveryMethod') }}</label>
                    </div>
                    <div class="mt-4">
                      <Listbox v-if="! isFetchingQuote" as="div" v-model="selectedPayoutMethod">
                        <ListboxLabel class="sr-only">{{ $t('calculator.selectOrChangeDeliveryMethod') }}</ListboxLabel>
                        <div class="relative">
                          <div  class="flex divide-x divide-brand-700 rounded-md outline-2 outline-brand-700 bg-white w-full">
                            <ListboxButton :class="['flex items-center justify-end rounded-l-none rounded-r-md bg-white px-2 py-3 outline-hidden outline-0 w-full']">
                              <div :class="[quoteUtil.quote?.data?.payoutMethods?.length > 0 && ! recipient ? '' : 'py-3']" class="flex items-center gap-x-1.5 rounded-l-md border-r-0 text-brand-700 px-1 bg-white w-full">
                                <TruckIcon class="-ml-0.5 size-5" aria-hidden="true" />
                                <p class="text-sm/6 font-semibold ml-2">{{ selectedPayoutMethod?.title || $t('common.pleaseSelect') }}</p>
                              </div>
                              <template v-if="quoteUtil.quote?.data?.payoutMethods?.length > 0 && ! recipient" >
                                <span class="sr-only">{{ $t('calculator.selectOrChangeDeliveryMethod') }}</span>
                                <ChevronDownIcon class="size-5 text-brand-700 forced-colors:text-[Highlight]" aria-hidden="true" />
                              </template>
                            </ListboxButton>
                          </div>

                          <transition v-if="quoteUtil.quote?.data?.payoutMethods?.length > 0 && ! recipient" leave-active-class="transition ease-in duration-100" leave-from-class="opacity-100" leave-to-class="opacity-0">
                            <ListboxOptions class="absolute right-0 z-10 mt-2 w-72 origin-top-right divide-y divide-gray-200 overflow-hidden rounded-md bg-white ring-1 shadow-lg ring-black/5 focus:outline-hidden">
                              <ListboxOption as="template" v-for="payoutMethod in quoteUtil.quote?.data?.payoutMethods" :key="payoutMethod.id" :value="payoutMethod" v-slot="{ active, selectedPayoutMethod }">
                                <li :class="[active ? 'bg-brand-700 text-white' : 'text-gray-900', 'cursor-default p-4 text-sm/6 select-none']">
                                  <div class="flex flex-col">
                                    <div class="flex justify-between">
                                      <p :class="selectedPayoutMethod?.id === payoutMethod.id ? 'font-semibold' : 'font-normal'">{{ payoutMethod.title }}</p>
                                      <span v-if="selectedPayoutMethod?.id === payoutMethod.id" :class="active ? 'text-white' : 'text-brand-700'">
                                      <CheckIcon class="size-5" aria-hidden="true" />
                                    </span>
                                    </div>
                                    <p v-if="payoutMethod.description" :class="[active ? 'text-brand-200' : 'text-gray-500', 'mt-2']">{{ payoutMethod.description }}</p>
                                  </div>
                                </li>
                              </ListboxOption>
                            </ListboxOptions>
                          </transition>
                        </div>
                      </Listbox>
                      <MoneyInputShimmer v-else />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </li>
        <!-- SD-2460. Stays mounted while a re-quote is out, disabled, so the
             list does not collapse on every keystroke. -->
        <li v-if="offersPayoutPartners">
          <div class="relative pb-4">
            <span class="absolute top-4 left-4 -ml-px h-full w-[2px]" :class="[!isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div class="flex flex-1 justify-between space-x-4 pt-1.5">
                <div class="flex-1">
                  <div class="flex items-center justify-start">
                    <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                      <BuildingLibraryIcon class="size-4 text-white"/>
                    </span>
                    <p :class="[! isFetchingQuote ? 'text-gray-800' : 'text-gray-300']" class="block text-sm/6 font-medium ml-2 tracking-wider">{{ $t('calculator.payoutPartner') }}</p>
                  </div>
                  <PayoutPartnerOptions
                      v-model="selectedPayoutCompany"
                      v-bind:partners="quoteUtil.quote.data.payoutCompanies"
                      v-bind:requested="answeredPayoutCompany"
                      v-bind:disabled="isFetchingQuote"
                      v-bind:label="$t('calculator.payoutPartner')"
                      class="mt-4"
                  />
                </div>
              </div>
            </div>
          </div>
        </li>
        <li v-if="quoteUtil.quote?.data?.payoutMethod?.instructions && ! isFetchingQuote">
          <div class="relative pb-2">
            <span class="absolute top-4 left-4 -ml-px h-full w-[2px]" :class="[!isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div>
              <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                  <InformationCircleIcon class="size-5 text-white"/>
              </span>
              </div>
              <div class="flex min-w-0 flex-1 justify-between space-x-4 pt-0.5">
                <div>
                  <p v-if="! isFetchingQuote" class="text-xs/5 text-gray-900 tracking-wider">{{ quoteUtil.quote?.data?.payoutMethod?.instructions }}</p>
                  <p v-else class="text-sm/6 bg-gray-300 h-5 w-64 font-semibold tracking-wider pulse"></p>
                </div>
              </div>
            </div>
          </div>
        </li>
        <li v-if="quoteUtil.quote?.data?.payoutMethod?.promo && ! isFetchingQuote">
          <div class="relative pb-2">
            <span class="absolute top-4 left-4 -ml-px h-full w-[2px]" :class="[!isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']" aria-hidden="true" />
            <div class="relative flex space-x-3">
              <div>
              <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-success-700' : 'bg-gray-300']">
                  <PercentBadgeIcon class="size-5 text-white"/>
              </span>
              </div>
              <div class="flex min-w-0 flex-1 justify-between space-x-4 pt-0.5">
                <div>
                  <p v-if="! isFetchingQuote" class="text-xs/5 text-success-700 tracking-wider">{{ quoteUtil.quote?.data?.payoutMethod?.promo }}</p>
                  <p v-else class="text-sm/6 bg-gray-300 h-5 w-64 font-semibold tracking-wider pulse"></p>
                </div>
              </div>
            </div>
          </div>
        </li>
        <li>
          <div class="relative pb-2">

            <div class="relative flex space-x-3">

              <div>
              <span :class="['flex size-8 items-center justify-center rounded-full ring-0', ! isFetchingQuote ? 'bg-brand-700' : 'bg-gray-300']">
                  <ClockIcon class="size-5 text-white"/>
              </span>
              </div>
              <div class="flex min-w-0 flex-1 justify-between space-x-4 pt-1.5">
                <div>
                  <p v-if="! isFetchingQuote" class="text-sm/6 text-brand-700 font-semibold tracking-wider">{{ $t('calculator.fastSecureTransfers') }}</p>
                  <p v-else class="text-sm/6 bg-gray-300 h-5 w-64 font-semibold tracking-wider pulse"></p>
                </div>
              </div>
            </div>
          </div>
        </li>
      </ul>
      <template v-if="(customer.data?.isBlockedForSending || false) === false">
        <template v-if="quoteUtil.quote?.data?.transferDisableReason">
          <div class="rounded-b-md bg-warning-50 p-4 mt-12 -mx-5 -mb-8">
            <div class="flex">
              <div class="shrink-0">
                <ExclamationTriangleIcon class="size-5 mt-0.5 text-warning-400" aria-hidden="true" />
              </div>
              <div class="ml-3">
                <div class="text-sm/6 text-warning-700">
                  <p>{{ quoteUtil.quote?.data?.transferDisableReason }}</p>
                </div>
              </div>
            </div>
          </div>
        </template>
        <button v-else :disabled="isFetchingQuote || isSavingQuote" :class="[(isFetchingQuote || isSavingQuote) ? 'opacity-75' : 'cursor-pointer']" type="submit" class="mt-12 flex items-center justify-center gap-x-2 rounded-xl bg-brand-700 px-3.5 py-2.5 text-sm/6 font-semibold text-white shadow-xs hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 w-full">
          <template v-if="isSavingQuote">
            <Spinner class="-ml-0.5 size-5" aria-hidden="true" />{{ $t('calculator.saving') }}</template>
          <template v-else>{{ $t('calculator.sendMoney') }}<ArrowRightIcon class="-mr-0.5 size-5" aria-hidden="true" />
          </template>
        </button>
        <InlineFailure :message="saveFailure" />
      </template>
      <div v-else class="rounded-b-md bg-warning-50 p-4 mt-12 -mx-5 -mb-8">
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
    </form>
    <!-- One sentence, one key. Split across two t() calls it rendered
         "KYC verificationis required", and a translator had no way to know the
         two fragments belonged to each other or in what order (SD-1203). -->
    <i18n-t v-if="pendingPoi" keypath="calculator.kycVerificationIsRequired" tag="p" scope="global" class="mt-5 text-gray-700 text-sm/6 text-justify">
      <template #link><router-link class="text-brand-700 hover:underline" :to="{name: 'accountVerification'}">{{ $t('calculator.kycVerification') }}</router-link></template>
    </i18n-t>
  </template>
</template>

<style scoped>
@keyframes heartbeat-opacity {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.5;
  }
}

.pulse {
  animation: heartbeat-opacity 1.5s infinite ease-in-out;
}
</style>