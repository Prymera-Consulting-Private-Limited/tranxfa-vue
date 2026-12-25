import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {flushPromises, mount} from "@vue/test-utils";
import {createPinia, setActivePinia} from "pinia";
import axios from "axios";
import {useCustomerStore} from "@/stores/customer.js";
import Customer from "@/models/customer.js";
import Recipient from "@/models/recipient.js";
import en from "@/locales/en.json";
import {fixture, fixtureError, fixtureResponse} from "./fixtures.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn()}}));
vi.mock('@/router/index.js', () => ({default: {push: vi.fn()}}));

const pinia = createPinia();
setActivePinia(pinia);
const {default: Calculator} = await import("@/components/Calculator.vue");
const router = (await import("@/router/index.js")).default;

/**
 * MoneyInput is deliberately NOT stubbed.
 *
 * It used to be, and the stub emitted update:amount on demand - which modelled a
 * component that reports every keystroke. The real one only did so on blur, so a
 * debounce was written, tested and merged against behaviour that did not exist.
 * These tests type into the real field for that reason.
 */
const stubs = {
    MoneyInputShimmer: true,
    Spinner: true,
    Listbox: true,
    ListboxButton: true,
    ListboxLabel: true,
    ListboxOptions: true,
    ListboxOption: true,
    RouterLink: {name: 'RouterLink', template: '<a><slot /></a>'},
};

function loadCustomer() {
    const store = useCustomerStore(pinia);
    store.isLoaded = true;
    store.customer.data = Customer.getInstance(fixture('profile-05-onboarded'));

    return store;
}

async function mountCalculator(quoteFixture = 'quote-send-100', props = {}) {
    axios.get.mockResolvedValue(fixtureResponse(quoteFixture));
    const wrapper = mount(Calculator, {props, global: {plugins: [pinia], stubs}});
    await flushPromises();

    return wrapper;
}

/**
 * The errors the calculator handed to one of the money fields.
 *
 * Read from the prop rather than the rendered markup: that is the contract
 * between these two components, and it does not move when the error styling
 * does.
 */
const errorsOn = (wrapper, id) => {
    const field = wrapper.findAllComponents({name: 'MoneyInput'})
        .find(c => c.props('inputId') === id);

    return field ? field.props('errors') : [];
};

/** The real <input> behind one of the money fields. */
const amountField = (wrapper, id) => wrapper.get(`#${id}`);

/**
 * Type a value into a real amount field, one keystroke at a time.
 *
 * Sets the value through the native setter and dispatches `input`, which is what
 * MoneyInput's own handler listens to - the same path a person's typing takes.
 * Nothing here reaches for update:amount directly, so a component that stopped
 * emitting while typing would fail these rather than pass them.
 */
async function type(field, value, {perKeystrokeMs = 40} = {}) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    for (let i = 1; i <= value.length; i++) {
        setter.call(field.element, value.slice(0, i));
        await field.trigger('input');
        await vi.advanceTimersByTimeAsync(perKeystrokeMs);
    }
}

/**
 * Type, then let the debounce elapse and the request settle.
 *
 * The field is a plain typed number now, not a reversed till-style mask: the
 * keystrokes passed here are the amount, digit for digit.
 */
async function typeAmount(wrapper, id, keystrokes) {
    await type(amountField(wrapper, id), keystrokes);
    await vi.advanceTimersByTimeAsync(300);
    await flushPromises();
}

/** Get Quote's answer to these params: the amount asked for, on the side asked for. */
function quoteFor(params) {
    const data = fixture('quote-send-100');
    data.amount_type = params.amount_type;
    data.amount = String(params.amount);
    data[params.amount_type === 'send' ? 'local_amount' : 'foreign_amount'] = params.amount;

    return {status: 200, data};
}

const answerAsAsked = () => axios.get.mockImplementation(async (url, config) => quoteFor(config.params));

const refusal = (status, data) => Object.assign(new Error('refused'), {response: {status, data}});

/** A Get Quote that is out until the test settles it, and rejects on abort as axios does. */
function holdTheNextQuote() {
    const held = {};
    axios.get.mockImplementationOnce((url, config) => new Promise((resolve, reject) => {
        config.signal.addEventListener('abort', () => reject(
            Object.assign(new Error('canceled'), {name: 'CanceledError', code: 'ERR_CANCELED'}),
        ));
        held.answer = () => resolve(quoteFor(config.params));
    }));

    return held;
}

async function submit(wrapper) {
    await wrapper.get('form').trigger('submit');
    await flushPromises();
}

const sendButton = (wrapper) => wrapper.get('button[type="submit"]');

/** The amount and side the last Get Quote asked for. */
const lastAsked = () => {
    const {amount_type: amountType, amount} = axios.get.mock.calls.at(-1)[1].params;

    return [amountType, amount];
};

describe('Calculator', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        loadCustomer();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('quotes on mount and renders both money inputs', async () => {
        const wrapper = await mountCalculator();

        expect(axios.get).toHaveBeenCalledWith('/client/v1/quote', expect.anything());
        expect(wrapper.find('#send-money-input').exists()).toBe(true);
        expect(wrapper.find('#receive-money-input').exists()).toBe(true);
    });

    // The backend restates every field on each quote, and the Calculator copies
    // the response back into its own query. Computing the other side locally is
    // exactly what this avoids.
    it('re-quotes with amount_type=send when the send field changes', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        await typeAmount(wrapper, 'send-money-input', '250');

        const params = axios.get.mock.calls.at(-1)[1].params;
        expect(params.amount_type).toBe('send');
        expect(params.amount).toBe(250);
    });

    it('re-quotes with amount_type=receive when the payout field changes', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        await typeAmount(wrapper, 'receive-money-input', '900');

        const params = axios.get.mock.calls.at(-1)[1].params;
        expect(params.amount_type).toBe('receive');
        expect(params.amount).toBe(900);
    });

    // An over-limit amount is a 200 carrying alerts, not an error response.
    // Treating it as a failure would blank the quote the customer is reading.
    it('shows an over-limit alert against the send field, from a 200', async () => {
        const wrapper = await mountCalculator('quote-alert-max-amount');

        expect(errorsOn(wrapper, 'send-money-input')[0]).toMatch(/maximum/i);
        expect(errorsOn(wrapper, 'receive-money-input')).toEqual([]);
    });

    it('clears stale alerts on the next successful quote', async () => {
        const wrapper = await mountCalculator('quote-alert-max-amount');
        expect(errorsOn(wrapper, 'send-money-input')).toHaveLength(1);

        axios.get.mockResolvedValue(fixtureResponse('quote-send-100'));
        await typeAmount(wrapper, 'send-money-input', '100');

        expect(errorsOn(wrapper, 'send-money-input')).toEqual([]);
    });

    describe('422 validation', () => {
        // Which field an amount error belongs to depends on which side the
        // customer typed in - the API does not say.
        it('attributes an amount error to the send field after a send edit', async () => {
            const wrapper = await mountCalculator();
            axios.get.mockRejectedValue(
                Object.assign(new Error('bad'), {
                    response: {status: 422, data: {errors: {amount: ['Too small.']}}},
                }),
            );

            await typeAmount(wrapper, 'send-money-input', '1');

            expect(errorsOn(wrapper, 'send-money-input')).toEqual(['Too small.']);
            expect(errorsOn(wrapper, 'receive-money-input')).toEqual([]);
        });

        it('attributes the same error to the payout field after a receive edit', async () => {
            const wrapper = await mountCalculator();
            axios.get.mockRejectedValue(
                Object.assign(new Error('bad'), {
                    response: {status: 422, data: {errors: {amount: ['Too small.']}}},
                }),
            );

            await typeAmount(wrapper, 'receive-money-input', '1');

            expect(errorsOn(wrapper, 'receive-money-input')).toEqual(['Too small.']);
            expect(errorsOn(wrapper, 'send-money-input')).toEqual([]);
        });
    });

    it('reports a rates outage instead of rendering a broken quote', async () => {
        axios.get.mockRejectedValue(
            Object.assign(new Error('down'), {
                response: {status: 503, data: {message: 'Rates are unavailable.'}},
            }),
        );
        const wrapper = mount(Calculator, {global: {plugins: [pinia], stubs}});
        await flushPromises();

        expect(wrapper.text()).toContain('Rates are unavailable.');
        expect(wrapper.find('[data-id="send-money-input"]').exists()).toBe(false);
    });

    describe('saving', () => {
        it('persists the quote and routes to the wizard', async () => {
            const wrapper = await mountCalculator();
            axios.post.mockResolvedValue(fixtureResponse('quote-saved'));

            await wrapper.get('form').trigger('submit');
            await flushPromises();

            expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.anything());
            expect(router.push).toHaveBeenCalledWith(
                expect.objectContaining({name: 'transferWizard'}),
            );
        });

        // payout_company_id is how the backend resolves CompanyPayoutChannel.
        // Omitting it answers 503 rather than a validation error, so it is worth
        // asserting the client actually sends it.
        it('sends payout_company_id with the saved quote', async () => {
            const wrapper = await mountCalculator();
            axios.post.mockResolvedValue(fixtureResponse('quote-saved'));

            await wrapper.get('form').trigger('submit');
            await flushPromises();

            const body = axios.post.mock.calls.at(-1)[1];
            expect(body).toHaveProperty('payout_company_id');
            expect(body.payout_company_id).toBeTruthy();
        });

        it('does not navigate when saving fails', async () => {
            const wrapper = await mountCalculator();
            axios.post.mockRejectedValue(fixtureError('error-401-profile', 401));

            await wrapper.get('form').trigger('submit');
            await flushPromises();

            expect(router.push).not.toHaveBeenCalled();
        });
    });

    it('replaces the send button with an explanation when sending is blocked', async () => {
        const store = loadCustomer();
        store.customer.data.isBlockedForSending = true;

        const wrapper = await mountCalculator();

        expect(wrapper.find('button[type="submit"]').exists()).toBe(false);
        expect(wrapper.text()).toMatch(/temporarily restricted/i);
    });
});

describe('Calculator quote debounce', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        loadCustomer();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    // The reason this exists: every character used to fire its own /quote, so
    // typing "1000" was four requests against a rate provider and three of them
    // were thrown away before anyone saw them.
    it('makes one request for a burst of typing, not one per character', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();
        await typeAmount(wrapper, 'send-money-input', '1000');

        expect(axios.get).toHaveBeenCalledTimes(1);
        expect(axios.get.mock.calls[0][1].params.amount).toBe(1000);
    });

    it('does not price until the typing stops', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        // type() already advances 40ms after the last keystroke, so the clock
        // stands at 40 of the 300 when it returns.
        await type(amountField(wrapper, 'send-money-input'), '250');

        await vi.advanceTimersByTimeAsync(250);          // 290 total - still waiting
        expect(axios.get).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(20);           // 310 total - past it
        await flushPromises();
        expect(axios.get).toHaveBeenCalledTimes(1);
    });

    // A shimmer in its place would take the caret from a customer who is in the
    // middle of a number.
    it('keeps the amount field mounted while typing', async () => {
        const wrapper = await mountCalculator();

        await type(amountField(wrapper, 'send-money-input'), '250');
        await flushPromises();

        expect(wrapper.findComponent({name: 'MoneyInput'}).exists()).toBe(true);
        expect(wrapper.findComponent({name: 'MoneyInputShimmer'}).exists()).toBe(false);
    });

    // A currency change is one deliberate act, not a stream. Waiting 300ms to
    // act on a dropdown is latency with nothing bought for it.
    it('prices a currency change immediately', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();
        const quote = fixture('quote-send-100');

        wrapper.getComponent({name: 'MoneyInput'}).vm.$emit('option:updated', {
            country: quote.payment_country, currency: quote.payment_currency,
        });
        await flushPromises();

        expect(axios.get).toHaveBeenCalledTimes(1);
    });

    // The keystroke would otherwise land after the selection, pricing against
    // the currency the customer has just moved away from.
    it('drops a pending keystroke when a currency is chosen', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();
        const quote = fixture('quote-send-100');
        const input = wrapper.getComponent({name: 'MoneyInput'});

        input.vm.$emit('update:amount', '250');
        await vi.advanceTimersByTimeAsync(100);
        input.vm.$emit('option:updated', {country: quote.payment_country, currency: quote.payment_currency});
        await flushPromises();
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();

        expect(axios.get, 'the cancelled keystroke must not fire afterwards').toHaveBeenCalledTimes(1);
    });

    // The fields stay mounted across a re-quote now, so a customer can keep
    // typing while a request is out and two can overlap. Whichever reply landed
    // second would win, and on this screen that is a rate and a total for an
    // amount they are no longer looking at. The overtaken one is aborted.
    it('abandons a quote that a newer one has overtaken', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        let settleOvertaken;
        const aborted = vi.fn();
        axios.get
            .mockImplementationOnce((url, config) => new Promise((resolve, reject) => {
                config?.signal?.addEventListener('abort', () => {
                    aborted();
                    reject(Object.assign(new Error('canceled'), {name: 'CanceledError', code: 'ERR_CANCELED'}));
                });
                settleOvertaken = () => resolve(fixtureResponse('quote-send-100'));
            }))
            .mockImplementationOnce(() => Promise.resolve(fixtureResponse('quote-send-100')));

        await typeAmount(wrapper, 'send-money-input', '100');
        await typeAmount(wrapper, 'send-money-input', '999');

        expect(aborted, 'the overtaken request was left running').toHaveBeenCalled();

        // Settling it afterwards must be a no-op rather than an error surfacing
        // for a quote nobody is waiting on.
        settleOvertaken();
        await flushPromises();
        expect(wrapper.text()).not.toContain('could not price');
    });

    it('cancels a pending request when the calculator goes away', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        await type(amountField(wrapper, 'send-money-input'), '250');
        wrapper.unmount();
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();

        expect(axios.get).not.toHaveBeenCalled();
    });
});

/**
 * Enter pressed, or the button clicked, before the debounce has priced what was
 * typed.
 *
 * The debounce once undid this without a test noticing: saving waited for the
 * timer to be set rather than for the price, and started the transfer for the
 * amount that was there before. So every test here types and submits inside the
 * 300ms, and reads the amount out of the request that starts the transfer.
 */
describe('Calculator submitted while an amount is still being typed', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        // Reset, not only cleared: a held quote that one test never asked for
        // would answer the next test's first request.
        axios.get.mockReset();
        loadCustomer();
        axios.post.mockResolvedValue(fixtureResponse('quote-saved'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        ['send', 'send-money-input', 250],
        ['receive', 'receive-money-input', 900],
    ])('starts the transfer for the amount just typed to %s', async (amountType, field, amount) => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();
        answerAsAsked();

        await type(amountField(wrapper, field), String(amount));
        await submit(wrapper);

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.objectContaining({
            amount_type: amountType, amount: String(amount),
        }));
        expect(router.push).toHaveBeenCalledWith(expect.objectContaining({name: 'transferWizard'}));

        // The keystroke's own timer has nothing left to price.
        await vi.advanceTimersByTimeAsync(300);
        expect(axios.get).toHaveBeenCalledTimes(1);
    });

    it('starts a transfer to a chosen recipient for the amount just typed', async () => {
        const recipient = Recipient.getInstance(fixture('recipient-detail'));
        const wrapper = await mountCalculator('quote-send-100', {recipient});
        answerAsAsked();

        await type(amountField(wrapper, 'send-money-input'), '250');
        await submit(wrapper);

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post).toHaveBeenCalledWith(`/client/v1/recipient/send-money/${recipient.id}`, expect.objectContaining({
            amount_type: 'send', amount: '250',
        }));
    });

    it('waits for the price, and takes no more typing while it does', async () => {
        const wrapper = await mountCalculator();
        const quote = holdTheNextQuote();

        await type(amountField(wrapper, 'send-money-input'), '250');
        await submit(wrapper);

        expect(axios.post, 'saved before the new price came back').not.toHaveBeenCalled();
        expect(amountField(wrapper, 'send-money-input').element.readOnly).toBe(true);
        expect(amountField(wrapper, 'receive-money-input').element.readOnly).toBe(true);

        quote.answer();
        await flushPromises();

        expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.objectContaining({amount: '250'}));
    });

    it('stays on the calculator when the amount is refused, ready to be corrected', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValue(refusal(422, {errors: {amount: ['Too small.']}}));

        await type(amountField(wrapper, 'send-money-input'), '1');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(errorsOn(wrapper, 'send-money-input')).toEqual(['Too small.']);
        expect(sendButton(wrapper).attributes('disabled')).toBeUndefined();
        expect(amountField(wrapper, 'send-money-input').element.readOnly).toBe(false);
    });

    // A limit is a 200, priced in place of the amount asked for. The customer
    // has not agreed to that figure until they press again with it on screen.
    it('shows a limit before starting a transfer for it', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockResolvedValue(fixtureResponse('quote-alert-max-amount'));

        await type(amountField(wrapper, 'send-money-input'), '99999');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(errorsOn(wrapper, 'send-money-input')[0]).toMatch(/maximum/i);
        expect(amountField(wrapper, 'send-money-input').element.value).toBe('15,000.00');

        await submit(wrapper);

        expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.objectContaining({amount: '15000.00'}));
    });

    it('starts nothing when the price cannot be had', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValue(refusal(503, {message: 'Rates are unavailable.'}));

        await type(amountField(wrapper, 'send-money-input'), '250');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(wrapper.text()).toContain('Rates are unavailable.');
    });

    it('starts nothing when the new price says transfers are off', async () => {
        const wrapper = await mountCalculator();
        const quote = {...fixture('quote-send-100'), transfer_disable_reason: 'Transfers are paused.'};
        axios.get.mockResolvedValue({status: 200, data: quote});

        await type(amountField(wrapper, 'send-money-input'), '250');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(wrapper.text()).toContain('Transfers are paused.');
    });

    // The console also refuses the corridor, which has no field here to be
    // shown beside. A press that does nothing and says nothing is a dead button.
    it('says so when the refusal is about neither amount', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValue(refusal(422, {errors: {payout_method_id: ['Invalid payout method.']}}));

        await type(amountField(wrapper, 'send-money-input'), '250');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(wrapper.text()).toContain('Invalid payout method.');
        expect(sendButton(wrapper).attributes('disabled')).toBeUndefined();
    });

    // The new currency's price overtakes the one the press was waiting for, and
    // the customer has not seen it yet.
    it('starts nothing when the currency is changed before the price is back', async () => {
        const wrapper = await mountCalculator();
        const {payment_country: country, payment_currency: currency} = fixture('quote-send-100');
        holdTheNextQuote();

        await type(amountField(wrapper, 'send-money-input'), '250');
        await submit(wrapper);
        answerAsAsked();
        wrapper.getComponent({name: 'MoneyInput'}).vm.$emit('option:updated', {country, currency});
        await flushPromises();

        expect(axios.post).not.toHaveBeenCalled();
        expect(wrapper.text()).not.toContain(en.calculator.weCouldNotPrice);
        expect(sendButton(wrapper).attributes('disabled')).toBeUndefined();
    });

    it('starts nothing when the customer leaves before the price is back', async () => {
        const wrapper = await mountCalculator();
        holdTheNextQuote();

        await type(amountField(wrapper, 'send-money-input'), '250');
        await submit(wrapper);
        wrapper.unmount();
        await flushPromises();

        expect(axios.post).not.toHaveBeenCalled();
        expect(router.push).not.toHaveBeenCalled();
    });

    // A refused amount stays in its field, still ahead of the quote, while the
    // customer tries the other side instead.
    it('goes by the side typed last when a refused amount is still in the other', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValue(refusal(422, {errors: {amount: ['Too small.']}}));
        await typeAmount(wrapper, 'send-money-input', '1');
        answerAsAsked();

        await type(amountField(wrapper, 'receive-money-input'), '900');
        await submit(wrapper);

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.objectContaining({
            amount_type: 'receive', amount: '900',
        }));
    });

    // Asked with no amount the console prices its own default, which nobody chose.
    it('goes by the amount that is left when the side typed last was emptied again', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValue(refusal(422, {errors: {amount: ['Too small.']}}));
        await typeAmount(wrapper, 'send-money-input', '1');

        const receive = amountField(wrapper, 'receive-money-input');
        await type(receive, '9');
        await receive.setValue('');
        // The same 1 was asked for while it was typed. Only the press counts.
        axios.get.mockClear();
        await submit(wrapper);

        expect(axios.get).toHaveBeenCalledTimes(1);
        expect(lastAsked()).toEqual(['send', 1]);
        expect(axios.post).not.toHaveBeenCalled();
    });

    // Emptying a field asks for no price, so the quote behind it is still for
    // the figure that was there. It was saved, for an amount no longer on screen.
    it.each([
        ['send', 'send-money-input', 'receive-money-input'],
        ['receive', 'receive-money-input', 'send-money-input'],
    ])('starts nothing while the %s field is empty, and asks for an amount there', async (_, emptied, other) => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        await amountField(wrapper, emptied).setValue('');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(axios.get, 'priced an amount nobody entered').not.toHaveBeenCalled();
        expect(errorsOn(wrapper, emptied)).toEqual([en.calculator.enterAnAmount]);
        expect(errorsOn(wrapper, other)).toEqual([]);
        expect(sendButton(wrapper).attributes('disabled')).toBeUndefined();
        expect(amountField(wrapper, emptied).element.readOnly).toBe(false);
    });

    it.each([
        ['send', 'send-money-input'],
        ['receive', 'receive-money-input'],
    ])('starts nothing for a %s amount of zero', async (_, field) => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        await type(amountField(wrapper, field), '0');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(axios.get).not.toHaveBeenCalled();
        expect(errorsOn(wrapper, field)).toEqual([en.calculator.enterAnAmount]);
    });

    it('starts nothing for zero after a pause either, whatever price came back for it', async () => {
        const wrapper = await mountCalculator();
        answerAsAsked();

        await typeAmount(wrapper, 'send-money-input', '0');
        await submit(wrapper);

        expect(axios.post).not.toHaveBeenCalled();
        expect(errorsOn(wrapper, 'send-money-input')).toEqual([en.calculator.enterAnAmount]);
    });

    it('goes by the amount typed when the customer emptied one field to fill in the other', async () => {
        const wrapper = await mountCalculator();
        answerAsAsked();

        await amountField(wrapper, 'send-money-input').setValue('');
        await type(amountField(wrapper, 'receive-money-input'), '900');
        await submit(wrapper);

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.objectContaining({
            amount_type: 'receive', amount: '900',
        }));
    });

    // Its timer would otherwise price the deleted digit: the message goes, and
    // the digit comes back into a field the customer has just been asked to fill.
    it('keeps asking after a digit typed and deleted just before the press', async () => {
        const wrapper = await mountCalculator();
        axios.get.mockClear();
        answerAsAsked();
        const field = amountField(wrapper, 'send-money-input');

        await type(field, '2');
        await field.setValue('');
        await submit(wrapper);
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();

        expect(axios.get).not.toHaveBeenCalled();
        expect(errorsOn(wrapper, 'send-money-input')).toEqual([en.calculator.enterAnAmount]);
        expect(field.element.value).toBe('');
    });

    it('takes the message away when the amount that was there is put back', async () => {
        const wrapper = await mountCalculator();
        answerAsAsked();
        const field = amountField(wrapper, 'send-money-input');

        await field.setValue('');
        await submit(wrapper);
        await field.setValue('100');
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();
        expect(errorsOn(wrapper, 'send-money-input')).toEqual([]);

        await submit(wrapper);
        expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.objectContaining({amount: '100'}));
    });
});

/**
 * A price that comes back after the customer has typed on.
 *
 * Only a newer request used to abandon the one before it, and the newer one
 * waits 300ms after the last keystroke. A reply landing inside that wait was
 * written over what had been typed, and the wait then ended by asking for the
 * old figure again. On a slow connection 250 became 2, and stayed 2.
 */
describe('Calculator when the price of an earlier amount comes back late', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        axios.get.mockReset();
        loadCustomer();
        axios.post.mockResolvedValue(fixtureResponse('quote-saved'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        ['send', 'send-money-input'],
        ['receive', 'receive-money-input'],
    ])('keeps what was typed since in the %s field, and prices that', async (side, id) => {
        const wrapper = await mountCalculator();
        const field = amountField(wrapper, id);
        const late = holdTheNextQuote();
        answerAsAsked();

        await field.trigger('focus');
        await typeAmount(wrapper, id, '2');
        expect(lastAsked()).toEqual([side, 2]);
        await type(field, '250');
        late.answer();
        await flushPromises();
        expect(field.element.value).toBe('250');

        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();
        expect(field.element.value).toBe('250');
        expect(lastAsked()).toEqual([side, 250]);

        await submit(wrapper);
        expect(axios.post).toHaveBeenCalledWith('/client/v1/quote', expect.objectContaining({
            amount_type: side, amount: '250',
        }));
    });

    // A browser ignores Enter while the button is disabled, so a button still
    // waiting for the abandoned price would make the press do nothing.
    it('lets the customer send as soon as they have typed on', async () => {
        const wrapper = await mountCalculator();
        holdTheNextQuote();
        await typeAmount(wrapper, 'send-money-input', '2');
        expect(sendButton(wrapper).attributes('disabled')).toBeDefined();

        await type(amountField(wrapper, 'send-money-input'), '25');

        expect(sendButton(wrapper).attributes('disabled')).toBeUndefined();
        expect(wrapper.text()).not.toContain(en.calculator.weCouldNotPrice);
    });

    it('still prices a currency chosen just before the typing', async () => {
        const wrapper = await mountCalculator();
        const {payment_country: country, payment_currency: currency} = fixture('quote-send-100');
        holdTheNextQuote();
        answerAsAsked();

        wrapper.getComponent({name: 'MoneyInput'}).vm.$emit('option:updated', {
            country, currency: {...currency, id: 'another-currency'},
        });
        await flushPromises();
        await typeAmount(wrapper, 'send-money-input', '250');

        expect(axios.get.mock.calls.at(-1)[1].params).toMatchObject({
            payment_currency_id: 'another-currency', amount_type: 'send', amount: 250,
        });
    });

    // Emptying the field is the middle of typing another amount. Filled in
    // again, the next digit lands on the end of the old figure.
    it('leaves a field alone that has been emptied since', async () => {
        const wrapper = await mountCalculator();
        const field = amountField(wrapper, 'send-money-input');
        const late = holdTheNextQuote();
        answerAsAsked();

        await field.trigger('focus');
        await typeAmount(wrapper, 'send-money-input', '2');
        await field.setValue('');
        late.answer();
        await flushPromises();
        expect(field.element.value).toBe('');

        await typeAmount(wrapper, 'send-money-input', '50');
        expect(field.element.value).toBe('50');
        expect(lastAsked()).toEqual(['send', 50]);
    });
});
