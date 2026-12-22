<script setup>
import {computed, onMounted, reactive, ref, watch} from 'vue';
import moment from 'moment';
import {useI18n} from 'vue-i18n';
import Spinner from '@/components/Spinner.vue';
import {useCountryUtils} from '@/composables/country_utils.js';
import {ExclamationTriangleIcon} from '@heroicons/vue/24/outline';

const {t} = useI18n();

/**
 * Who is flying, as on their travel documents, and how to reach them. It asks
 * for exactly the party the fare was priced for, a passport only when the
 * airline wants one, and a mobile number when the airline needs one.
 */
const props = defineProps({
  /**
   * @type {{adults: number, children: number, infants: number}}
   */
  passengers: {
    type: Object,
    required: true,
  },

  documentRequired: {
    type: Boolean,
    default: false,
  },

  phoneRequired: {
    type: Boolean,
    default: false,
  },

  isSubmitting: {
    type: Boolean,
    default: false,
  },

  /**
   * The quoted total, as the api wrote it, for the Pay button (SD-2408).
   */
  payAmount: {
    type: String,
    default: null,
  },

  /**
   * Laravel's `errors` off a 422, keyed on the payload's paths:
   * "travelers.0.first_name", "contact_email", "contact_phone".
   */
  validationErrors: {
    type: Object,
    default: null,
  },
});

const emit = defineEmits(['submit']);

/**
 * The api's limits, applied here so nobody is told about them only after
 * pressing Pay.
 */
const NAME_MAX = 40;
const NAME_PATTERN = /^[\p{L}\p{M} '\-.]+$/u;
const DOCUMENT_MAX = 40;
const PHONE_PATTERN = /^[0-9][0-9 ()-]{3,19}$/;

const GENDERS = ['MALE', 'FEMALE', 'UNSPECIFIED'];

/**
 * Adults, then children, then infants: the order the api keeps them in, so an
 * error on "travelers.2" lands on the third person shown.
 */
const slots = computed(() => [
  ...Array.from({length: props.passengers.adults}, (_, index) => ({type: 'ADULT', number: index + 1})),
  ...Array.from({length: props.passengers.children}, (_, index) => ({type: 'CHILD', number: index + 1})),
  ...Array.from({length: props.passengers.infants}, (_, index) => ({type: 'HELD_INFANT', number: index + 1})),
]);

const travellers = reactive([]);

// Rebuilt only when the party itself changes, never on a re-render, so typing
// is never wiped.
const party = computed(() => `${props.passengers.adults}:${props.passengers.children}:${props.passengers.infants}`);

watch(party, () => {
  travellers.splice(0, travellers.length, ...slots.value.map(slot => ({
    ...slot,
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    gender: '',
    documentNumber: '',
    issuanceCountry: '',
    nationality: '',
    expiryDate: '',
  })));
}, {immediate: true});

const email = ref('');
const callingCode = ref('');
const phone = ref('');

const countries = ref([]);

onMounted(async () => {
  countries.value = await useCountryUtils().getCountries();
});

const sortedCountries = computed(() => [...countries.value]
    .filter(country => country.iso2Alpha)
    .sort((a, b) => (a.commonName ?? '').localeCompare(b.commonName ?? '')));

const callingCodes = computed(() => sortedCountries.value.filter(country => country.callingCode));

const today = moment().format('YYYY-MM-DD');

/**
 * @param {{type: string, number: number}} slot
 * @returns {string}
 */
function slotLabel(slot) {
  switch (slot.type) {
    case 'CHILD':
      return t('flights.travellers.childNumber', {number: slot.number});

    case 'HELD_INFANT':
      return t('flights.travellers.infantNumber', {number: slot.number});

    default:
      return t('flights.travellers.adultNumber', {number: slot.number});
  }
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isName(value) {
  const name = value.trim();

  return name.length > 0 && name.length <= NAME_MAX && NAME_PATTERN.test(name);
}

/**
 * @param {object} traveller
 * @returns {boolean}
 */
function isComplete(traveller) {
  if (!isName(traveller.firstName) || !isName(traveller.lastName)) {
    return false;
  }

  if (!traveller.dateOfBirth || traveller.dateOfBirth >= today || !traveller.gender) {
    return false;
  }

  if (!props.documentRequired) {
    return true;
  }

  return traveller.documentNumber.trim().length > 0
      && traveller.issuanceCountry.length === 2
      && traveller.nationality.length === 2
      && traveller.expiryDate > today;
}

const hasPhone = computed(() => phone.value.trim().length > 0 || callingCode.value.length > 0);

// A number and its country code go together or not at all.
const isPhoneValid = computed(() => {
  if (!hasPhone.value) {
    return !props.phoneRequired;
  }

  return callingCode.value.length > 0 && PHONE_PATTERN.test(phone.value.trim());
});

const canSubmit = computed(() => travellers.every(isComplete)
    && email.value.trim().includes('@')
    && isPhoneValid.value);

/**
 * @param {string} path
 * @returns {string|null}
 */
function fieldError(path) {
  const messages = props.validationErrors?.[path];

  return Array.isArray(messages) ? messages[0] : (messages ?? null);
}

/**
 * A name typed with something the api will not take, said as soon as it is
 * typed rather than after Pay.
 *
 * @param {string} value
 * @returns {string|null}
 */
function nameHint(value) {
  if (!value || isName(value)) {
    return null;
  }

  return value.trim().length > NAME_MAX
      ? t('flights.travellers.nameTooLong', {max: NAME_MAX})
      : t('flights.travellers.nameLetters');
}

// The paths that have a place of their own beside a field.
const SHOWN = /^travelers\.\d+\.(first_name|last_name|date_of_birth|gender|document\.(number|expiry_date|issuance_country|nationality))$|^contact_(email|phone|phone_country_code)$/;

// What the api said that belongs to no field shown: a party that does not
// match the fare, or an adult and infant whose names run too long together.
const otherErrors = computed(() => Object.entries(props.validationErrors ?? {})
    .filter(([key]) => !SHOWN.test(key))
    .flatMap(([, messages]) => (Array.isArray(messages) ? messages : [messages]))
    .filter(message => typeof message === 'string' && message.length > 0));

function submit() {
  if (!canSubmit.value || props.isSubmitting) {
    return;
  }

  emit('submit', {
    travelers: travellers.map(traveller => ({
      type: traveller.type,
      first_name: traveller.firstName.trim(),
      last_name: traveller.lastName.trim(),
      date_of_birth: traveller.dateOfBirth,
      gender: traveller.gender,
      ...(props.documentRequired
          ? {
            document: {
              number: traveller.documentNumber.trim(),
              issuance_country: traveller.issuanceCountry,
              nationality: traveller.nationality,
              expiry_date: traveller.expiryDate,
            },
          }
          : {}),
    })),
    contact_email: email.value.trim(),
    ...(hasPhone.value
        ? {contact_phone: phone.value.trim(), contact_phone_country_code: callingCode.value}
        : {}),
  });
}
</script>

<template>
  <form @submit.prevent="submit" class="space-y-6" novalidate>
    <section v-for="(traveller, index) in travellers" :key="`${traveller.type}-${traveller.number}`" class="rounded-2xl bg-white p-5 ring-1 ring-gray-200">
      <h3 class="text-sm/6 font-semibold text-gray-900">{{ slotLabel(traveller) }}</h3>
      <p v-if="traveller.type === 'HELD_INFANT'" class="text-xs/5 text-gray-500">{{ $t('flights.travellers.infantOnLap') }}</p>
      <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.firstName') }}</span>
          <input v-model="traveller.firstName" type="text" autocomplete="off" :maxlength="NAME_MAX + 10" class="mt-1 block w-full rounded-xl border border-gray-200 px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0" />
          <span v-if="nameHint(traveller.firstName) || fieldError(`travelers.${index}.first_name`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.first_name`) ?? nameHint(traveller.firstName) }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.lastName') }}</span>
          <input v-model="traveller.lastName" type="text" autocomplete="off" :maxlength="NAME_MAX + 10" class="mt-1 block w-full rounded-xl border border-gray-200 px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0" />
          <span v-if="nameHint(traveller.lastName) || fieldError(`travelers.${index}.last_name`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.last_name`) ?? nameHint(traveller.lastName) }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.dateOfBirth') }}</span>
          <input v-model="traveller.dateOfBirth" type="date" :max="today" class="mt-1 block w-full rounded-xl border border-gray-200 px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0" />
          <span v-if="fieldError(`travelers.${index}.date_of_birth`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.date_of_birth`) }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.gender') }}</span>
          <select v-model="traveller.gender" class="mt-1 block w-full cursor-pointer rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0">
            <option value="" disabled>{{ $t('flights.travellers.choose') }}</option>
            <option v-for="gender in GENDERS" :key="gender" :value="gender">{{ $t(`flights.travellers.genders.${gender}`) }}</option>
          </select>
          <span v-if="fieldError(`travelers.${index}.gender`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.gender`) }}</span>
        </label>
      </div>
      <!-- Only when the airline asked for one: otherwise no passport is
      collected at all. -->
      <div v-if="documentRequired" class="mt-4 grid grid-cols-1 gap-4 border-t border-dashed border-gray-200 pt-4 sm:grid-cols-2">
        <p class="text-xs/5 font-semibold tracking-wide text-gray-500 uppercase sm:col-span-2">{{ $t('flights.travellers.passport') }}</p>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.passportNumber') }}</span>
          <input v-model="traveller.documentNumber" type="text" autocomplete="off" :maxlength="DOCUMENT_MAX" class="mt-1 block w-full rounded-xl border border-gray-200 px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0" />
          <span v-if="fieldError(`travelers.${index}.document.number`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.document.number`) }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.passportExpiry') }}</span>
          <input v-model="traveller.expiryDate" type="date" :min="today" class="mt-1 block w-full rounded-xl border border-gray-200 px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0" />
          <span v-if="fieldError(`travelers.${index}.document.expiry_date`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.document.expiry_date`) }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.issuingCountry') }}</span>
          <select v-model="traveller.issuanceCountry" class="mt-1 block w-full cursor-pointer rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0">
            <option value="" disabled>{{ $t('flights.travellers.choose') }}</option>
            <option v-for="country in sortedCountries" :key="country.iso2Alpha" :value="country.iso2Alpha">{{ country.commonName }}</option>
          </select>
          <span v-if="fieldError(`travelers.${index}.document.issuance_country`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.document.issuance_country`) }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.nationality') }}</span>
          <select v-model="traveller.nationality" class="mt-1 block w-full cursor-pointer rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0">
            <option value="" disabled>{{ $t('flights.travellers.choose') }}</option>
            <option v-for="country in sortedCountries" :key="country.iso2Alpha" :value="country.iso2Alpha">{{ country.commonName }}</option>
          </select>
          <span v-if="fieldError(`travelers.${index}.document.nationality`)" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError(`travelers.${index}.document.nationality`) }}</span>
        </label>
      </div>
    </section>
    <section class="rounded-2xl bg-white p-5 ring-1 ring-gray-200">
      <h3 class="text-sm/6 font-semibold text-gray-900">{{ $t('flights.travellers.contactTitle') }}</h3>
      <p class="text-xs/5 text-gray-500">{{ $t('flights.travellers.contactIntro') }}</p>
      <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <!-- Typed, never filled from the profile: the profile's address comes
        masked, and the api refuses a masked one. -->
        <label class="block sm:col-span-2">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.email') }}</span>
          <input v-model="email" type="email" autocomplete="email" maxlength="255" class="mt-1 block w-full rounded-xl border border-gray-200 px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0" />
          <span v-if="fieldError('contact_email')" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError('contact_email') }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ $t('flights.travellers.countryCode') }}</span>
          <select v-model="callingCode" class="mt-1 block w-full cursor-pointer rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0">
            <option value="">{{ phoneRequired ? $t('flights.travellers.choose') : $t('flights.travellers.none') }}</option>
            <option v-for="country in callingCodes" :key="country.iso2Alpha" :value="String(country.callingCode)">{{ $t('flights.travellers.callingCodeOption', {country: country.commonName, code: country.callingCode}) }}</option>
          </select>
          <span v-if="fieldError('contact_phone_country_code')" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError('contact_phone_country_code') }}</span>
        </label>
        <label class="block">
          <span class="block text-xs/5 font-medium text-gray-700">{{ phoneRequired ? $t('flights.travellers.mobile') : $t('flights.travellers.mobileOptional') }}</span>
          <input v-model="phone" type="tel" autocomplete="tel-national" maxlength="20" class="mt-1 block w-full rounded-xl border border-gray-200 px-3 py-2 text-sm/6 text-gray-900 focus:border-brand-500 focus:outline-0" />
          <span v-if="fieldError('contact_phone')" class="mt-1 block text-xs/5 text-danger-600">{{ fieldError('contact_phone') }}</span>
        </label>
      </div>
      <p v-if="hasPhone && !isPhoneValid" class="mt-2 text-xs/5 text-danger-600">{{ $t('flights.travellers.phoneTogether') }}</p>
      <p v-else-if="phoneRequired" class="mt-2 text-xs/5 text-gray-500">{{ $t('flights.travellers.phoneRequired') }}</p>
    </section>
    <ul v-if="otherErrors.length" class="space-y-1 rounded-xl border border-danger-200 bg-danger-50 p-3 text-sm/6 text-danger-700">
      <li v-for="message in otherErrors" :key="message" class="flex items-start gap-2">
        <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{{ message }}</span>
      </li>
    </ul>
    <slot name="before-submit" />
    <button
        type="submit"
        :disabled="!canSubmit || isSubmitting"
        class="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand-700 px-5 py-3 text-sm/6 font-semibold text-white shadow-xs transition hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500"
    >
      <Spinner v-if="isSubmitting" class="size-4" />
      <!-- Pay books the seats with the airline first, before any money
      moves, and the customer is never told about that step (SD-2408). -->
      <template v-if="isSubmitting">{{ $t('flights.quote.confirmingSeats') }}</template>
      <template v-else-if="payAmount">{{ $t('flights.quote.payAmount', {amount: payAmount}) }}</template>
      <template v-else>{{ $t('flights.quote.pay') }}</template>
    </button>
    <p class="text-center text-xs/5 text-gray-500">{{ $t('flights.quote.nothingCharged') }}</p>
  </form>
</template>
