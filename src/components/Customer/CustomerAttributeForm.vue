<script setup>
import {useI18n} from "vue-i18n";

const {t} = useI18n();

import {failureMessage, logRequestFailure} from "@/composables/api_utils.js";
import InlineFailure from "@/components/InlineFailure.vue";
import FormGroup from "@/components/CustomerAttribute/FormGroup.vue";
import Spinner from "@/components/Spinner.vue";
import {computed, onMounted, reactive, ref, watchEffect} from "vue";
import {useCustomerStore} from "@/stores/customer.js";
import {useCustomerUtils} from "@/composables/customer_utils.js";
import AddressAutocomplete from "@/components/CustomerAttribute/AddressAutocomplete.vue";
import CustomerAttributeCategory from "@/enums/customer_attribute_category.js";
import {addressAutocompleteEnabled} from "@/feature_flags.js";

const customerStore = useCustomerStore()
const customerUtils = useCustomerUtils()

const props = defineProps({
  showLoading: {
    type: Boolean,
    required: false,
    default: true,
  },
  categories: {
    type: String,
    required: true,
  },
  occupations: {
    type: Array,
    required: false,
  },
  currencySalaryRange: {
    type: Object,
    required: false,
  },
  updateOutsourced: {
    type: Boolean,
    required: false,
    default: false,
  },
  externalSaveTrigger: {
    type: Boolean,
    required: false,
    default: false,
  },
  // No default string: a prop default is evaluated before any locale exists, so
  // copy written here can never be translated. The template falls back instead.
  saveBtnText: {
    type: String,
    required: false,
    default: null,
  },
})

/**
 * @type {{data: Customer | null}}
 */
const customer = customerStore.customer;

const form = reactive({
  errors: null,
  data: null,
})

const isSaving = ref(false);
const saveFailure = ref(null);

const emit = defineEmits([
  'customer:attribute_category:updated',
  'customer:attribute_category:update_failed',
])

async function update() {
  isSaving.value = true;
  form.errors = null;
  saveFailure.value = null;
  customerUtils.updateProfileAttribute(form.data, props.categories).then(() => {
    emit('customer:attribute_category:updated');
  }).catch((e) => {
    if (e.response?.status === 422) {
      form.errors = e.response.data.errors;
    } else {
      logRequestFailure(e, 'customer-attributes');
      saveFailure.value = failureMessage(e, t('onboarding.weCouldntSaveYour'));
    }
    emit('customer:attribute_category:update_failed', e);
  }).finally(() => {
    isSaving.value = false;
  });
}

const attributes = computed(() => {
  if (! customer.data) {
    return [];
  }
  const categories = props.categories.split(',');
  return customer.data.attributes.map((attr) => {
    attr.errors = form.errors?.[attr.attribute] ?? [];
    return attr;
  }).filter((attr) => categories.includes(attr.category));
})

// Address search lives here rather than on the onboarding screen because this
// form is also what the transfer wizard and settings show for an address, and
// all three should behave alike. A deployment without a Google key gets none.
const offersAddressSearch = computed(() => {
  return addressAutocompleteEnabled()
      && props.categories.split(',').includes(CustomerAttributeCategory.ADDRESS)
      && attributes.value.length > 0;
})

const addressRegionCode = computed(() => customer.data?.country?.iso2Alpha ?? null);

const addressCountryName = computed(() => customer.data?.country?.commonName ?? null);

// The backend names its own fields ("State", "Province", "Postcode"), so the
// search box reports what it filled in the same words the fields below use.
const addressFieldLabels = computed(() => {
  return Object.fromEntries(attributes.value.map(attr => [attr.attribute, attr.label]));
});

const filled = reactive({});

// Goes through the inputs rather than writing form.data directly, so what is
// saved is always what the customer can see in the fields.
const fillAddress = (address) => {
  const present = new Set(attributes.value.map(attr => attr.attribute));

  for (const [attribute, value] of Object.entries(address.toAttributes())) {
    if (present.has(attribute)) {
      filled[attribute] = {value};
    }
  }
}

const updateFormData = (attr, value) => {
  form.data[attr.attribute] = value;
}
const updateFormDataOccupation = (attr, value) => {
  if (form.data === null) {
    form.data = {};
  }
  form.data[attr.attribute] = value?.id;
  const namespace = attr.attribute.split('.').shift();
  form.data[`${namespace}.other_occupation`] = value?.other;
}

onMounted(() => {
  form.data = {};
  for (const attribute of attributes.value) {
    form.data[attribute.attribute] = attribute.value;
  }
})

watchEffect(() => {
  if (props.updateOutsourced && props.externalSaveTrigger) {
    update();
  }
})
</script>

<template>
  <template v-if="showLoading && !isSaving">
    <div class="h-24 w-full flex items-center justify-center">
      <Spinner :class="'size-12'" />
    </div>
  </template>
  <form v-else @submit.prevent="update" class="space-y-6">
    <AddressAutocomplete
        v-if="offersAddressSearch"
        v-bind:regionCode="addressRegionCode"
        v-bind:countryName="addressCountryName"
        v-bind:fieldLabels="addressFieldLabels"
        v-on:customer:address:selected="fillAddress"
    />
    <div v-for="attribute in attributes" :key="attribute.attribute">
      <FormGroup
          v-bind:filledValue="filled[attribute.attribute] ?? null"
          v-on:customer:attribute:updated="updateFormData"
          v-on:customer:occupation:updated="updateFormDataOccupation"
          v-bind:attr="attribute"
          v-bind:occupations="occupations"
          v-bind:currencySalaryRange="currencySalaryRange"
          v-bind:formErrors="form.errors"
      />
    </div>
    <button
      v-if="! updateOutsourced" :disabled="showLoading || isSaving"
      type="submit"
      class="group relative block w-full overflow-hidden rounded-xl bg-brand-700 py-3.5 text-center text-sm/6 font-semibold text-white shadow-sm transition-all duration-200 hover:bg-brand-800 hover:shadow-md active:scale-[0.98] cursor-pointer disabled:cursor-not-allowed disabled:opacity-70">
      <template v-if="isSaving">
        <span class="inline-flex items-center justify-center gap-2 whitespace-nowrap">
          <Spinner :class="'size-4'" />{{ $t('calculator.saving') }}</span>
      </template>
      <template v-else>
        <span class="inline-flex items-center justify-center gap-2">
          {{ saveBtnText ?? $t('common.continue') }}
          <i class="pi pi-arrow-right text-sm/6 transition-transform duration-200 group-hover:translate-x-0.5"></i>
        </span>
      </template>
    </button>
    <InlineFailure v-if="! updateOutsourced" :message="saveFailure" />
  </form>
</template>