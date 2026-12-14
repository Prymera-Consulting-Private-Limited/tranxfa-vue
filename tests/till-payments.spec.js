import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {flushPromises, mount} from "@vue/test-utils";
import {reactive} from "vue";
import axios from "axios";
import TillPayments from "@/components/Payment/TillPayments.vue";
import PaymentView from "@/views/Transfer/PaymentView.vue";
import {installFakeEcho, makeTransaction, makeTransactionPayload, modalStubs, stateFaceStubs} from "./helpers.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn()}}));
vi.mock('@/router/index.js', () => ({default: {push: vi.fn()}}));
vi.mock('@/components/CustomerLayout.vue', () => ({default: {name: 'CustomerLayout', template: '<div><slot /></div>'}}));

// Till Payments, from the back office's integration document (SD-2252): a
// hosted card page, same tab. The adapter was written from Belmoney's, so a
// payment Till take without the customer stays PENDING with no URL and
// settles on Till's notification. Till need no billing address.

const PAGE = 'https://test-gateway.tillpayments.com/redirect/abc/def';

function payload({id = 'pay-1', stateCode = 'PENDING', paymentUrl = null} = {}) {
    const data = makeTransactionPayload({providerCode: 'TILL-PAYMENTS', stateCode, paymentUrl});
    data.payment.id = id;
    return data;
}

describe('TillPayments', () => {
    let setIntervalSpy;

    beforeEach(() => {
        vi.clearAllMocks();
        // The first poll must not overwrite what a test set up by hand.
        axios.get.mockRejectedValue(new Error('no poll in this test'));
        installFakeEcho();
        setIntervalSpy = vi.spyOn(globalThis, 'setInterval').mockReturnValue(1);
        vi.spyOn(globalThis, 'setTimeout').mockReturnValue(2);
    });

    afterEach(() => vi.restoreAllMocks());

    function mountWith(options) {
        const transaction = reactive(makeTransaction({providerCode: 'TILL-PAYMENTS', ...options}));
        const wrapper = mount(TillPayments, {props: {transaction}, global: {stubs: {...stateFaceStubs}}});
        return {transaction, wrapper};
    }

    it('shows the Pay button, same tab, when PENDING has a URL', () => {
        const {wrapper} = mountWith({stateCode: 'PENDING', paymentUrl: PAGE});
        const anchor = wrapper.find(`a[href="${PAGE}"]`);
        expect(anchor.exists()).toBe(true);
        expect(anchor.attributes('target')).toBeUndefined();
        expect(wrapper.text()).toContain('Pay AUD 100.00');
        expect(wrapper.text()).toContain('You will be taken to a secure card page');
    });

    // Back from Till's page unpaid, or with the browser's Back button: the
    // same page is still payable, and the return itself moves nothing.
    it('does not mark the payment redirected when Pay is pressed', async () => {
        const {transaction, wrapper} = mountWith({stateCode: 'PENDING', paymentUrl: PAGE});
        await wrapper.find('a').trigger('click');
        expect(transaction.payment.state.code).toBe('PENDING');
        expect(wrapper.find(`a[href="${PAGE}"]`).exists()).toBe(true);
    });

    it('shows the confirming screen, not the stuck notice, when Till are settling it', () => {
        const {wrapper} = mountWith({stateCode: 'PENDING'});
        expect(wrapper.text()).toContain("We're confirming your payment");
        expect(wrapper.text()).not.toContain('taking longer than usual');
        expect(wrapper.find('a[href]').exists()).toBe(false);
    });

    it('keeps polling while Till are settling it, so the notification result lands', () => {
        mountWith({stateCode: 'PENDING'});
        expect(setIntervalSpy.mock.calls.some(([, delay]) => delay === 10000)).toBe(true);
    });

    it('shows the stuck notice after a minute', async () => {
        vi.restoreAllMocks();
        vi.useFakeTimers();
        axios.get.mockResolvedValue({data: payload({stateCode: 'PENDING'})});
        const stuck = mountWith({stateCode: 'PENDING'});
        await flushPromises();
        await vi.advanceTimersByTimeAsync(61_000);
        await flushPromises();
        expect(stuck.wrapper.text()).toContain('taking longer than usual');
        vi.useRealTimers();
    });

    // Belmoney's failure face sends the customer to add a billing address.
    // Till ask for none, so that advice would send them looking for nothing.
    it('says the payment failed without asking for a billing address, and offers a retry', async () => {
        const {wrapper} = mountWith({stateCode: 'FAILED'});
        expect(wrapper.text()).toContain('Payment failed');
        expect(wrapper.text()).toContain('no money has left your account');
        expect(wrapper.text()).not.toContain('billing address');
        await wrapper.find('button').trigger('click');
        expect(wrapper.emitted('retryPayment')).toHaveLength(1);
    });

    it('shows the received face once a poll finds it CAPTURED, then goes to the transfer', async () => {
        axios.get.mockResolvedValue({data: payload({stateCode: 'CAPTURED'})});
        const {wrapper} = mountWith({stateCode: 'PENDING'});
        await flushPromises();
        expect(wrapper.text()).toContain('Payment received');
        expect(globalThis.setTimeout).toHaveBeenCalledWith(expect.any(Function), 1500);
    });

    it('shows the cancelled face when the expiry sweep cancels it', () => {
        const {wrapper} = mountWith({stateCode: 'CANCELLED'});
        expect(wrapper.text()).toContain('This payment was cancelled');
        expect(wrapper.text()).toContain('No money has moved');
    });

    it('shows the refunded face after an operator refund', () => {
        expect(mountWith({stateCode: 'REFUNDED'}).wrapper.text()).toContain('Payment refunded');
        expect(mountWith({stateCode: 'PART-REFUNDED'}).wrapper.text()).toContain('Payment refunded');
    });
});

describe('PaymentView', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        installFakeEcho();
    });

    // The demo web app stopped here on 12 and 14 Dec 2026: the code was not
    // known, so the customer never reached Till's page.
    it('dispatches TILL-PAYMENTS to the Till component', async () => {
        axios.get.mockResolvedValue({data: payload({paymentUrl: PAGE})});
        const wrapper = mount(PaymentView, {props: {id: 'trx-1'}, global: {stubs: {...modalStubs, TillPayments: true}}});
        await flushPromises();
        expect(wrapper.findComponent({name: 'TillPayments'}).exists()).toBe(true);
        expect(wrapper.text()).not.toContain("isn't available in the app yet");
    });

    // The retry answers with the new payment before its page exists. The
    // component is remounted for the new payment id and asks until the URL
    // arrives, then shows Pay for the new page. The failure face's own retry
    // is the only one: the view's Pay again would be a second button.
    it('after a failure, offers one retry and waits for the new payment page', async () => {
        axios.get
            .mockResolvedValueOnce({data: payload({stateCode: 'FAILED'})})
            .mockResolvedValueOnce({data: payload({stateCode: 'FAILED'})})
            .mockResolvedValue({data: payload({id: 'pay-2', paymentUrl: `${PAGE}2`})});
        axios.post.mockResolvedValue({data: payload({id: 'pay-2'}).payment});

        const wrapper = mount(PaymentView, {props: {id: 'trx-1'}, global: {stubs: {...modalStubs, ...stateFaceStubs}}});
        await flushPromises();
        expect(wrapper.text()).toContain('Payment failed');
        expect(wrapper.text()).not.toContain('Pay again');

        const retry = wrapper.findAll('button').find(b => b.text().includes('Try the payment again'));
        await retry.trigger('click');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledWith('/client/v1/transaction/payment/trx-1', null);
        expect(wrapper.find(`a[href="${PAGE}2"]`).exists()).toBe(true);
        expect(wrapper.text()).not.toContain("isn't available in the app yet");
    });
});
