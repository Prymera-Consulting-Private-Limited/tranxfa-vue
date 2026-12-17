<script setup>
import {computed, nextTick, ref} from "vue";
import {debounce} from "lodash";
import {Combobox, ComboboxInput, ComboboxLabel, ComboboxOption, ComboboxOptions} from "@headlessui/vue";
import {CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon, MagnifyingGlassIcon, MapPinIcon, XMarkIcon} from "@heroicons/vue/24/outline";
import {ADDRESS_QUERY_MIN, highlightParts, useGooglePlacesUtils} from "@/composables/google_places_utils.js";
import Spinner from "@/components/Spinner.vue";

const props = defineProps({
  // The customer's country. The address form is always for an address in it,
  // so suggestions from anywhere else are noise.
  regionCode: {
    type: String,
    required: false,
    default: null,
  },
  countryName: {
    type: String,
    required: false,
    default: null,
  },
  // Attribute name to the backend's own label, for the fields this form has.
  fieldLabels: {
    type: Object,
    required: false,
    default: () => ({}),
  },
});

const emit = defineEmits(['customer:address:selected']);

const placesUtils = useGooglePlacesUtils();

const searchBox = ref(null);
const query = ref('');
const suggestions = ref([]);
const selected = ref(null);
const picked = ref(null);
const isSearching = ref(false);
const isResolving = ref(false);
const failed = ref(false);

// A slow reply to "1 Coll" must not replace the list for "1 Collins St".
let latestRequest = 0;

const search = debounce(async (text) => {
  const request = ++latestRequest;

  try {
    const result = await placesUtils.suggest(text, props.regionCode);
    if (request === latestRequest) {
      suggestions.value = result;
    }
  } catch (e) {
    if (request === latestRequest) {
      console.error('Address search failed', e);
      suggestions.value = [];
      failed.value = true;
    }
  } finally {
    if (request === latestRequest) {
      isSearching.value = false;
    }
  }
}, 300);

const onQuery = (text) => {
  query.value = text;
  failed.value = false;

  if (text.trim().length < ADDRESS_QUERY_MIN) {
    search.cancel();
    latestRequest++;
    suggestions.value = [];
    isSearching.value = false;
    return;
  }

  isSearching.value = true;
  search(text.trim());
};

const choose = async (suggestion) => {
  if (! suggestion) {
    return;
  }

  selected.value = suggestion;
  isResolving.value = true;
  failed.value = false;

  try {
    const address = await placesUtils.resolve(suggestion);
    picked.value = address;
    emit('customer:address:selected', address);
  } catch (e) {
    console.error('Address lookup failed', e);
    failed.value = true;
  } finally {
    isResolving.value = false;
  }
};

const focusSearch = async () => {
  await nextTick();
  searchBox.value?.querySelector('input')?.focus();
};

const clear = () => {
  const input = searchBox.value?.querySelector('input');
  if (input) {
    input.value = '';
  }
  selected.value = null;
  onQuery('');
  focusSearch();
};

// The fields keep what was filled in; this only reopens the search, so a
// customer who wants a different address does not lose the one on screen.
const searchAgain = () => {
  picked.value = null;
  selected.value = null;
  query.value = '';
  suggestions.value = [];
  focusSearch();
};

const displayValue = (suggestion) => {
  return suggestion ? [suggestion.mainText, suggestion.secondaryText].filter(Boolean).join(', ') : query.value;
};

const showTypePrompt = computed(() => query.value.trim().length < ADDRESS_QUERY_MIN);

const pickedSummary = computed(() => {
  const address = picked.value;
  if (! address) {
    return '';
  }

  return [address.addressLine1, address.city, [address.region, address.postcode].filter(Boolean).join(' ')]
      .filter(Boolean)
      .join(', ');
});

// Only the fields this brand's form actually has. One Google could not supply
// is named, so the customer knows which box still needs them.
const filledFields = computed(() => {
  if (! picked.value) {
    return [];
  }

  return Object.entries(picked.value.toAttributes())
      .filter(([attribute]) => props.fieldLabels[attribute])
      .map(([attribute, value]) => ({attribute, label: props.fieldLabels[attribute], found: value !== ''}));
});

const line2Label = computed(() => props.fieldLabels['address.address_line_2'] ?? null);
</script>

<template>
  <div>
    <!-- After a pick: what was found and what was filled in -->
    <div v-if="picked" class="rounded-2xl border border-brand-100 bg-brand-50 p-4">
      <div class="flex items-start gap-3">
        <span class="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-brand-700 ring-1 ring-brand-100">
          <MapPinIcon class="size-5" aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-sm/6 font-semibold text-gray-900">{{ $t('addressSearch.found') }}</p>
          <p class="text-sm/6 text-gray-700">{{ pickedSummary }}</p>
        </div>
        <button
            type="button"
            @click="searchAgain"
            class="min-h-6 shrink-0 cursor-pointer rounded-lg px-2 py-1 text-sm/6 font-medium text-brand-700 transition hover:bg-white hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-brand-700"
        >{{ $t('addressSearch.change') }}</button>
      </div>
      <ul class="mt-3 flex flex-wrap gap-2">
        <li
            v-for="field in filledFields"
            :key="field.attribute"
            :class="[field.found ? 'bg-white text-gray-700 ring-gray-200' : 'bg-warning-50 text-warning-800 ring-warning-200', 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs/5 font-medium ring-1']"
        >
          <CheckCircleIcon v-if="field.found" class="size-4 text-success-600" aria-hidden="true" />
          <ExclamationCircleIcon v-else class="size-4 text-warning-600" aria-hidden="true" />
          <span>{{ field.label }}</span>
          <span v-if="! field.found" class="font-normal">{{ $t('addressSearch.fillIn') }}</span>
        </li>
      </ul>
      <p class="mt-3 text-xs/5 text-gray-500">{{ $t('addressSearch.foundHint') }}</p>
      <p v-if="line2Label" class="mt-1 text-xs/5 text-gray-500">{{ $t('addressSearch.line2Hint', {field: line2Label}) }}</p>
    </div>

    <!-- Searching -->
    <Combobox v-else as="div" :model-value="selected" @update:model-value="choose" nullable class="relative">
      <ComboboxLabel class="block text-sm/6 font-medium text-brand-700">{{ $t('addressSearch.label') }}</ComboboxLabel>
      <p class="mt-2 mb-3 text-xs/5 text-gray-500">{{ $t('addressSearch.hint') }}</p>
      <div ref="searchBox" class="group relative">
        <MagnifyingGlassIcon class="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-gray-400 transition group-focus-within:text-brand-700" aria-hidden="true" />
        <ComboboxInput
            class="block w-full rounded-md border border-gray-300 py-2 pr-10 pl-10 shadow-sm transition placeholder:text-gray-500 focus:border-brand-700 focus:outline-none"
            :placeholder="$t('addressSearch.placeholder')"
            :display-value="displayValue"
            autocomplete="off"
            @change="onQuery($event.target.value)"
        />
        <Spinner v-if="isResolving" class="absolute top-1/2 right-3 size-4 -translate-y-1/2" />
        <button
            v-else-if="query"
            type="button"
            @click="clear"
            :aria-label="$t('addressSearch.clear')"
            class="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-2 focus-visible:outline-brand-700"
        >
          <XMarkIcon class="size-4" aria-hidden="true" />
        </button>
      </div>
      <p v-if="countryName && ! failed" class="mt-2 flex items-center gap-1.5 text-xs/5 text-gray-500">
        <MapPinIcon class="size-3.5 shrink-0 text-gray-400" aria-hidden="true" />{{ $t('addressSearch.searchingIn', {country: countryName}) }}</p>
      <transition
          enter-active-class="transition duration-150 ease-out"
          enter-from-class="-translate-y-1 opacity-0"
          leave-active-class="transition duration-100 ease-in"
          leave-to-class="opacity-0"
      >
        <ComboboxOptions class="absolute top-full left-0 z-20 mt-2 max-h-80 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white py-2 shadow-lg focus-visible:outline-0">
          <!-- Placeholder rows hold the list's height, so results do not jump in. -->
          <template v-if="isSearching">
            <li v-for="row in 3" :key="row" class="flex animate-pulse items-start gap-3 px-4 py-2" aria-hidden="true">
              <span class="mt-1 size-4 shrink-0 rounded-full bg-gray-200"></span>
              <span class="flex-1 space-y-2 py-1">
                <span class="block h-3 w-2/3 rounded bg-gray-200"></span>
                <span class="block h-2.5 w-1/2 rounded bg-gray-100"></span>
              </span>
            </li>
            <li class="sr-only">{{ $t('addressSearch.searching') }}</li>
          </template>
          <li v-else-if="failed" class="px-4 py-3 text-sm/6 text-gray-500">{{ $t('addressSearch.unavailable') }}</li>
          <li v-else-if="showTypePrompt" class="px-4 py-3 text-sm/6 text-gray-500">{{ $t('addressSearch.typeMore', {min: ADDRESS_QUERY_MIN}) }}</li>
          <li v-else-if="suggestions.length === 0" class="px-4 py-3 text-sm/6 text-gray-500">{{ $t('addressSearch.noResults') }}</li>
          <template v-if="! isSearching">
            <ComboboxOption v-for="suggestion in suggestions" :key="suggestion.id" :value="suggestion" as="template" v-slot="{active}">
              <li :class="[active ? 'bg-brand-50' : '', 'flex cursor-pointer items-start gap-3 px-4 py-2 transition']">
                <MapPinIcon :class="[active ? 'text-brand-700' : 'text-gray-400', 'mt-0.5 size-4 shrink-0 transition']" aria-hidden="true" />
                <div class="min-w-0">
                  <!-- The typed part in bold shows why each address was offered. -->
                  <p class="truncate text-sm/6 text-gray-900"><span
                      v-for="(part, index) in highlightParts(suggestion.mainText, suggestion.mainMatches)"
                      :key="index"
                      :class="part.match ? 'font-semibold' : 'font-normal'"
                  >{{ part.text }}</span></p>
                  <p class="truncate text-xs/5 text-gray-500">{{ suggestion.secondaryText }}</p>
                </div>
              </li>
            </ComboboxOption>
            <!-- Google's terms require attribution wherever its suggestions are shown without a map. -->
            <li v-if="suggestions.length > 0" class="px-4 pt-2 text-right text-xs/5 text-gray-500">{{ $t('addressSearch.poweredByGoogle') }}</li>
          </template>
        </ComboboxOptions>
      </transition>
      <!-- Outside the list, so it stays in view after the list closes. -->
      <p v-if="failed" class="mt-2 flex items-center gap-1.5 text-sm/6 text-gray-500">
        <ExclamationTriangleIcon class="size-4 shrink-0 text-warning-500" aria-hidden="true" />{{ $t('addressSearch.unavailable') }}</p>
    </Combobox>
  </div>
</template>
