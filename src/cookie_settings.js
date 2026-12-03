import {ref} from 'vue';

/**
 * Whether the cookie banner is showing (SD-2078).
 *
 * The banner opens by itself only when there is no choice to honour. A
 * customer who has chosen must still be able to change or withdraw that
 * choice, as easily as they gave it, so any screen can bring it back.
 */
export const cookieBannerOpen = ref(false);

export function openCookieSettings() {
    cookieBannerOpen.value = true;
}
