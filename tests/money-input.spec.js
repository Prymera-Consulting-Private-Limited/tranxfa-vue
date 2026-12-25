import {describe, expect, it} from "vitest";
import {flushPromises, mount} from "@vue/test-utils";
import MoneyInput from "@/components/MoneyInput.vue";

const aud = {code: 'AUD', iconUnicode: '$', decimalPlaces: 2};
const jpy = {code: 'JPY', iconUnicode: '¥', decimalPlaces: 0};
const country = {id: 'au', iso2Alpha: 'AU', commonName: 'Australia'};

function mountInput(amount = 100, currency = aud) {
    return mount(MoneyInput, {
        props: {country, currency: {...currency, id: currency.code}, options: [], amount, inputId: 'amount', errors: []},
        global: {stubs: {Menu: true, MenuButton: true, MenuItems: true, MenuItem: true, FlagIcon: true}},
    });
}

const field = wrapper => wrapper.get('#amount');
const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;

/** One keystroke at a time, the way a person types. */
async function type(wrapper, text) {
    await field(wrapper).trigger('focus');
    for (let i = 1; i <= text.length; i++) {
        setter.call(field(wrapper).element, text.slice(0, i));
        await field(wrapper).trigger('input');
    }
    await flushPromises();
}

describe('typing an amount', () => {
    it('means what it says: 200 is two hundred', async () => {
        const wrapper = mountInput(100);
        await type(wrapper, '200');

        expect(field(wrapper).element.value).toBe('200');
        expect(wrapper.emitted('update:amount').at(-1)).toEqual([200]);
    });

    it('groups thousands as they are typed and keeps two decimals', async () => {
        const wrapper = mountInput(0);
        await type(wrapper, '1234.567');

        expect(field(wrapper).element.value).toBe('1,234.56');
        expect(wrapper.emitted('update:amount').at(-1)).toEqual([1234.56]);
    });

    it('drops anything that is not a digit or one decimal point', async () => {
        const wrapper = mountInput(0);
        setter.call(field(wrapper).element, '1a2.3.4');
        await field(wrapper).trigger('input');

        expect(field(wrapper).element.value).toBe('12.34');
    });

    it('takes no decimals for a currency that has none', async () => {
        const wrapper = mountInput(0, jpy);
        await type(wrapper, '1500.9');

        expect(field(wrapper).element.value).toBe('1,500');
        expect(wrapper.emitted('update:amount').at(-1)).toEqual([1500]);
    });

    it('settles into the full format when the field is left', async () => {
        const wrapper = mountInput(0);
        await type(wrapper, '200');
        await field(wrapper).trigger('blur');

        expect(field(wrapper).element.value).toBe('200.00');
    });

    it('emits nothing for an empty or half-typed value', async () => {
        const wrapper = mountInput(100);
        await type(wrapper, '.');
        expect(wrapper.emitted('update:amount')).toBeUndefined();
    });
});

// This is the bug a client hit on one brand's production (Calculator-Issue, 22 Sep
// 2026): the field was bound to the parent's amount through v-model with a
// no-op setter, so any re-render wrote the parent's stale amount back over
// what was being typed. On screen that showed as the send and receive amounts
// no longer agreeing with each other - once by a full order of magnitude,
// because the flip happened after the customer had typed a much bigger number
// and cut it back down before the requote for it returned.
describe('the field is not overwritten while the customer types', () => {
    it('keeps the typed text through a re-render', async () => {
        const wrapper = mountInput(0.5);
        await type(wrapper, '123.45');

        await wrapper.setProps({errors: ['too much']});
        await wrapper.setProps({errors: []});

        expect(field(wrapper).element.value).toBe('123.45');
    });

    it('keeps the typed text when the parent echoes the same number', async () => {
        const wrapper = mountInput(0.5);
        await type(wrapper, '123.45');

        const emittedWhileTyping = wrapper.emitted('update:amount').length;
        await wrapper.setProps({amount: 123.45});

        expect(field(wrapper).element.value).toBe('123.45');
        expect(wrapper.emitted('update:amount').at(-1)).toEqual([123.45]);
        expect(wrapper.emitted('update:amount'), 'the parent echo became a new emit').toHaveLength(emittedWhileTyping);
    });

    it('does not snap a typed 50 back to a quote that was still priced for 500.02', async () => {
        const wrapper = mountInput(50);
        await type(wrapper, '500.02');

        // The debounced re-quote for 500.02 has not resolved yet - the parent's
        // amount is still the last confirmed figure, 50. The customer has
        // already cut the number back down to 50 by the time it does.
        await wrapper.setProps({amount: 50});
        await type(wrapper, '50');

        expect(field(wrapper).element.value).toBe('50');
    });

    it('takes a different number from the parent, such as a clamped maximum', async () => {
        const wrapper = mountInput(0.5);
        await type(wrapper, '999999999');

        await wrapper.setProps({amount: 15000});

        expect(field(wrapper).element.value).toBe('15,000.00');
    });

    // Emptying the field is the middle of typing another amount: filled in
    // again, the next digit would land on the end of the parent's figure.
    it('leaves an emptied field empty until the customer has left it', async () => {
        const wrapper = mountInput(100);
        await type(wrapper, '2');
        await field(wrapper).setValue('');

        await wrapper.setProps({amount: 2});
        expect(field(wrapper).element.value).toBe('');

        await field(wrapper).trigger('blur');
        await wrapper.setProps({amount: 300});
        expect(field(wrapper).element.value).toBe('300.00');
    });

    // Whoever refused the empty field is told that it has an amount again.
    it('reports an amount put back after the field was emptied, though it is the same one', async () => {
        const wrapper = mountInput(100);
        await field(wrapper).trigger('focus');
        await field(wrapper).setValue('');
        expect(wrapper.emitted('update:amount')).toBeUndefined();

        await field(wrapper).setValue('100');
        expect(wrapper.emitted('update:amount')).toEqual([[100]]);
    });

    it('shows the parent amount when nobody is typing', async () => {
        const wrapper = mountInput(100);
        await wrapper.setProps({amount: 2500});

        expect(field(wrapper).element.value).toBe('2,500.00');
        expect(wrapper.emitted('update:amount')).toBeUndefined();
    });
});

// Calculator.vue re-quotes from this on Enter-key submission, which never
// fires blur.
describe('pendingAmount', () => {
    it('is null until the field differs from the parent amount', async () => {
        const wrapper = mountInput(100);
        expect(wrapper.vm.pendingAmount()).toBeNull();
    });

    // Taken for typing, the figure on one side would be priced in place of the
    // one the customer typed, or emptied, on the other.
    it.each([
        ['as text', '100.00', aud],
        ['with more decimals than the field shows', 100.004, aud],
        ['with decimals its currency does not have', 100.4, jpy],
    ])('is null for a parent amount that comes %s, when nobody has typed', async (_, amount, currency) => {
        expect(mountInput(amount, currency).vm.pendingAmount()).toBeNull();
    });

    it('reports the typed value while it has not reached the parent yet', async () => {
        const wrapper = mountInput(100);
        await type(wrapper, '250');

        // update:amount already fired for 250, but the parent prop (amount)
        // has not been echoed back yet - the same gap saveQuote() re-quotes.
        expect(wrapper.vm.pendingAmount()).toBe(250);
    });

    it('is null again once the parent catches up', async () => {
        const wrapper = mountInput(100);
        await type(wrapper, '250');
        await wrapper.setProps({amount: 250});

        expect(wrapper.vm.pendingAmount()).toBeNull();
    });
});

describe('readonly', () => {
    it('is off unless asked for, and never disables the field, which would lose the focus', async () => {
        const wrapper = mountInput(100);
        expect(field(wrapper).attributes('readonly')).toBeUndefined();

        await wrapper.setProps({readonly: true});
        expect(field(wrapper).attributes('readonly')).toBeDefined();
        expect(field(wrapper).attributes('disabled')).toBeUndefined();
    });
});

describe('the error message', () => {
    it('is tied to the field for assistive tech', async () => {
        const wrapper = mountInput(100);
        await wrapper.setProps({errors: ['The maximum you can send is AUD 15,000.00.']});

        expect(field(wrapper).attributes('aria-invalid')).toBe('true');
        expect(field(wrapper).attributes('aria-describedby')).toBe('amount-error');
        expect(wrapper.get('#amount-error').text()).toContain('maximum');
    });
});
