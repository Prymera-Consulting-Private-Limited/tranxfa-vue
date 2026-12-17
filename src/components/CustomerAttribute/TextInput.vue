<script setup>
import CustomerAttribute from "@/models/customer_attribute.js";
import {ref, watch} from "vue";

const props = defineProps({
  attr: {
    type: CustomerAttribute,
    required: true
  },
  class: {
    default: ''
  },
  // A value written in from outside, such as a picked address search result.
  // Wrapped in an object so picking the same address twice, after the customer
  // has edited the field in between, is still a change the watcher sees.
  filledValue: {
    type: Object,
    required: false,
    default: null,
  },
});
const input = ref(props.attr.value);
const emit  = defineEmits(['customer:attribute:updated']);

watch(input, () => {
  emit('customer:attribute:updated', props.attr, input.value);
});

watch(() => props.filledValue, (filled) => {
  if (filled) {
    input.value = filled.value;
  }
});
</script>

<template>
  <input :id="attr.attribute" :name="attr.attribute" type="text" v-model="input" :class="props.class" />
</template>