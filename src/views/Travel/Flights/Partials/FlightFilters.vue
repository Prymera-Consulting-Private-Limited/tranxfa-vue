<script setup>
import {computed, nextTick, ref, watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {AdjustmentsHorizontalIcon, ChevronDownIcon} from '@heroicons/vue/24/outline';
import {formatMoney} from '@/composables/travel/hotels/hotel_utils.js';
import {getFilters, hasFilters, STOPS} from '@/composables/travel/flights/flight_filters.js';

const {t} = useI18n();

/**
 * SD-2450: the filters beside the flight results, as the hotel results have
 * them (HotelFilters.vue): a sticky column of their own from lg, behind a
 * Filters button above the results until then.
 *
 * Every option and its count comes from the whole search, so nothing empties
 * or vanishes while it is being used. A group is offered only where a choice
 * in it could leave a result out: every fare non-stop needs no stops filter.
 *
 * The panel only says what is now chosen. The page keeps it on the url
 * (getFiltersQuery), as the hotel page keeps HotelFilters', and hands it back
 * from there, so a filter here survives a refresh, the back button and a
 * shared link. A filter added to getFilters() must be given a param there too.
 */
const props = defineProps({
  /**
   * getFacets() over the unfiltered results.
   */
  facets: {
    type: Object,
    required: true,
  },

  filters: {
    type: Object,
    required: true,
  },

  /**
   * The answer's currency and decimal places. The price range is in minor
   * units like every other amount a search carries.
   */
  money: {
    type: Object,
    required: true,
  },

  matchCount: {
    type: Number,
    default: 0,
  },

  totalCount: {
    type: Number,
    default: 0,
  },

  /**
   * The search's own airport codes. They name the times, which are the
   * outbound journey's on a return trip too.
   */
  origin: {
    type: String,
    default: null,
  },

  destination: {
    type: String,
    default: null,
  },

  /**
   * A schedule lists flights rather than fares.
   */
  isSchedule: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(['update:filters']);

// The panel is on its own row, behind a button, until there is room for it
// beside the results.
const isOpen = ref(false);

// Airlines and connecting airports can run long; the rest are a few each.
const LIST_LIMIT = 6;

const expanded = ref({});

const isActive = computed(() => hasFilters(props.filters));

function update(patch) {
  emit('update:filters', {...props.filters, ...patch});
}

function toggle(key, value) {
  const values = props.filters[key];

  update({
    [key]: values.includes(value) ? values.filter(item => item !== value) : [...values, value],
  });
}

// A slider being dragged, by its filter's key. The label follows the drag, and
// the ceiling is handed on only when the slider is let go or stepped with a
// key: every one handed on is a navigation, and a drag fires an input event
// at each step. Safari throws past 100 navigations in ten seconds, and
// vue-router then reloads the page, which searches again.
const drafts = ref({});

// What the page hands back is what is chosen now, a cleared filter included.
watch(() => props.filters, () => {
  drafts.value = {};
});

// An untouched slider sits at the top of its range, which means no limit at all.
function ceilingOf(section) {
  return drafts.value[section.key] ?? props.filters[section.key] ?? section.range.max;
}

function dragCeiling(section, value) {
  drafts.value = {...drafts.value, [section.key]: Number(value)};
}

function setCeiling(section, value) {
  const ceiling = Number(value);

  update({[section.key]: ceiling >= section.range.max ? null : ceiling});
}

const panelHeading = ref(null);

// Clear all goes as soon as nothing is chosen, and focus would go with it to
// the page itself, so a keyboard or screen reader user would start again from
// the top. It is handed to the panel's heading instead, which stays.
async function clear() {
  emit('update:filters', getFilters());

  await nextTick();
  panelHeading.value?.focus();
}

// Minor units, so the answer's own decimal places decide where the point goes.
// The hotel price filter's formatter, the one place the app formats an amount
// itself: a slider's position is a price no answer carries a string for.
function formatPrice(amount) {
  return formatMoney(amount, props.money);
}

function formatMinutes(minutes) {
  return t('flights.itinerary.duration', {hours: Math.floor(minutes / 60), minutes: minutes % 60});
}

const stopLabels = computed(() => ({
  [STOPS.NON_STOP]: t('flights.filters.nonStop'),
  [STOPS.ONE]: t('flights.filters.oneStop'),
  [STOPS.TWO_OR_MORE]: t('flights.filters.twoOrMoreStops'),
}));

// By TIME_BANDS value.
const bandLabels = computed(() => ({
  early: t('flights.filters.earlyMorning'),
  morning: t('flights.filters.morning'),
  afternoon: t('flights.filters.afternoon'),
  evening: t('flights.filters.evening'),
}));

function bands(options) {
  return options.map(option => ({
    ...option,
    label: bandLabels.value[option.value],
    hint: t('flights.filters.bandHours', {start: option.start, end: option.end}),
  }));
}

/**
 * @param {object} section
 * @returns {boolean}
 */
function isOffered(section) {
  if (section.kind === 'range') {
    return section.range.max > section.range.min;
  }

  return section.options.some(option => option.count < props.totalCount);
}

const sections = computed(() => {
  const facets = props.facets;

  return [
    {
      kind: 'options',
      key: 'stops',
      title: t('flights.filters.stops'),
      options: facets.stops.map(option => ({...option, label: stopLabels.value[option.value]})),
    },
    {
      kind: 'range',
      key: 'maxPrice',
      title: t('flights.filters.price'),
      range: facets.price,
      format: formatPrice,
      ceiling: value => t('flights.filters.upToPrice', {currency: facets.price.currency, maxPrice: formatPrice(value)}),
      ariaLabel: t('flights.filters.maximumPrice'),
    },
    {
      kind: 'options',
      key: 'airlines',
      title: t('flights.filters.airlines'),
      options: facets.airlines,
      limit: LIST_LIMIT,
    },
    {
      kind: 'options',
      key: 'departureTimes',
      title: props.origin ? t('flights.filters.leaving', {airport: props.origin}) : t('flights.filters.departureTime'),
      options: bands(facets.departureTimes),
    },
    {
      kind: 'options',
      key: 'arrivalTimes',
      title: props.destination ? t('flights.filters.arriving', {airport: props.destination}) : t('flights.filters.arrivalTime'),
      options: bands(facets.arrivalTimes),
    },
    {
      kind: 'range',
      key: 'maxDuration',
      title: t('flights.filters.journeyTime'),
      range: facets.duration,
      format: formatMinutes,
      ceiling: value => t('flights.filters.upTo', {value: formatMinutes(value)}),
      ariaLabel: t('flights.filters.maximumJourneyTime'),
    },
    {
      kind: 'range',
      key: 'maxConnection',
      title: t('flights.filters.connectionTime'),
      range: facets.connection,
      format: formatMinutes,
      ceiling: value => t('flights.filters.upTo', {value: formatMinutes(value)}),
      ariaLabel: t('flights.filters.maximumConnectionTime'),
    },
    {
      kind: 'options',
      key: 'connections',
      title: t('flights.filters.connectingAirports'),
      options: facets.connections,
      limit: LIST_LIMIT,
    },
  ].filter(isOffered);
});

/**
 * A long list is cut short until it is opened, but never hides an option
 * that is ticked.
 *
 * @param {object} section
 * @returns {object[]}
 */
function visibleOptions(section) {
  if (!section.limit || expanded.value[section.key] || section.options.length <= section.limit) {
    return section.options;
  }

  const chosen = props.filters[section.key];

  return section.options.filter((option, index) => index < section.limit || chosen.includes(option.value));
}

function toggleExpanded(key) {
  expanded.value = {...expanded.value, [key]: !expanded.value[key]};
}
</script>

<template>
  <!-- Sticky as a whole, so the column stays in view as the results scroll,
  and scrolls itself when it is taller than the window. Held on the inner
  panel instead, it would have no room to move: the column is only as tall as
  the panel. -->
  <aside :aria-label="$t('flights.filters.title')" class="lg:sticky lg:top-6">
    <!-- Trigger, only while the panel has no column of its own -->
    <button
        type="button"
        :aria-expanded="isOpen"
        @click="isOpen = !isOpen"
        class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3 shadow-xs transition hover:border-gray-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 lg:hidden"
    >
      <span class="flex items-center gap-2 text-sm/6 font-semibold text-gray-900">
        <AdjustmentsHorizontalIcon class="size-5 text-gray-400" aria-hidden="true" />{{ $t('flights.filters.title') }}</span>
      <span class="flex items-center gap-1 text-xs/5 text-gray-500 tabular-nums">
        {{ $t('flights.filters.matchOfTotal', {matchCount: matchCount, totalCount: totalCount}) }}
        <ChevronDownIcon :class="[isOpen ? 'rotate-180' : '', 'size-4 text-gray-400 transition']" aria-hidden="true" />
      </span>
    </button>
    <div :class="[isOpen ? 'mt-3 block' : 'hidden', 'divide-y divide-gray-200 rounded-2xl border border-gray-200 bg-white shadow-xs lg:mt-0 lg:block lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto']">
      <!-- Heading -->
      <header class="flex items-baseline justify-between gap-3 px-4 py-3">
        <div>
          <!-- Where focus lands after Clear all. A place to read from, not a
          control, so it is out of the tab order; ringed only when a keyboard
          brought it here. -->
          <h2 ref="panelHeading" tabindex="-1" class="text-sm/6 font-semibold text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">{{ $t('flights.filters.title') }}</h2>
          <!-- The named values go before the count, or vue-i18n reads them as
          options and the line renders as "of fares". -->
          <p class="mt-0.5 text-xs/5 text-gray-500 tabular-nums">{{ isSchedule
            ? $t('flights.filters.flightsMatching', {matchCount: matchCount, totalCount: totalCount}, totalCount)
            : $t('flights.filters.faresMatching', {matchCount: matchCount, totalCount: totalCount}, totalCount) }}</p>
        </div>
        <button
            v-if="isActive"
            type="button"
            @click="clear"
            class="cursor-pointer text-xs/5 font-medium text-brand-700 transition hover:text-brand-800"
        >{{ $t('flights.filters.clearAll') }}</button>
      </header>
      <section v-for="section in sections" :key="section.key" :data-filter="section.key" class="px-4 py-3">
        <!-- A ceiling, from the shortest or cheapest to the longest or dearest -->
        <template v-if="section.kind === 'range'">
          <div class="flex items-baseline justify-between gap-2">
            <h3 class="text-xs/5 font-semibold tracking-wide text-gray-500 uppercase">{{ section.title }}</h3>
            <p class="text-xs/5 font-medium text-gray-900 tabular-nums">{{ section.ceiling(ceilingOf(section)) }}</p>
          </div>
          <input
              type="range"
              :min="section.range.min"
              :max="section.range.max"
              :value="ceilingOf(section)"
              @input="dragCeiling(section, $event.target.value)"
              @change="setCeiling(section, $event.target.value)"
              :aria-label="section.ariaLabel"
              :aria-valuetext="section.ceiling(ceilingOf(section))"
              class="mt-3 w-full cursor-pointer accent-brand-700"
          />
          <div class="mt-1 flex justify-between text-xs/5 text-gray-500 tabular-nums">
            <span>{{ section.format(section.range.min) }}</span>
            <span>{{ section.format(section.range.max) }}</span>
          </div>
        </template>
        <!-- A choice: any one ticked will do -->
        <template v-else>
          <h3 class="text-xs/5 font-semibold tracking-wide text-gray-500 uppercase">{{ section.title }}</h3>
          <div class="mt-2 space-y-1.5" role="group" :aria-label="section.title">
            <label v-for="option in visibleOptions(section)" :key="option.value" class="flex cursor-pointer items-center gap-2.5">
              <input
                  type="checkbox"
                  :checked="filters[section.key].includes(option.value)"
                  @change="toggle(section.key, option.value)"
                  class="size-4 shrink-0 cursor-pointer rounded border-gray-300 accent-brand-700"
              />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm/6 text-gray-700">{{ option.label }}</span>
                <span v-if="option.hint" class="block text-xs/5 text-gray-500 tabular-nums">{{ option.hint }}</span>
              </span>
              <span class="shrink-0 text-xs/5 text-gray-500 tabular-nums">{{ option.count }}</span>
            </label>
          </div>
          <button
              v-if="section.limit && section.options.length > section.limit"
              type="button"
              @click="toggleExpanded(section.key)"
              class="mt-2 cursor-pointer text-xs/5 font-medium text-brand-700 transition hover:text-brand-800"
          >{{ expanded[section.key] ? $t('flights.filters.showFewer') : $t('flights.filters.showAll', {count: section.options.length}) }}</button>
        </template>
      </section>
    </div>
  </aside>
</template>
