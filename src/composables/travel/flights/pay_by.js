import {computed, onUnmounted, ref, watch} from 'vue';

/**
 * How often an order is read again once its time to pay has run out, until it
 * says what happened. The platform gives unpaid seats back within about a
 * minute of pay_by (SD-2408), and a payment that settled just in time keeps
 * them.
 */
export const RELEASE_POLL_MS = 5000;

/**
 * The time a customer has left to pay for held flight seats (SD-2408).
 *
 * It counts down to the order's pay_by, the only time the api gives for this.
 * Never to a payment's own expiry, which is when a sweep closes it, and never
 * to the airline's ticketing deadline, which is days away
 * (tests/payment-no-deadline.spec.js).
 *
 * When it reaches zero the order is read again, and again every few seconds
 * while it still reads held and unpaid, so the screen moves to the seats given
 * back, or to paid, as soon as the api says which.
 *
 * @param {import('vue').Ref<import('@/models/travel/flights/flight_order.js').default|null>} order
 * @param {() => Promise<void>} reload reads the order again into `order`
 * @returns {{now: import('vue').Ref<number>, secondsLeft: import('vue').ComputedRef<number|null>, isReleased: import('vue').ComputedRef<boolean>}}
 */
export function usePayBy(order, reload) {
    const now = ref(Date.now());

    let clock = null;
    let releaseTimer = null;
    let isClosed = false;

    // Only an order waiting for its money, with a time to pay, is counted down.
    const isCounting = computed(() => Boolean(order.value?.isAwaitingPayment && order.value.payBy));

    const secondsLeft = computed(() => {
        if (!isCounting.value) {
            return null;
        }

        return Math.max(0, Math.ceil((new Date(order.value.payBy).getTime() - now.value) / 1000));
    });

    const hasRunOut = computed(() => secondsLeft.value === 0);

    const isReleased = computed(() => order.value?.isReleased(new Date(now.value)) ?? false);

    function tick() {
        now.value = Date.now();
    }

    function stopClock() {
        clearInterval(clock);
        clock = null;
    }

    async function checkRelease() {
        releaseTimer = null;

        if (isClosed || !hasRunOut.value) {
            return;
        }

        await reload();

        if (!isClosed && hasRunOut.value) {
            releaseTimer = setTimeout(checkRelease, RELEASE_POLL_MS);
        }
    }

    watch(isCounting, (counting) => {
        if (!counting) {
            stopClock();

            return;
        }

        tick();

        if (!clock) {
            clock = setInterval(tick, 1000);
        }
    }, {immediate: true});

    watch(hasRunOut, (runOut) => {
        if (runOut && !releaseTimer) {
            checkRelease();
        }
    });

    onUnmounted(() => {
        isClosed = true;
        stopClock();
        clearTimeout(releaseTimer);
    });

    return {now, secondsLeft, isReleased};
}
