<script setup>
/**
 * "Configuración de cookies" (SD-2078): brings the cookie banner back, so a
 * customer can change or withdraw their choice at any time. It sits on the
 * sign-in screens and in the footer of every signed-in page.
 */
import {openCookieSettings} from '@/cookie_settings.js';
</script>

<template>
  <button type="button" @click="openCookieSettings" class="cursor-pointer text-sm/6 text-gray-500 underline underline-offset-2 hover:text-gray-700 print:hidden">{{ $t('cookies.settings') }}</button>
</template>
