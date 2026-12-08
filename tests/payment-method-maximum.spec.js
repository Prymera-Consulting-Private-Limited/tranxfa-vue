import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {flushPromises, mount} from "@vue/test-utils";
import {createPinia, setActivePinia} from "pinia";
import axios from "axios";
import {fixture} from "./fixtures.js";
import {installFakeEcho, makeTransactionPayload, modalStubs, stateFaceStubs} from "./helpers.js";
import {useCustomerStore} from "@/stores/customer.js";
import TransactionQuote from "@/models/transaction_quote.js";
import PaymentMethodOptions from "@/components/Transaction/PaymentMethodOptions.vue";
import PaymentMethodRefusalType from "@/enums/payment_method_refusal_type.js";
import {getMethodRefusal} from "@/composables/payment_method_utils.js";
import PaymentView from "@/views/Transfer/PaymentView.vue";
import PaymentCallbackView from "@/views/Transfer/PaymentCallbackView.vue";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), delete: vi.fn()}}));
vi.mock('@/router/index.js', () => ({default: {push: vi.fn(), currentRoute: {value: {fullPath: '/transfer/quote-1'}}}}));
vi.mock('@/components/CustomerLayout.vue', () => ({default: {name: 'CustomerLayout', template: '<div><slot /></div>'}}));

// SD-2301, the web half of SD-2300. From console 2026.12.2 each way to pay is
// held to its own maximum (SD-2264). A quote used to be held only to the widest
// maximum among its ways to pay, so a card capped at AUD 1,000 could be paid at
// AUD 15,000 because bank transfer allows that.
//
// The wizard's navigation machine calls useCustomerStore() at module scope, so
// a pinia must be active before the view is imported.
const pinia = createPinia();
setActivePinia(pinia);
const {default: IndexView} = await import("@/views/Transfer/IndexView.vue");

const RouterLink = {name: 'RouterLink', props: ['to'], template: '<a><slot /></a>'};

const MESSAGE = 'The most you can send paying by Debit Card is AUD 1,000.00. Please send no more than that, or choose another payment method.';

/**
 * The caps SD-2264 was raised for: card at AUD 1,000, Bank Transfer at
 * AUD 15,000. Laid over the quote captured for SD-1792 until a capture from a
 * staging installation that sets a maximum replaces it: its PayID entry stands
 * in for the card, and its Bank Transfer loses the fee rule's minimum and
 * multiple so that only the maximum is in play. The amounts on the quote are
 * as captured; the maximum is measured on local_amount alone.
 */
function savedQuote(localAmount) {
    const data = fixture('quote-saved-method-fees');
    data.local_amount = localAmount;
    data.payment_methods = data.payment_methods.map((method) => (method.code === 'PAY-ID'
        ? {...method, code: 'DEBIT-CARD', title: 'Debit Card', max_amount: '1000.00', max_amount_formatted: '1,000.00', max_amount_currency_prefixed: 'AUD 1,000.00'}
        : {...method, min_amount: null, amount_multiplier: null, max_amount: '15000.00', max_amount_formatted: '15,000.00', max_amount_currency_prefixed: 'AUD 15,000.00'}));
    return data;
}

const methodNamed = (quote, code) => quote.paymentMethods.find(m => m.code === code);

const maximumRefusal = () => ({response: {status: 412, data: {type: 'payment_method_maximum', message: MESSAGE, max_amount: '1000.00'}}});

describe('a way to pay\'s maximum on the saved quote', () => {
    it('is read as the API renders it', () => {
        const card = methodNamed(TransactionQuote.getInstance(savedQuote('1500.00')), 'DEBIT-CARD');

        expect(card.maxAmount).toBe('1000.00');
        expect(card.maxAmountCurrencyPrefixed).toBe('AUD 1,000.00');
    });

    it('is null where no maximum is set, and from a console before 2026.12.2', () => {
        for (const method of TransactionQuote.getInstance(fixture('quote-saved-method-fees')).paymentMethods) {
            expect(method.maxAmount).toBeNull();
            expect(method.maxAmountCurrencyPrefixed).toBeNull();
        }
    });
});

describe('a method\'s maximum, checked the way Confirm Quote checks it', () => {
    const method = ({minAmount = null, amountMultiplier = null, maxAmount = null}) => ({minAmount, amountMultiplier, maxAmount});

    it('refuses an amount above the maximum, and takes the maximum itself', () => {
        expect(getMethodRefusal(method({maxAmount: '1000.00'}), '1000.01')).toBe(PaymentMethodRefusalType.ABOVE_MAXIMUM);
        expect(getMethodRefusal(method({maxAmount: '1000.00'}), '1500.00')).toBe(PaymentMethodRefusalType.ABOVE_MAXIMUM);
        expect(getMethodRefusal(method({maxAmount: '1000.00'}), '1000.00')).toBeNull();
        expect(getMethodRefusal(method({maxAmount: '1000.00'}), '1000')).toBeNull();
        expect(getMethodRefusal(method({maxAmount: '1000.00'}), '999.99')).toBeNull();
    });

    it('compares whole cents, whatever the places on either side', () => {
        expect(getMethodRefusal(method({maxAmount: '1000'}), '1000.5')).toBe(PaymentMethodRefusalType.ABOVE_MAXIMUM);
        expect(getMethodRefusal(method({maxAmount: '0.3'}), '0.30')).toBeNull();
    });

    it('checks the minimum and the multiple first, as checkout does', () => {
        expect(getMethodRefusal(method({minAmount: '20.00', maxAmount: '10.00'}), '15.00')).toBe(PaymentMethodRefusalType.BELOW_MINIMUM);
        expect(getMethodRefusal(method({amountMultiplier: '5.00', maxAmount: '1000.00'}), '1001.00')).toBe(PaymentMethodRefusalType.NOT_A_MULTIPLE);
    });

    it('leaves no maximum, or one it cannot read, to checkout', () => {
        expect(getMethodRefusal(method({}), '1000000.00')).toBeNull();
        expect(getMethodRefusal({minAmount: null, amountMultiplier: null}, '1000000.00')).toBeNull();
        expect(getMethodRefusal(method({maxAmount: 'lots'}), '1500.00')).toBeNull();
    });
});

describe('the list of ways to pay', () => {
    it('greys out a method above its maximum, says what the maximum is, and will not choose it', async () => {
        const quote = TransactionQuote.getInstance(savedQuote('1500.00'));
        const card = methodNamed(quote, 'DEBIT-CARD');
        const wrapper = mount(PaymentMethodOptions, {props: {methods: quote.paymentMethods, refusals: {[card.id]: PaymentMethodRefusalType.ABOVE_MAXIMUM}}});

        const option = wrapper.findAll('[role="radio"]').find(o => o.text().includes('Debit Card'));
        expect(option.text()).toContain('Up to AUD 1,000.00');
        expect(option.attributes('aria-disabled')).toBe('true');

        await option.trigger('click');
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('does not mention a maximum the amount is within', () => {
        const quote = TransactionQuote.getInstance(savedQuote('1500.00'));
        const text = mount(PaymentMethodOptions, {props: {methods: quote.paymentMethods}}).text();

        expect(text).not.toContain('Up to');
    });
});

describe('the wizard', () => {
    const wizardStubs = {
        ...modalStubs,
        Progress: true,
        RecipientListing: true,
        RecipientCardShimmer: true,
        AddRecipientWizard: true,
        QuoteDisplay: true,
        Confirm: true,
        PaymentMethodOptions: true,
        CustomerAttributeForm: true,
        DocumentTypeItem: true,
        CategoryDescription: true,
        SpendOtpModal: true,
        TermsModal: true,
        TopUpFlow: true,
        VSelect: true,
        HeldByAction: true,
        ReleaseHeldPayment: true,
        RouterLink,
    };

    async function mountWizard(payload) {
        const customerStore = useCustomerStore(pinia);
        customerStore.isLoaded = true;
        customerStore.customer.data = {
            addressInformationRequired: () => false,
            pendingDocuments: [],
            isBlockedForSending: false,
        };
        axios.get.mockResolvedValue({data: payload});
        const wrapper = mount(IndexView, {
            props: {id: payload.id},
            global: {plugins: [pinia], stubs: wizardStubs},
        });
        await flushPromises();
        return wrapper;
    }

    const newTransferLink = (wrapper) => wrapper.findAllComponents(RouterLink).find(link => link.text() === 'Start a new transfer');

    beforeEach(() => {
        vi.clearAllMocks();
        installFakeEcho();
    });

    it('greys out the card at AUD 1,500 and leaves Bank Transfer to be chosen', async () => {
        const wrapper = await mountWizard(savedQuote('1500.00'));
        const card = methodNamed(wrapper.vm.quote.data, 'DEBIT-CARD');

        expect(wrapper.vm.methodRefusals).toEqual({[card.id]: PaymentMethodRefusalType.ABOVE_MAXIMUM});
    });

    it('offers the card at exactly AUD 1,000', async () => {
        const wrapper = await mountWizard(savedQuote('1000.00'));

        expect(wrapper.vm.methodRefusals).toEqual({});
    });

    it('never chooses a way to pay above its maximum for the customer', async () => {
        const above = savedQuote('1500.00');
        above.payment_methods = above.payment_methods.filter(m => m.code === 'DEBIT-CARD');
        expect((await mountWizard(above)).vm.paymentMethod).toBeNull();

        const within = savedQuote('1000.00');
        within.payment_methods = within.payment_methods.filter(m => m.code === 'DEBIT-CARD');
        expect((await mountWizard(within)).vm.paymentMethod?.code).toBe('DEBIT-CARD');
    });

    // The quote can be older than the cap: an operator can lower a maximum
    // after the quote was read, and then checkout is the first to say so.
    it('shows checkout\'s refusal, greys the card out and offers the rest and a new transfer', async () => {
        const wrapper = await mountWizard(savedQuote('900.00'));
        const card = methodNamed(wrapper.vm.quote.data, 'DEBIT-CARD');
        wrapper.vm.purpose = {id: 'purpose-1', title: 'Family support'};
        wrapper.vm.paymentMethod = card;
        wrapper.vm.isStepProcessing = true;
        await flushPromises();
        expect(newTransferLink(wrapper)).toBeUndefined();

        axios.post.mockRejectedValue(maximumRefusal());
        await wrapper.vm.confirmQuote();
        await flushPromises();

        expect(wrapper.vm.isStepProcessing).toBe(false);
        expect(wrapper.text()).toContain(MESSAGE);
        expect(wrapper.vm.paymentMethod).toBeNull();
        expect(wrapper.vm.methodRefusals).toEqual({[card.id]: PaymentMethodRefusalType.ABOVE_MAXIMUM});
        expect(newTransferLink(wrapper).props('to')).toEqual({name: 'dashboard'});
    });

    it('drops the new-transfer link once another way to pay is confirmed', async () => {
        const wrapper = await mountWizard(savedQuote('900.00'));
        wrapper.vm.purpose = {id: 'purpose-1', title: 'Family support'};
        wrapper.vm.paymentMethod = methodNamed(wrapper.vm.quote.data, 'DEBIT-CARD');
        axios.post.mockRejectedValue(maximumRefusal());
        await wrapper.vm.confirmQuote();
        await flushPromises();

        wrapper.vm.paymentMethod = methodNamed(wrapper.vm.quote.data, 'BANK-TRANSFER');
        axios.post.mockRejectedValue({response: {status: 412, data: {type: 'duplicate_transaction', message: 'You have just sent this transfer.'}}});
        await wrapper.vm.confirmQuote();
        await flushPromises();

        expect(newTransferLink(wrapper)).toBeUndefined();
    });

    it('offers no new transfer for the other refusals of a way to pay', async () => {
        const wrapper = await mountWizard(savedQuote('900.00'));
        wrapper.vm.purpose = {id: 'purpose-1', title: 'Family support'};
        wrapper.vm.paymentMethod = methodNamed(wrapper.vm.quote.data, 'DEBIT-CARD');
        axios.post.mockRejectedValue({response: {status: 412, data: {type: 'payment_method_unavailable', message: 'This payment method is not available.'}}});
        await wrapper.vm.confirmQuote();
        await flushPromises();

        expect(newTransferLink(wrapper)).toBeUndefined();
    });
});

// Trying the payment again on a transfer made before the cap was set, or
// lowered. The refusal comes before the current payment is touched, and the
// way to pay cannot change on a transfer.
describe('paying again above the maximum', () => {
    const providerStubs = {ManualPayment: true, PagaPayment: true, Monoova: true, Volume: true, Apaylo: true, Pay360: true, PayCross: true, Fincode: true, CinetPay: true, BelmoneyCard: true, CheckoutCom: true, WalletPayment: true};

    async function mountPaymentView(stateCode) {
        axios.get.mockResolvedValue({data: makeTransactionPayload({providerCode: 'FINCODE', stateCode})});
        const wrapper = mount(PaymentView, {props: {id: 'trx-1'}, global: {stubs: {...modalStubs, ...providerStubs, RouterLink}}});
        await flushPromises();
        return wrapper;
    }

    const newTransferLink = (wrapper) => wrapper.findAllComponents(RouterLink).find(link => link.text() === 'Start a new transfer');

    beforeEach(() => {
        vi.clearAllMocks();
        installFakeEcho();
    });

    it('shows the message, takes Pay again away and offers a new transfer', async () => {
        const wrapper = await mountPaymentView('CANCELLED');
        expect(wrapper.text()).toContain('Pay again');
        expect(newTransferLink(wrapper)).toBeUndefined();

        axios.post.mockRejectedValue(maximumRefusal());
        await wrapper.vm.retryPayment();
        await flushPromises();

        expect(wrapper.text()).toContain(MESSAGE);
        expect(wrapper.text()).not.toContain('Pay again');
        expect(newTransferLink(wrapper).props('to')).toEqual({name: 'dashboard'});
    });

    it('does not count the refusal as an attempt', async () => {
        const wrapper = await mountPaymentView('FAILED');

        axios.post.mockRejectedValue(maximumRefusal());
        await wrapper.vm.retryPayment();
        await flushPromises();
        expect(wrapper.vm.paymentAttempt).toBe(1);

        // Any other refusal the server gives does.
        axios.post.mockRejectedValue({response: {status: 412, data: {type: 'active_transfer_disable_rule', message: 'Payments are paused.'}}});
        await wrapper.vm.retryPayment();
        await flushPromises();
        expect(wrapper.vm.paymentAttempt).toBe(2);
        expect(newTransferLink(wrapper)).toBeUndefined();
    });
});

describe('trying the payment again after coming back from the provider', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        installFakeEcho();
        vi.spyOn(globalThis, 'setInterval').mockReturnValue(1);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('offers a new transfer in place of trying again', async () => {
        axios.get.mockResolvedValue({data: makeTransactionPayload({stateCode: 'FAILED'})});
        const wrapper = mount(PaymentCallbackView, {props: {id: 'trx-1'}, global: {stubs: {...modalStubs, ...stateFaceStubs, RouterLink}}});
        await flushPromises();

        axios.post.mockRejectedValue(maximumRefusal());
        await wrapper.find('button').trigger('click');
        await flushPromises();

        expect(wrapper.text()).toContain(MESSAGE);
        expect(wrapper.text()).not.toContain('Try the payment again');
        const link = wrapper.findAllComponents(RouterLink).find(l => l.text() === 'Start a new transfer');
        expect(link.props('to')).toEqual({name: 'dashboard'});
    });
});
