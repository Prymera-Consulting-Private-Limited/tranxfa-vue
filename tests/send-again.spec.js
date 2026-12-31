import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {flushPromises, mount} from "@vue/test-utils";
import {createPinia, setActivePinia} from "pinia";
import {readdirSync, readFileSync} from "node:fs";
import axios from "axios";
import {fixture} from "./fixtures.js";
import {installFakeEcho, modalStubs} from "./helpers.js";
import en from "@/locales/en.json";
import i18n from "@/i18n.js";
import {useCustomerStore} from "@/stores/customer.js";
import {useTransactionUtils} from "@/composables/transaction_utils.js";
import {PricingRefusal, pricingRefusal} from "@/composables/quote_utils.js";
import PayoutPartnerOptions from "@/components/Transaction/PayoutPartnerOptions.vue";
import Transaction from "@/models/transaction.js";
import Customer from "@/models/customer.js";
import TransactionState from "@/enums/transaction_state.js";
import PaymentState from "@/enums/payment_state.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), delete: vi.fn()}}));
vi.mock('@/router/index.js', () => ({default: {push: vi.fn(), replace: vi.fn(), currentRoute: {value: {fullPath: '/transfer/quote-1', query: {}}}}}));
vi.mock('@/components/CustomerLayout.vue', () => ({default: {name: 'CustomerLayout', template: '<div><slot /></div>'}}));

// SD-2460: Send again on a past transfer. The wizard's navigation machine
// calls useCustomerStore() at module scope, so a pinia is active before any
// view that reaches it is imported.
const pinia = createPinia();
setActivePinia(pinia);
const router = (await import('@/router/index.js')).default;
const {default: SendAgainView} = await import('@/views/Transaction/SendAgainView.vue');
const {default: ListItem} = await import('@/components/Transaction/ListItem.vue');
const {default: TransactionsView} = await import('@/views/Transaction/IndexView.vue');
const {default: ItemView} = await import('@/views/Transaction/ItemView.vue');
const {default: WizardView} = await import('@/views/Transfer/IndexView.vue');

/**
 * The fixtures, and what each stands for.
 *
 * transaction-detail is the captured past transfer: local_amount "100.00", sent
 * by TerraPay to Grace Hopper. transaction-repeat is what Repeat answers: the
 * captured saved quote on the same corridor, written by hand to Repeat's shape
 * (tests/fixtures/README.md). quote-send-100 is the captured Get Quote on that
 * corridor, whose require_payout_company_selection is false;
 * quote-send-100-partner-required is the same answer for a corridor that asks
 * the customer to choose, with a second partner added by hand.
 */
const transfer = () => fixture('transaction-detail');
const repeated = () => fixture('transaction-repeat');
const TERRAPAY = fixture('quote-send-100').payout_company;
const TEST_PARTNER = fixture('quote-send-100-partner-required').payout_companies[1];
const OTHER_PARTNER = {id: 'a2af2460-0000-4aad-a509-000000000005', code: 'OTHER_PARTNER', title: 'Other Partner'};

// The console's type as it is sent (EnsureNoPendingIdentityReview), written
// out rather than imported: the app's own constant is part of what is tested.
const COMPLIANCE_REVIEW_PENDING_TYPE = 'compliance_review_pending';

// The console's own words (lang/en/message.php), not placeholders (PM-009).
const UNDER_REVIEW = 'We are reviewing your account before you can send money. Please try again later, or contact support if you need help sooner.';
const LIMIT = 'You have reached your sending limit for this period. You cannot send more at the moment. Need a higher limit? please contact our customer support team.';
// Laravel's words for its numeric rule on the amount.
const NOT_A_NUMBER = 'The amount field must be a number.';

const refusal = (status, data) => Object.assign(new Error(`Request failed with status code ${status}`), {
    status,
    response: {status, data},
    isAxiosError: true,
});

/** A saved quote on the same corridor priced with another partner, as Send Money to Recipient answers. */
function repricedWith(partner, base = repeated()) {
    return {...base, id: `a2af2460-0000-4aad-a509-${partner.code === 'TERRA_PAY' ? '000000000003' : '000000000004'}`, payout_company: partner};
}

/**
 * The past transfer and Repeat's answer at a figure where the raw amount, its
 * renderings and the total with fees all part, so a re-price that sent any of
 * them but the raw amount is caught. At 100.00 with no fee they read alike.
 * The captured fixtures with these values changed by hand, nothing added:
 * amount and local_amount are the raw figure, local_amount_* its renderings,
 * base_fees 5.00, and sub_total and total the amount plus fees, as the console
 * adds them up (SharedExamples::quote()).
 */
const transferApart = () => ({...transfer(), local_amount: '1250.50', local_amount_formatted: '1,250.50', local_amount_currency_prefixed: 'AUD 1,250.50'});
const repeatedApart = (changes = {}) => ({
    ...repeated(),
    amount: '1250.50',
    local_amount: '1250.50',
    local_amount_formatted: '1,250.50',
    local_amount_currency_prefixed: 'AUD 1,250.50',
    base_fees: '5.00',
    base_fees_formatted: '5.00',
    base_fees_currency_prefixed: 'AUD 5.00',
    sub_total_amount_formatted: '1,255.50',
    sub_total_amount_currency_prefixed: 'AUD 1,255.50',
    total_amount_formatted: '1,255.50',
    total_amount_currency_prefixed: 'AUD 1,255.50',
    ...changes,
});

/**
 * The same two at an amount the recipient was to receive, again where the raw
 * figure and its rendering part: payout_amount is the raw figure on a
 * transfer, foreign_amount on a quote. No Repeat for a receive amount has been
 * captured, so this is the fixture with these values changed by hand. Its
 * amount is the raw receive figure with amount_type receive, as the captured
 * quote-receive-100 has them.
 */
const receivedApart = () => ({...transferApart(), payout_amount: '1813.20', payout_amount_formatted: '1,813.20', payout_amount_currency_prefixed: 'FJD 1,813.20'});
const repeatedToReceive = () => repeatedApart({
    amount_type: 'receive',
    amount: '1813.20',
    foreign_amount: '1813.20',
    foreign_amount_formatted: '1,813.20',
    foreign_amount_currency_prefixed: 'FJD 1,813.20',
});

// The console's words for a named partner whose rates stop short of the
// amount (AmountTooBigException), and for a recipient paid on another channel
// than the corridor named (validation.custom.quote_recipient.invalid).
const TOO_BIG = 'Amount is too big.';
const INVALID_RECIPIENT = 'Invalid recipient.';

const answer = async (value, ...args) => {
    const resolved = typeof value === 'function' ? value(...args) : value;
    if (resolved instanceof Error) {
        throw resolved;
    }
    if (resolved === undefined) {
        throw new Error('this request was not expected');
    }

    return {status: 200, data: resolved};
};

/**
 * The endpoints Send again calls, by url. Each is a payload, an error to
 * reject with, or a function of the request.
 */
function api({detail = transfer(), repeat = repeated(), quote = fixture('quote-send-100'), sendMoney, saveQuote} = {}) {
    axios.get.mockImplementation((url, config) => {
        if (url.startsWith('/client/v1/transaction/')) return answer(detail, url);
        if (url === '/client/v1/quote') return answer(quote, config);
        return Promise.reject(new Error(`unexpected GET ${url}`));
    });
    axios.post.mockImplementation((url, body) => {
        if (url.startsWith('/client/v1/transaction/repeat/')) return answer(repeat, body);
        if (url.startsWith('/client/v1/recipient/send-money/')) return answer(sendMoney, body, url);
        if (url === '/client/v1/quote') return answer(saveQuote, body);
        return Promise.reject(new Error(`unexpected POST ${url}`));
    });
}

const posts = (prefix) => axios.post.mock.calls.filter(([url]) => url.startsWith(prefix));
const repeatCalls = () => posts('/client/v1/transaction/repeat/');
const sendMoneyCalls = () => posts('/client/v1/recipient/send-money/');
const saveQuoteCalls = () => axios.post.mock.calls.filter(([url]) => url === '/client/v1/quote');
const quoteGets = () => axios.get.mock.calls.filter(([url]) => url === '/client/v1/quote');

const RouterLink = {name: 'RouterLink', props: ['to'], template: '<a><slot /></a>'};

async function mountSendAgain() {
    const wrapper = mount(SendAgainView, {
        props: {id: transfer().id},
        global: {stubs: {...modalStubs, RouterLink}},
    });
    await flushPromises();

    return wrapper;
}

/**
 * Type into the real amount field, as calculator.spec.js does: the native
 * setter and an input event, the path a person's typing takes.
 */
async function type(wrapper, value) {
    const field = wrapper.get('#send-again-amount');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(field.element, value);
    await field.trigger('input');
}

async function getTodaysQuote(wrapper) {
    await wrapper.get('form').trigger('submit');
    await flushPromises();
}

const amountField = (wrapper) => wrapper.findAllComponents({name: 'MoneyInput'})
    .find(c => c.props('inputId') === 'send-again-amount');
const amountErrors = (wrapper) => amountField(wrapper)?.props('errors') ?? [];
const amountLabel = (wrapper) => wrapper.get('label[for="send-again-amount"]').text();

// The page has one radio group at a time: which amount on the form, and the
// payout partner beside the quote that replaces it.
const radios = (wrapper) => wrapper.findAll('[role="radio"]');
const checkedRadio = (wrapper) => radios(wrapper).find(r => r.attributes('aria-checked') === 'true')?.text();
const checkedPartner = checkedRadio;
const radioFor = (wrapper, partner) => radios(wrapper).find(r => r.text() === partner.title);
const checkedAmountType = checkedRadio;
const chooseSend = (wrapper) => radios(wrapper).find(r => r.text() === en.transfer.sendAgain.whatYouSend).trigger('click');
const chooseReceive = (wrapper) => radios(wrapper).find(r => r.text() === en.transfer.sendAgain.whatTheyReceive).trigger('click');

const linksTo = (wrapper, name) => wrapper.findAllComponents(RouterLink).filter(link => link.props('to')?.name === name);

const continueButton = (wrapper) => wrapper.findAll('button').find(b => b.text().includes(en.transfer.sendAgain.continue));

async function changeAmount(wrapper) {
    await wrapper.findAll('button').find(b => b.text() === en.transfer.sendAgain.changeAmount).trigger('click');
    await flushPromises();
}

// The picker's line for a partner the console did not price, and the line for
// an old partner no longer offered, read from the catalogue: their words are
// pinned once, in 'the two sentences ruled', and the screens follow them.
const notThrough = (requested, partner) => i18n.global.t('transfer.payoutPartner.amountCannotGoThrough', {requested: requested.title, partner: partner.title});
const NOT_THROUGH = en.transfer.payoutPartner.amountCannotGoThrough.split('{requested}')[0].trim();
const previousPartnerGone = (partner) => i18n.global.t('transfer.sendAgain.previousPartnerGone', {partner: partner.title});

// Each line is read from the line itself, not the page around it: the radios
// print every partner's name, so the page would hold the names whatever the
// line said. A sentence built from the catalogue follows a rewording that
// names no partner, so the names are checked too.
//
// The line is about a quote, which is not a transfer until it is paid, and
// this page opens on transfers never paid or cancelled. So it says who the
// quote is with, never that anyone will pay the money out.
function expectNotThrough(wrapper, requested, partner) {
    const line = wrapper.findComponent(PayoutPartnerOptions).find('[role="status"]');

    expect(line.text()).toBe(notThrough(requested, partner));
    expect(line.text()).toContain(requested.title);
    expect(line.text()).toContain(partner.title);
    expect(line.text()).not.toMatch(/\b(will pay|pays? it out|paid)\b/i);
}

const previousPartnerLine = (wrapper, partner) => wrapper.findAll('p').find(p => p.text() === previousPartnerGone(partner));

beforeEach(() => {
    vi.clearAllMocks();
});

// Send again opens on a transfer never paid, or since cancelled. The words
// before these said a partner had paid out or would, which is false there, so
// these two were ruled word for word. A list of banned words cannot judge a
// new wording true, so any rewording fails here and goes back for a ruling.
describe('Send again: the two sentences ruled true of a transfer never paid', () => {
    it.each([
        ['transfer.sendAgain.previousPartnerGone', '{partner}, the payout partner on your earlier transfer, no longer pays out this way.'],
        ['transfer.payoutPartner.amountCannotGoThrough', 'This amount can\'t go through {requested}, so your quote is with {partner}.'],
    ])('%s reads as ruled', (key, ruled) => {
        expect(key.split('.').reduce((node, part) => node?.[part], en)).toBe(ruled);
    });
});

describe('repeat() in transaction_utils', () => {
    it('posts Repeat Transaction for the transfer, with amount_type and amount and nothing else', async () => {
        axios.post.mockResolvedValue({data: repeated()});

        await useTransactionUtils().repeat('trx-1', {amount_type: 'send', amount: '100.00', payout_company_id: 'not-taken'});

        expect(axios.post).toHaveBeenCalledWith('/client/v1/transaction/repeat/trx-1', {amount_type: 'send', amount: '100.00'});
    });
});

describe('what a refused pricing POST means', () => {
    it.each([
        [412, {type: 'more_authentication_required', message: 'x'}, PricingRefusal.MFA_REQUIRED],
        [412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: UNDER_REVIEW}, PricingRefusal.COMPLIANCE_REVIEW],
        // Only the two types named above mean anything here: a 412 read as MFA
        // for being "not compliance" would leave the page waiting on a
        // redirect the interceptor never makes.
        [412, {type: 'missing_recipient', message: 'Recipient is not selected for this quote.'}, PricingRefusal.OTHER],
        [422, {message: LIMIT, errors: {send_amount: [LIMIT]}}, PricingRefusal.AMOUNT],
        [422, {message: 'The amount field must be greater than 0.', errors: {amount: ['The amount field must be greater than 0.']}}, PricingRefusal.AMOUNT],
        [422, {message: 'Invalid target country.', errors: {payout_country_id: ['Invalid target country.']}}, PricingRefusal.CORRIDOR],
        [422, {message: 'Invalid target currency.', errors: {payout_currency_id: ['Invalid target currency.']}}, PricingRefusal.CORRIDOR],
        [422, {message: 'Invalid payout method.', errors: {payout_method_id: ['Invalid payout method.']}}, PricingRefusal.CORRIDOR],
        [422, {message: 'Invalid source country.', errors: {payment_country_id: ['Invalid source country.']}}, PricingRefusal.CORRIDOR],
        [422, {message: 'Invalid source currency.', errors: {payment_currency_id: ['Invalid source currency.']}}, PricingRefusal.CORRIDOR],
        [422, {message: 'Invalid payout company.', errors: {payout_company_id: ['Invalid payout company.']}}, PricingRefusal.OTHER],
        [404, {message: 'Transaction not found.'}, PricingRefusal.NOT_FOUND],
        [503, {message: 'Invalid or missing sell rate.'}, PricingRefusal.UNAVAILABLE],
        [500, {message: 'Server Error'}, PricingRefusal.OTHER],
    ])('%i %j is %s', (status, data, kind) => {
        expect(pricingRefusal(refusal(status, data)).kind).toBe(kind);
    });

    it('carries the console\'s message for a compliance review, and the amount\'s own words', () => {
        expect(pricingRefusal(refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: UNDER_REVIEW})).message).toBe(UNDER_REVIEW);
        expect(pricingRefusal(refusal(422, {message: LIMIT, errors: {send_amount: [LIMIT]}})).messages).toEqual([LIMIT]);
    });

    // Every other 422 here has one error, so its top-level message is that
    // error word for word and cannot show which was read. Laravel's message for
    // more than one is the first plus "(and N more error)", never the second.
    it('carries each amount error, not the top-level message, when there is more than one', () => {
        const failed = refusal(422, {message: `${LIMIT} (and 1 more error)`, errors: {send_amount: [LIMIT], amount: [NOT_A_NUMBER]}});

        expect(pricingRefusal(failed)).toEqual({kind: PricingRefusal.AMOUNT, messages: [LIMIT, NOT_A_NUMBER]});
    });

    it('is OTHER for a request that never got an answer', () => {
        expect(pricingRefusal(Object.assign(new Error('Network Error'), {request: {}})).kind).toBe(PricingRefusal.OTHER);
    });
});

describe('Send again: the amount', () => {
    // The ticket's rule: from the raw local_amount, never a formatted amount.
    it('is prefilled from the transfer and sent back as its raw local_amount, with amount_type send', async () => {
        api();
        const wrapper = await mountSendAgain();

        expect(wrapper.get('#send-again-amount').element.value).toBe('100.00');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()).toHaveLength(1);
        const [url, body] = repeatCalls()[0];
        expect(url).toBe(`/client/v1/transaction/repeat/${transfer().id}`);
        expect(body).toStrictEqual({amount_type: 'send', amount: transfer().local_amount});
        expect(body.amount).toBe('100.00');
    });

    // At 100.00 the raw and formatted amounts read alike, so this transfer is
    // the capture at a figure where they part: the API formats it "1,250.50",
    // and as a number it would be 1250.5.
    it('is sent as the API\'s raw string, never its formatted or numeric form', async () => {
        api({detail: {...transfer(), local_amount: '1250.50', local_amount_formatted: '1,250.50', local_amount_currency_prefixed: 'AUD 1,250.50'}});
        const wrapper = await mountSendAgain();

        expect(wrapper.get('#send-again-amount').element.value).toBe('1,250.50');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()[0][1]).toStrictEqual({amount_type: 'send', amount: '1250.50'});
    });

    it('can be changed before the call, and then the typed amount is sent', async () => {
        api();
        const wrapper = await mountSendAgain();

        await type(wrapper, '250');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()[0][1]).toStrictEqual({amount_type: 'send', amount: 250});
    });

    // Repeat's rule is gt:0 with no numeric rule, which lets "0" through to
    // pricing, and pricing then quotes some other amount.
    it('is held to more than zero before anything is asked', async () => {
        api();
        const wrapper = await mountSendAgain();

        await type(wrapper, '0');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()).toHaveLength(0);
        expect(amountErrors(wrapper)).toEqual([en.transfer.sendAgain.enterAnAmount]);
    });

    // A blank field sends nothing up, so the page still holds the figure that
    // was there before it was cleared: the old transfer's, or one typed since.
    it.each([
        ['the old transfer\'s amount', []],
        ['an amount typed since', ['50']],
    ])('stops at the field once it has been emptied of %s, rather than pricing a figure it no longer shows', async (_, typedFirst) => {
        api();
        const wrapper = await mountSendAgain();

        for (const value of typedFirst) {
            await type(wrapper, value);
        }
        await type(wrapper, '');
        expect(wrapper.get('#send-again-amount').element.value).toBe('');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()).toHaveLength(0);
        expect(amountErrors(wrapper)).toEqual([en.transfer.sendAgain.enterAnAmount]);
    });

    it('takes the message away when the amount that was there is put back', async () => {
        api();
        const wrapper = await mountSendAgain();
        await type(wrapper, '');
        await getTodaysQuote(wrapper);
        expect(amountErrors(wrapper)).toEqual([en.transfer.sendAgain.enterAnAmount]);

        await type(wrapper, '100');

        expect(amountErrors(wrapper)).toEqual([]);
    });

    // Send again is offered on every transfer, so the line cannot say the
    // money was sent: this one was never paid, or was cancelled.
    it('says what the earlier transfer was for, in the API\'s own rendering and never that it was sent', async () => {
        api();
        const wrapper = await mountSendAgain();

        expect(wrapper.text()).toContain('Your earlier transfer was for AUD 100.00.');
        expect(wrapper.text()).not.toMatch(/you sent|received/i);
    });
});

/**
 * The customer says which amount they are setting: what they send, or what
 * the recipient receives. Repeat takes either, as amount_type send or receive.
 */
describe('Send again: sending an amount, or having the recipient receive one', () => {
    it('asks which, with what they send chosen first', async () => {
        api();
        const wrapper = await mountSendAgain();

        expect(wrapper.get('[role="radiogroup"]').attributes('aria-label')).toBe(en.transfer.sendAgain.whichAmount);
        expect(radios(wrapper).map(r => r.text())).toEqual([en.transfer.sendAgain.whatYouSend, en.transfer.sendAgain.whatTheyReceive]);
        expect(checkedAmountType(wrapper)).toBe(en.transfer.sendAgain.whatYouSend);
        expect(amountLabel(wrapper)).toBe('You send');
    });

    it('takes what they receive in the payout currency, prefilled from the transfer and sent back raw, with amount_type receive', async () => {
        api({detail: receivedApart(), repeat: repeatedToReceive()});
        const wrapper = await mountSendAgain();

        await chooseReceive(wrapper);

        expect(checkedAmountType(wrapper)).toBe(en.transfer.sendAgain.whatTheyReceive);
        expect(amountLabel(wrapper)).toBe('Grace Hopper receives');
        expect(wrapper.get('#send-again-amount').element.value).toBe('1,813.20');
        expect(amountField(wrapper).props('currency').code).toBe(transfer().payout_currency.code);
        expect(amountField(wrapper).props('country').id).toBe(transfer().payout_country.id);
        expect(wrapper.text()).toContain('Your earlier transfer was for FJD 1,813.20.');
        expect(wrapper.text()).not.toMatch(/you sent|received/i);
        await getTodaysQuote(wrapper);

        expect(repeatCalls()).toHaveLength(1);
        expect(repeatCalls()[0][1]).toStrictEqual({amount_type: 'receive', amount: '1813.20'});
    });

    it('sends the amount typed for them to receive', async () => {
        api({repeat: repeatedToReceive()});
        const wrapper = await mountSendAgain();

        await chooseReceive(wrapper);
        await type(wrapper, '500');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()[0][1]).toStrictEqual({amount_type: 'receive', amount: 500});
    });

    // Each side is in its own currency, so a figure never crosses over.
    it('keeps each side\'s own figure when they change their mind', async () => {
        api();
        const wrapper = await mountSendAgain();

        await type(wrapper, '250');
        await chooseReceive(wrapper);
        expect(wrapper.get('#send-again-amount').element.value).toBe('145.00');
        await type(wrapper, '500');
        await chooseSend(wrapper);
        expect(wrapper.get('#send-again-amount').element.value).toBe('250.00');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()[0][1]).toStrictEqual({amount_type: 'send', amount: 250});
    });

    // A corridor paid out in the currency it is paid in, at a rate of 1: the
    // two figures are one number, so only a field of its own shows the second.
    it('fills in the other side after a field was emptied, even at the same figure', async () => {
        api({detail: {...transfer(), payout_amount: transfer().local_amount}});
        const wrapper = await mountSendAgain();

        await type(wrapper, '');
        await chooseReceive(wrapper);

        expect(wrapper.get('#send-again-amount').element.value).toBe('100.00');
    });

    it('is held to more than zero for what they receive too', async () => {
        api();
        const wrapper = await mountSendAgain();

        await chooseReceive(wrapper);
        await type(wrapper, '');
        await getTodaysQuote(wrapper);
        expect(amountErrors(wrapper)).toEqual([en.transfer.sendAgain.enterAnAmount]);
        await type(wrapper, '0');
        await getTodaysQuote(wrapper);

        expect(amountErrors(wrapper)).toEqual([en.transfer.sendAgain.enterAnAmount]);
        expect(repeatCalls()).toHaveLength(0);
    });

    // The console names send_amount even when the figure was a receive one
    // (AmountTooBigException), so its words go under whichever field is shown,
    // and go with it: they were about the other amount.
    it('shows a refused receive amount beside the amount, and clears it on changing sides', async () => {
        api({repeat: refusal(422, {message: TOO_BIG, errors: {send_amount: [TOO_BIG]}})});
        const wrapper = await mountSendAgain();
        await chooseReceive(wrapper);
        await getTodaysQuote(wrapper);

        expect(checkedAmountType(wrapper)).toBe(en.transfer.sendAgain.whatTheyReceive);
        expect(amountErrors(wrapper)).toEqual([TOO_BIG]);
        await chooseSend(wrapper);
        expect(amountErrors(wrapper)).toEqual([]);
    });

    it('prices the partners at the amount they receive, and keeps to it on a re-price', async () => {
        api({
            detail: receivedApart(),
            repeat: repeatedToReceive(),
            quote: fixture('quote-send-100-partner-required'),
            sendMoney: () => repricedWith(TEST_PARTNER, repeatedToReceive()),
        });
        const wrapper = await mountSendAgain();
        await chooseReceive(wrapper);
        await getTodaysQuote(wrapper);

        expect(quoteGets()[0][1].params).toMatchObject({amount_type: 'receive', amount: '1813.20'});
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(sendMoneyCalls()).toHaveLength(1);
        expect(sendMoneyCalls()[0][1]).toMatchObject({amount_type: 'receive', amount: '1813.20', payout_company_id: TEST_PARTNER.id});
    });

    it('comes back to the same side and figure on Change amount', async () => {
        api({repeat: repeatedToReceive()});
        const wrapper = await mountSendAgain();
        await chooseReceive(wrapper);
        await type(wrapper, '500');
        await getTodaysQuote(wrapper);

        await changeAmount(wrapper);

        expect(checkedAmountType(wrapper)).toBe(en.transfer.sendAgain.whatTheyReceive);
        expect(wrapper.get('#send-again-amount').element.value).toBe('500.00');
    });

    // A figure typed then would be on screen and not in the quote. Read-only
    // rather than disabled, so a customer who pressed Enter keeps the focus.
    it('takes no change of side and no typing while the quote is being priced', async () => {
        api();
        axios.post.mockImplementation(() => new Promise(() => {}));
        const wrapper = await mountSendAgain();
        expect(wrapper.get('#send-again-amount').attributes('readonly')).toBeUndefined();
        await getTodaysQuote(wrapper);
        expect(repeatCalls()).toHaveLength(1);

        await chooseReceive(wrapper);

        expect(checkedAmountType(wrapper)).toBe(en.transfer.sendAgain.whatYouSend);
        expect(wrapper.get('#send-again-amount').element.value).toBe('100.00');
        expect(wrapper.get('#send-again-amount').attributes('readonly')).toBeDefined();
        expect(wrapper.get('#send-again-amount').attributes('disabled')).toBeUndefined();
    });

    it('can be typed in again once the quote was refused', async () => {
        api({repeat: refusal(422, {message: LIMIT, errors: {send_amount: [LIMIT]}})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(amountErrors(wrapper)).toEqual([LIMIT]);
        expect(wrapper.get('#send-again-amount').attributes('readonly')).toBeUndefined();
    });
});

/**
 * Below the least or above the most a payment channel takes, the console
 * prices that limit instead, as amount_type send, on a POST as on a GET
 * (TransactionQuote.php 688-721). Only a Get Quote says so, in its alerts; a
 * saved quote carries none, so the page compares what came back with what it
 * asked for.
 */
describe('Send again: a quote for another amount than the one asked for', () => {
    const REPLACED = "We can't send that amount, so this quote is for AUD 100.00 instead.";

    it('says so when the amount came back changed', async () => {
        api();
        const wrapper = await mountSendAgain();
        await type(wrapper, '5');
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(REPLACED);
    });

    it('says so when a receive amount came back as a send one, even at the same figure', async () => {
        api();
        const wrapper = await mountSendAgain();
        await chooseReceive(wrapper);
        await type(wrapper, '100');
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(REPLACED);
    });

    it.each([
        ['the transfer\'s own amount', () => ({}), async () => {}],
        ['a typed amount', () => ({repeat: {...repeated(), amount: '250.00'}}), wrapper => type(wrapper, '250')],
        ['a receive amount', () => ({detail: receivedApart(), repeat: repeatedToReceive()}), wrapper => chooseReceive(wrapper)],
    ])('says nothing when %s was priced as asked', async (_, answers, enter) => {
        api(answers());
        const wrapper = await mountSendAgain();
        await enter(wrapper);
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.transfer.sendAgain.todaysRate);
        expect(wrapper.text()).not.toContain("We can't send that amount");
    });

    // The amount, not the total: 1,255.50 with the fee on top.
    it('names the amount the quote is for, without the fee', async () => {
        api({repeat: repeatedApart()});
        const wrapper = await mountSendAgain();
        await type(wrapper, '5000');
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain("We can't send that amount, so this quote is for AUD 1,250.50 instead.");
    });

    /**
     * A limit is on the amount to send, so for an amount to receive one
     * partner's rate can run into it where another's does not.
     * `limited` answers for a partner whose rate does: the limit, to send.
     */
    describe('from one payout partner and not from another', () => {
        const INSTEAD = "We can't send that amount, so this quote is for AUD 1,000.00 instead.";
        const limited = (partner) => repricedWith(partner, repeatedApart({
            amount: '1000.00',
            local_amount: '1000.00',
            local_amount_formatted: '1,000.00',
            local_amount_currency_prefixed: 'AUD 1,000.00',
        }));
        const asPriced = (partner) => repricedWith(partner, repeatedToReceive());
        const RECEIVE = {amount_type: 'receive', amount: '1813.20'};

        /** Asks for 1,813.20 to be received, priced by Repeat with one partner. */
        async function mountReceiving({repeat, sendMoney}) {
            api({
                detail: receivedApart(),
                repeat,
                quote: fixture('quote-send-100-partner-required'),
                sendMoney: (body) => sendMoney(body.payout_company_id === TERRAPAY.id ? TERRAPAY : TEST_PARTNER),
            });
            const wrapper = await mountSendAgain();
            await chooseReceive(wrapper);
            await getTodaysQuote(wrapper);

            return wrapper;
        }

        const pressPartner = async (wrapper, partner) => {
            await radioFor(wrapper, partner).trigger('click');
            await flushPromises();
        };

        it('says so for the partner pressed, and prices the next one for the amount asked for', async () => {
            const wrapper = await mountReceiving({
                repeat: repeatedToReceive(),
                sendMoney: (partner) => (partner === TEST_PARTNER ? limited(partner) : asPriced(partner)),
            });
            expect(wrapper.text()).not.toContain("We can't send that amount");

            await pressPartner(wrapper, TEST_PARTNER);
            expect(checkedPartner(wrapper)).toBe('Test Partner');
            expect(wrapper.text()).toContain(INSTEAD);

            await pressPartner(wrapper, TERRAPAY);
            expect(sendMoneyCalls()).toHaveLength(2);
            expect(sendMoneyCalls()[1][1]).toMatchObject({...RECEIVE, payout_company_id: TERRAPAY.id});
            expect(checkedPartner(wrapper)).toBe('TerraPay');
            expect(wrapper.text()).not.toContain("We can't send that amount");
        });

        // Repeat priced it with Test Partner, and the old transfer's TerraPay,
        // which nobody pressed, would only price the limit.
        it('keeps Repeat\'s quote when only the old partner, chosen again, runs into the limit', async () => {
            const wrapper = await mountReceiving({
                repeat: {...repeatedToReceive(), payout_company: TEST_PARTNER},
                sendMoney: limited,
            });

            expect(sendMoneyCalls()).toHaveLength(1);
            expect(checkedPartner(wrapper)).toBe('Test Partner');
            expect(wrapper.text()).not.toContain("We can't send that amount");
            expectNotThrough(wrapper, TERRAPAY, TEST_PARTNER);
            await continueButton(wrapper).trigger('click');
            expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repeated().id}});
        });

        it('takes the old partner\'s quote when only Repeat\'s partner ran into the limit', async () => {
            const wrapper = await mountReceiving({
                repeat: {...limited(TEST_PARTNER), id: repeated().id},
                sendMoney: asPriced,
            });

            expect(sendMoneyCalls()[0][1]).toMatchObject({...RECEIVE, payout_company_id: TERRAPAY.id});
            expect(checkedPartner(wrapper)).toBe('TerraPay');
            expect(wrapper.text()).not.toContain("We can't send that amount");
        });

        it('still says so with the old partner chosen again when both run into it', async () => {
            const wrapper = await mountReceiving({
                repeat: {...limited(TEST_PARTNER), id: repeated().id},
                sendMoney: limited,
            });

            expect(checkedPartner(wrapper)).toBe('TerraPay');
            expect(wrapper.text()).toContain(INSTEAD);
            await pressPartner(wrapper, TEST_PARTNER);
            expect(sendMoneyCalls()[1][1]).toMatchObject({...RECEIVE, payout_company_id: TEST_PARTNER.id});
            expect(wrapper.text()).toContain(INSTEAD);
        });
    });
});

describe('Send again: today\'s quote', () => {
    it('shows the server\'s fresh quote with a line saying the rate is today\'s', async () => {
        api();
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        const quote = repeated();
        expect(wrapper.text()).toContain(en.transfer.sendAgain.todaysRate);
        expect(wrapper.text()).toContain(quote.exchange_rate_formatted);
        expect(wrapper.text()).toContain(quote.base_fees_currency_prefixed);
        expect(wrapper.text()).toContain(quote.total_amount_currency_prefixed);
        expect(wrapper.text()).toContain(quote.foreign_amount_currency_prefixed);
    });

    it('continues into the usual wizard with the new quote', async () => {
        api();
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await wrapper.findAll('button').find(b => b.text().includes(en.transfer.sendAgain.continue)).trigger('click');

        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repeated().id}});
    });

    it('can go back and change the amount, keeping what was typed', async () => {
        api();
        const wrapper = await mountSendAgain();
        await type(wrapper, '250');
        await getTodaysQuote(wrapper);

        await wrapper.findAll('button').find(b => b.text() === en.transfer.sendAgain.changeAmount).trigger('click');

        expect(wrapper.get('#send-again-amount').element.value).toBe('250.00');
    });

    it('says when the recipient has been deleted since, and still continues', async () => {
        api({repeat: {...repeated(), recipient: null}});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain('Grace Hopper is no longer one of your recipients.');
        await wrapper.findAll('button').find(b => b.text().includes(en.transfer.sendAgain.continue)).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repeated().id}});
    });
});

/**
 * The owner's ruling: Send again holds to the two checks the calculator makes
 * before it offers Send (Calculator.vue), since it offers the same wizard. A
 * customer blocked from sending is told what the calculator tells them, and a
 * quote's transfer_disable_reason is shown where the button would be. Only Get
 * Quote carries that reason: Repeat answers as a saved quote, which never has
 * one, so it is read from the Get Quote the page makes about partners.
 */
describe('Send again: the calculator\'s checks before the wizard', () => {
    // No capture carries a reason, so these words stand in for the console's.
    const REASON = 'Transfers on this route are paused for now.';

    const signIn = (changes = {}) => {
        useCustomerStore(pinia).customer.data = Customer.getInstance({...fixture('profile-05-onboarded'), ...changes});
    };

    afterEach(() => {
        useCustomerStore(pinia).customer.data = null;
    });

    async function expectNoWayOn(wrapper) {
        expect(wrapper.text()).toContain(en.transfer.sendAgain.todaysRate);
        expect(continueButton(wrapper)).toBeUndefined();
        wrapper.vm.continueToTransfer();
        expect(router.push).not.toHaveBeenCalled();
    }

    it('offers Continue to a customer free to send, on a quote with no reason', async () => {
        signIn();
        api();
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).not.toContain(en.calculator.yourAbilityToSendMoney);
        expect(continueButton(wrapper).exists()).toBe(true);
    });

    it('tells a customer blocked from sending what the calculator tells them, with no Continue', async () => {
        signIn({is_blocked_for_sending: true});
        api();
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.calculator.yourAbilityToSendMoney);
        expect(wrapper.text()).toContain(en.calculator.pleaseReachOutToOur);
        await expectNoWayOn(wrapper);
    });

    // The calculator reads the reason only for a customer free to send, so a
    // blocked one is told the one thing they can act on, not both stacked.
    it('tells a customer blocked from sending only that, when the quote has a reason too', async () => {
        signIn({is_blocked_for_sending: true});
        api({quote: {...fixture('quote-send-100'), transfer_disable_reason: REASON}});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.calculator.yourAbilityToSendMoney);
        expect(wrapper.text()).not.toContain(REASON);
        await expectNoWayOn(wrapper);
    });

    // Read whichever corridor the Get Quote answered for: nothing says the
    // reason belongs to the corridor rather than the customer, and a check
    // the calculator makes is not set aside on a guess.
    it.each([
        ['its own corridor', () => ({...fixture('quote-send-100'), transfer_disable_reason: REASON})],
        ['its own corridor, where a partner is chosen', () => ({...fixture('quote-send-100-partner-required'), transfer_disable_reason: REASON})],
        ['another corridor', () => {
            const elsewhere = {...fixture('quote-send-100'), transfer_disable_reason: REASON};
            elsewhere.payout_method = {...elsewhere.payout_method, id: 'another-method'};
            return elsewhere;
        }],
    ])('shows the reason Get Quote gives for %s in place of Continue', async (_, quote) => {
        signIn();
        api({quote: quote()});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(REASON);
        await expectNoWayOn(wrapper);
    });

    it('still shows the reason once another partner is chosen', async () => {
        signIn();
        api({quote: {...fixture('quote-send-100-partner-required'), transfer_disable_reason: REASON}, sendMoney: () => repricedWith(TEST_PARTNER)});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(checkedPartner(wrapper)).toBe('Test Partner');
        expect(wrapper.text()).toContain(REASON);
        await expectNoWayOn(wrapper);
    });

    // The reason is an answer's, so one from an earlier quote says nothing of
    // the next. When asking about partners then fails, the reason is unknown,
    // and Continue is offered as it is on a first quote whose Get Quote fails.
    it('forgets an earlier quote\'s reason when asking about partners fails after Change amount', async () => {
        signIn();
        api({quote: {...fixture('quote-send-100'), transfer_disable_reason: REASON}});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);
        expect(wrapper.text()).toContain(REASON);
        expect(continueButton(wrapper)).toBeUndefined();

        await changeAmount(wrapper);
        api({quote: refusal(500, {message: 'Server Error'})});
        await getTodaysQuote(wrapper);

        expect(quoteGets()).toHaveLength(2);
        expect(wrapper.text()).toContain(en.transfer.sendAgain.todaysRate);
        expect(wrapper.text()).not.toContain(REASON);
        expect(continueButton(wrapper)).toBeDefined();
    });
});

describe('Send again: the payout partner', () => {
    it('asks Get Quote whether the corridor needs a partner, for the repeated quote\'s corridor and raw amount, naming none', async () => {
        api({detail: transferApart(), repeat: repeatedApart()});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        const quote = repeated();
        expect(quoteGets()).toHaveLength(1);
        expect(quoteGets()[0][1].params).toStrictEqual({
            amount_type: 'send',
            amount: '1250.50',
            payment_country_id: quote.payment_country.id,
            payment_currency_id: quote.payment_currency.id,
            payout_country_id: quote.payout_country.id,
            payout_currency_id: quote.payout_currency.id,
            payout_method_id: quote.payout_method.id,
            payout_company_id: undefined,
        });
    });

    /**
     * Where no partner is offered, Repeat's quote goes on as it came. Repeat
     * lands here on another partner than the old transfer's TerraPay, so a
     * re-price for the old one would show: the docs say to send no
     * payout_company_id where the corridor does not ask, and where the check
     * failed nothing on screen would say the partner had been switched.
     */
    async function expectRepeatQuoteAsItCame(wrapper) {
        expect(wrapper.text()).toContain(en.transfer.sendAgain.todaysRate);
        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
        expect(sendMoneyCalls()).toHaveLength(0);
        expect(saveQuoteCalls()).toHaveLength(0);
        await continueButton(wrapper).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repeated().id}});
    }

    // The console lists the corridor's partners whether it asks or not, so
    // only the flag tells the two apart. The captured quote-send-100 lists a
    // single one, which would be hidden anyway.
    it.each([
        ['with its one partner', () => fixture('quote-send-100')],
        ['though it lists several partners', () => ({...fixture('quote-send-100-partner-required'), require_payout_company_selection: false})],
    ])('shows no picker where the corridor does not ask, %s, and prices nothing again', async (_, quote) => {
        api({quote: quote(), repeat: {...repeated(), payout_company: TEST_PARTNER}});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await expectRepeatQuoteAsItCame(wrapper);
    });

    it('shows the picker where it asks, with the old partner still chosen when Repeat already landed on it', async () => {
        api({quote: fixture('quote-send-100-partner-required')});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(radios(wrapper).map(r => r.text())).toEqual(['TerraPay', 'Test Partner']);
        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expect(sendMoneyCalls()).toHaveLength(0);
    });

    // Repeat names no partner, so the console picks the best rate. Where the
    // customer chooses, the old transfer's partner is chosen again.
    it('preselects the old partner when it is still offered, re-pricing for the same recipient at the raw amount', async () => {
        api({
            detail: transferApart(),
            quote: fixture('quote-send-100-partner-required'),
            repeat: repeatedApart({payout_company: TEST_PARTNER}),
            sendMoney: () => repricedWith(TERRAPAY, repeatedApart()),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(sendMoneyCalls()).toHaveLength(1);
        const [url, body] = sendMoneyCalls()[0];
        expect(url).toBe(`/client/v1/recipient/send-money/${repeated().recipient.id}`);
        expect(body.payout_company_id).toBe(TERRAPAY.id);
        expect(body.amount).toBe('1250.50');
        expect(body.amount_type).toBe('send');
        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expect(wrapper.text()).not.toContain(NOT_THROUGH);

        await continueButton(wrapper).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repricedWith(TERRAPAY).id}});
    });

    // SD-1753, on the old partner chosen again: it cannot pay this amount, so
    // the console prices the best-rate one that can.
    it('says so when the old partner, chosen again, came back replaced', async () => {
        api({
            quote: fixture('quote-send-100-partner-required'),
            repeat: {...repeated(), payout_company: TEST_PARTNER},
            sendMoney: () => repricedWith(TEST_PARTNER),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(sendMoneyCalls()[0][1].payout_company_id).toBe(TERRAPAY.id);
        expect(checkedPartner(wrapper)).toBe('Test Partner');
        expectNotThrough(wrapper, TERRAPAY, TEST_PARTNER);
    });

    // A named partner whose rates stop short of the amount is refused before
    // the console would replace it (TransactionQuote.php 513-516): the same
    // news as a replacement, so the same line, and never "Amount is too big.",
    // which reads as the amount refused. Repeat's quote is good as it is. The
    // customer's own sending limit, reached at that partner's rate, comes back
    // on the same field, so the line cannot blame the partner for it.
    it.each([
        ['its rates stop short of the amount', TOO_BIG],
        ['its rate takes the amount over the customer\'s sending limit', LIMIT],
    ])('says the amount cannot go through the old partner, chosen again, when %s', async (_, words) => {
        api({
            quote: fixture('quote-send-100-partner-required'),
            repeat: {...repeated(), payout_company: TEST_PARTNER},
            sendMoney: () => refusal(422, {message: words, errors: {send_amount: [words]}}),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(checkedPartner(wrapper)).toBe('Test Partner');
        expectNotThrough(wrapper, TERRAPAY, TEST_PARTNER);
        expect(wrapper.text()).not.toContain("TerraPay can't");
        expect(wrapper.text()).not.toContain(words);
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        await continueButton(wrapper).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repeated().id}});
    });

    // The old partner is chosen again for the customer, who asked for nothing,
    // so a request that fails there leaves Repeat's quote without a word: no
    // failure for a step they never took, and no partner said to be replaced.
    it.each([
        ['a 503', () => refusal(503, {message: 'Invalid or missing sell rate.'})],
        ['a 500', () => refusal(500, {message: 'Server Error'})],
        ['no answer', () => Object.assign(new Error('Network Error'), {request: {}})],
    ])('leaves Repeat\'s partner, quietly, when choosing the old one again gets %s', async (_, failed) => {
        api({
            quote: fixture('quote-send-100-partner-required'),
            repeat: {...repeated(), payout_company: TEST_PARTNER},
            sendMoney: failed,
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(sendMoneyCalls()).toHaveLength(1);
        expect(checkedPartner(wrapper)).toBe('Test Partner');
        expect(wrapper.text()).not.toContain(NOT_THROUGH);
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        await continueButton(wrapper).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repeated().id}});
    });

    // The line names the old partner as the earlier transfer's, never as the
    // one that paid it out: Send again is offered on a transfer never paid or
    // cancelled too, and transaction-detail is one never paid (CREATED).
    it('does not preselect the old partner once it is gone, and says so', async () => {
        const withoutTerraPay = {...fixture('quote-send-100-partner-required'), payout_companies: [TEST_PARTNER, OTHER_PARTNER], payout_company: TEST_PARTNER};
        api({quote: withoutTerraPay, repeat: {...repeated(), payout_company: TEST_PARTNER}});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(sendMoneyCalls()).toHaveLength(0);
        expect(radios(wrapper).map(r => r.text())).toEqual(['Test Partner', 'Other Partner']);
        expect(checkedPartner(wrapper)).toBe('Test Partner');
        const line = previousPartnerLine(wrapper, TERRAPAY);
        expect(line?.exists(), 'the line, as the catalogue words it').toBe(true);
        expect(line.text()).toContain(TERRAPAY.title);
        expect(transfer().state.code).toBe(TransactionState.CREATED);
        expect(line.text()).not.toMatch(/\b(delivered|sent|received|paid)\b/i);
    });

    // One partner is no choice, so nothing is asked: the quote Repeat gave
    // already has them, whether or not they were on the earlier transfer.
    it.each([
        ['the partner on the earlier transfer', TERRAPAY],
        ['who is new since the earlier transfer', TEST_PARTNER],
    ])('shows no picker for a single partner, %s, and goes on with them', async (_, partner) => {
        api({
            quote: {...fixture('quote-send-100-partner-required'), payout_companies: [partner], payout_company: partner},
            repeat: {...repeated(), payout_company: partner},
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).not.toContain(en.transfer.sendAgain.payoutPartner);
        expect(wrapper.text()).not.toContain(previousPartnerGone(TERRAPAY));
        await expectRepeatQuoteAsItCame(wrapper);
    });

    it('re-prices with the chosen partner at the raw amount and keeps the recipient', async () => {
        api({
            detail: transferApart(),
            quote: fixture('quote-send-100-partner-required'),
            repeat: repeatedApart(),
            sendMoney: () => repricedWith(TEST_PARTNER, repeatedApart()),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(sendMoneyCalls()).toHaveLength(1);
        const [url, body] = sendMoneyCalls()[0];
        expect(url).toBe(`/client/v1/recipient/send-money/${repeated().recipient.id}`);
        expect(body.payout_company_id).toBe(TEST_PARTNER.id);
        expect(body.amount).toBe('1250.50');
        expect(body.amount_type).toBe('send');
        expect(checkedPartner(wrapper)).toBe('Test Partner');
        expect(wrapper.text()).not.toContain(NOT_THROUGH);
        expect(wrapper.text()).toContain(repeated().recipient.whole_name);

        await wrapper.findAll('button').find(b => b.text().includes(en.transfer.sendAgain.continue)).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repricedWith(TEST_PARTNER).id}});
    });

    // SD-1753: a chosen partner that cannot pay the amount is replaced by the
    // best-rate one that can, without a word from the API.
    it('shows the partner the quote came back with, and says why, when the choice was replaced', async () => {
        api({quote: fixture('quote-send-100-partner-required'), sendMoney: () => repricedWith(TERRAPAY)});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expectNotThrough(wrapper, TEST_PARTNER, TERRAPAY);
    });

    // Refused before the console would replace it: the same news, in the same
    // line, and the quote as it was.
    it.each([
        ['its rates stop short of the amount', TOO_BIG],
        ['its rate takes the amount over the customer\'s sending limit', LIMIT],
    ])('says the amount cannot go through the chosen partner when %s', async (_, words) => {
        api({quote: fixture('quote-send-100-partner-required'), sendMoney: () => refusal(422, {message: words, errors: {send_amount: [words]}})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expectNotThrough(wrapper, TEST_PARTNER, TERRAPAY);
        expect(wrapper.text()).not.toContain("Test Partner can't");
        expect(wrapper.text()).not.toContain(words);
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        await continueButton(wrapper).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repeated().id}});
    });

    it('asks again for the partner the customer chose, after Change amount', async () => {
        api({quote: fixture('quote-send-100-partner-required'), sendMoney: () => repricedWith(TEST_PARTNER)});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        await changeAmount(wrapper);
        await type(wrapper, '300');
        await getTodaysQuote(wrapper);

        expect(repeatCalls()).toHaveLength(2);
        expect(repeatCalls()[1][1]).toStrictEqual({amount_type: 'send', amount: 300});
        expect(sendMoneyCalls()).toHaveLength(2);
        expect(sendMoneyCalls()[1][1].payout_company_id).toBe(TEST_PARTNER.id);
        expect(checkedPartner(wrapper)).toBe('Test Partner');
    });

    // The chosen partner is asked for again after Change amount; when that
    // request fails, the console decided nothing about it.
    it('says nothing was replaced when the partner chosen before Change amount cannot be asked for again', async () => {
        let sendMoney = () => repricedWith(TEST_PARTNER);
        api({quote: fixture('quote-send-100-partner-required'), sendMoney: (...args) => sendMoney(...args)});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        sendMoney = () => refusal(503, {message: 'Invalid or missing sell rate.'});
        await changeAmount(wrapper);
        await getTodaysQuote(wrapper);

        expect(sendMoneyCalls()).toHaveLength(2);
        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expect(wrapper.text()).not.toContain(NOT_THROUGH);
    });

    it('saves the quote with the partner at the raw amount, as Save Quote does, when the recipient has been deleted', async () => {
        api({
            detail: transferApart(),
            quote: fixture('quote-send-100-partner-required'),
            repeat: repeatedApart({recipient: null}),
            saveQuote: () => ({...repricedWith(TEST_PARTNER, repeatedApart()), recipient: null}),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(sendMoneyCalls()).toHaveLength(0);
        expect(saveQuoteCalls()).toHaveLength(1);
        const [, body] = saveQuoteCalls()[0];
        expect(body.payout_company_id).toBe(TEST_PARTNER.id);
        expect(body.amount).toBe('1250.50');
        expect(body.amount_type).toBe('send');
        expect(checkedPartner(wrapper)).toBe('Test Partner');
    });

    // Send Money to Recipient is bound to the recipient, and a deleted one is
    // gone from the binding, so a recipient deleted after Repeat answered is a
    // 404 on every try. Saved as Save Quote does, the quote has no recipient
    // and the wizard asks for one.
    it('saves the quote with the partner when the recipient has been deleted since Repeat answered', async () => {
        api({
            quote: fixture('quote-send-100-partner-required'),
            sendMoney: () => refusal(404, {message: 'No query results for model [App\\Models\\Recipient] a0000000'}),
            saveQuote: () => ({...repricedWith(TEST_PARTNER), recipient: null}),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(sendMoneyCalls()).toHaveLength(1);
        expect(saveQuoteCalls()).toHaveLength(1);
        expect(saveQuoteCalls()[0][1]).toStrictEqual({...sendMoneyCalls()[0][1], payout_company_id: TEST_PARTNER.id});
        expect(checkedPartner(wrapper)).toBe('Test Partner');
        expect(wrapper.text()).toContain('Grace Hopper is no longer one of your recipients.');
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        await continueButton(wrapper).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repricedWith(TEST_PARTNER).id}});
    });

    // A transfer from before console 2026.10.6 can have a recipient since paid
    // on another channel, and Repeat keeps them on the quote anyway (SD-1752).
    // Send Money to Recipient then refuses the recipient for this corridor,
    // naming its fields; the corridor itself is offered, since Repeat has just
    // priced it. Saved without them, the wizard asks who receives it.
    it.each([
        ['chosen here', {}, TEST_PARTNER, true],
        ['chosen again for the customer', {payout_company: TEST_PARTNER}, TERRAPAY, false],
    ])('saves the quote with the partner %s, without a recipient now paid another way', async (_, repeat, partner, press) => {
        api({
            quote: fixture('quote-send-100-partner-required'),
            repeat: {...repeated(), ...repeat},
            sendMoney: () => refusal(422, {message: INVALID_RECIPIENT, errors: {payout_method_id: [INVALID_RECIPIENT]}}),
            saveQuote: () => ({...repricedWith(partner), recipient: null}),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);
        if (press) {
            await radioFor(wrapper, partner).trigger('click');
            await flushPromises();
        }

        expect(saveQuoteCalls()).toHaveLength(1);
        expect(saveQuoteCalls()[0][1].payout_company_id).toBe(partner.id);
        expect(checkedPartner(wrapper)).toBe(partner.title);
        expect(wrapper.text()).not.toContain(en.transfer.sendAgain.noLongerOffered);
        expect(wrapper.text()).not.toContain(INVALID_RECIPIENT);
        expect(wrapper.text()).toContain("Grace Hopper no longer receives money this way. You'll choose who receives this transfer next.");
        expect(wrapper.text()).not.toContain('is no longer one of your recipients');
        await continueButton(wrapper).trigger('click');
        expect(router.push).toHaveBeenCalledWith({name: 'transferWizard', params: {quoteId: repricedWith(partner).id}});
    });

    // A GET that cannot price the corridor quietly prices another (SD-1752).
    it('offers nothing from a Get Quote answer for another corridor, and prices nothing again', async () => {
        const elsewhere = fixture('quote-send-100-partner-required');
        elsewhere.payout_method = {...elsewhere.payout_method, id: 'another-method'};
        api({quote: elsewhere, repeat: {...repeated(), payout_company: TEST_PARTNER}});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await expectRepeatQuoteAsItCame(wrapper);
    });

    it('still shows the quote when asking about partners fails, and prices nothing again', async () => {
        api({quote: refusal(500, {message: 'Server Error'}), repeat: {...repeated(), payout_company: TEST_PARTNER}});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await expectRepeatQuoteAsItCame(wrapper);
    });

    // A request that failed decided nothing about the partner, so nothing on
    // screen may say the console replaced it.
    it.each([
        ['a 500', () => refusal(500, {message: 'Server Error'}), en.transfer.payoutPartner.weCouldNotChangePartner],
        ['a 503', () => refusal(503, {message: 'Invalid or missing sell rate.'}), en.transfer.payoutPartner.weCouldNotChangePartner],
        ['a 429', () => refusal(429, {message: 'Too Many Attempts.'}), en.common.tooManyTries],
        ['no answer', () => Object.assign(new Error('Network Error'), {request: {}}), en.common.connectionFailed],
    ])('keeps the quote as it was when a re-price gets %s, and says only that', async (_, failed, message) => {
        api({quote: fixture('quote-send-100-partner-required'), sendMoney: failed});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expect(wrapper.get('[role="alert"]').text()).toBe(message);
        expect(wrapper.text()).not.toContain(NOT_THROUGH);
    });
});

describe('Send again: refusals from Repeat', () => {
    it('shows a 422 send_amount beside the amount, in the console\'s words', async () => {
        api({repeat: refusal(422, {message: LIMIT, errors: {send_amount: [LIMIT]}})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(amountErrors(wrapper)).toEqual([LIMIT]);
        expect(wrapper.find('button[type="submit"]').exists()).toBe(true);
    });

    it('shows a 422 on the amount itself beside the amount', async () => {
        const message = 'The amount field must be greater than 0.';
        api({repeat: refusal(422, {message, errors: {amount: [message]}})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(amountErrors(wrapper)).toEqual([message]);
    });

    // The field is handed every error, as the calculator hands its fields
    // every error; how many it shows is the field's to decide.
    it('hands every amount error to the amount field, not only the first', async () => {
        api({repeat: refusal(422, {message: `${LIMIT} (and 1 more error)`, errors: {send_amount: [LIMIT], amount: [NOT_A_NUMBER]}})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(amountErrors(wrapper)).toEqual([LIMIT, NOT_A_NUMBER]);
    });

    it.each([
        ['payout_country_id', 'Invalid target country.'],
        ['payout_currency_id', 'Invalid target currency.'],
        ['payout_method_id', 'Invalid payout method.'],
        ['payment_country_id', 'Invalid source country.'],
        ['payment_currency_id', 'Invalid source currency.'],
    ])('says a 422 on %s means the way is no longer offered, and offers a new transfer', async (field, message) => {
        api({repeat: refusal(422, {message, errors: {[field]: [message]}})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.transfer.sendAgain.noLongerOffered);
        expect(wrapper.text()).not.toContain(message);
        expect(linksTo(wrapper, 'dashboard').map(l => l.text())).toEqual([en.transfer.sendAgain.startANewTransfer]);
        expect(wrapper.find('form').exists()).toBe(false);
    });

    // Staff decide the review; asking again only asks again.
    //
    // The console's English (UNDER_REVIEW) is the app's own fallback word for
    // word, so it cannot show which of the two is on screen. These are other
    // words for the same refusal, as a console worded differently would send
    // them, so only the console's message being shown passes.
    it('shows a 412 compliance_review_pending in the console\'s words and stops, with nothing to retry', async () => {
        const CONSOLE_WORDS = 'Our compliance team is reviewing your account. You can send money again once the review is finished.';
        expect(CONSOLE_WORDS).not.toBe(en.transfer.sendAgain.accountUnderReview);
        vi.useFakeTimers();
        try {
            api({repeat: refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: CONSOLE_WORDS})});
            const wrapper = await mountSendAgain();
            await getTodaysQuote(wrapper);
            await vi.advanceTimersByTimeAsync(60_000);
            await flushPromises();

            expect(wrapper.text()).toContain(CONSOLE_WORDS);
            expect(wrapper.text()).not.toContain(en.transfer.sendAgain.accountUnderReview);
            expect(repeatCalls()).toHaveLength(1);
            expect(wrapper.find('form').exists()).toBe(false);
            expect(wrapper.findAll('button'), 'nothing on the page asks again').toHaveLength(0);
            expect(linksTo(wrapper, 'viewTransaction').map(l => l.props('to'))).toEqual([{name: 'viewTransaction', params: {transactionId: transfer().id}}]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('falls back to its own words for a compliance review that came without a message', async () => {
        api({repeat: refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.transfer.sendAgain.accountUnderReview);
    });

    it('says a 404 in its own words, never the framework\'s', async () => {
        api({repeat: refusal(404, {message: 'No query results for model [App\\Models\\Transaction] a0000000'})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.transfer.sendAgain.transferNotFound);
        expect(wrapper.text()).not.toContain('No query results');
        expect(linksTo(wrapper, 'transactions')).toHaveLength(1);
    });

    // A 503 carries the console's message, which can be its own
    // ("Invalid or missing sell rate."), not a customer's.
    it('shows a 503 as a message of its own, and leaves the button to try later', async () => {
        api({repeat: refusal(503, {message: 'Invalid or missing sell rate.'})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.transfer.sendAgain.pricingUnavailable);
        expect(wrapper.text()).not.toContain('sell rate');
        expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    });

    it('leaves a 412 more_authentication_required to the interceptor', async () => {
        api({repeat: refusal(412, {type: 'more_authentication_required', message: 'More authentication is required.'})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    });

    it('says the connection failed when no answer came', async () => {
        api({repeat: Object.assign(new Error('Network Error'), {request: {}})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(wrapper.text()).toContain(en.common.connectionFailed);
    });

    it('stops at compliance review when re-pricing with a partner answers it', async () => {
        api({quote: fixture('quote-send-100-partner-required'), sendMoney: () => refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: UNDER_REVIEW})});
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(wrapper.text()).toContain(UNDER_REVIEW);
        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
        expect(wrapper.findAll('button').some(b => b.text().includes(en.transfer.sendAgain.continue))).toBe(false);
    });

    // The old partner chosen again is a re-price the customer never asked
    // for, but compliance still stops everything.
    it('stops at compliance review when choosing the old partner again answers it', async () => {
        api({
            quote: fixture('quote-send-100-partner-required'),
            repeat: {...repeated(), payout_company: TEST_PARTNER},
            sendMoney: () => refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: UNDER_REVIEW}),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        expect(sendMoneyCalls()).toHaveLength(1);
        expect(wrapper.text()).toContain(UNDER_REVIEW);
        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
        expect(wrapper.findAll('button'), 'nothing on the page asks again or goes on').toHaveLength(0);
        expect(linksTo(wrapper, 'viewTransaction').map(l => l.props('to'))).toEqual([{name: 'viewTransaction', params: {transactionId: transfer().id}}]);
    });

    // Save Quote has no recipient to refuse, so a corridor refusal from it
    // means the corridor has gone since Repeat priced it: whether the quote
    // had no recipient, or Send Money to Recipient refused theirs first.
    it.each([
        ['with no recipient', {recipient: null}, undefined],
        ['after the recipient was refused', {}, () => refusal(422, {message: INVALID_RECIPIENT, errors: {payout_method_id: [INVALID_RECIPIENT]}})],
    ])('says the way is no longer offered when a re-price %s answers so', async (_, repeat, sendMoney) => {
        api({
            quote: fixture('quote-send-100-partner-required'),
            repeat: {...repeated(), ...repeat},
            sendMoney,
            saveQuote: () => refusal(422, {message: 'Invalid payout method.', errors: {payout_method_id: ['Invalid payout method.']}}),
        });
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(saveQuoteCalls()).toHaveLength(1);
        expect(wrapper.text()).toContain(en.transfer.sendAgain.noLongerOffered);
        expect(linksTo(wrapper, 'dashboard').map(l => l.text())).toEqual([en.transfer.sendAgain.startANewTransfer]);
        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
        expect(continueButton(wrapper)).toBeUndefined();
    });
});

/**
 * The amount form and the quote replace each other, so the button just
 * pressed is taken away each time, and focus went with it to <body>: nothing
 * was read out, and a keyboard user started again from the top of the page.
 * It now lands where the customer goes on from, as the travel filters' Clear
 * buttons do (filters-focus-and-place.spec.js). Focus is real in jsdom once the
 * page is attached to the document, and a focused element taken away leaves
 * <body> focused, as a browser does, so these reproduce the fault itself.
 */
describe('Send again: where focus goes', () => {
    let wrapper;

    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
    });

    async function mountAttached() {
        wrapper = mount(SendAgainView, {
            props: {id: transfer().id},
            attachTo: document.body,
            global: {stubs: {...modalStubs, RouterLink}},
        });
        await flushPromises();

        return wrapper;
    }

    it('moves to today\'s quote once it is shown', async () => {
        api();
        await mountAttached();

        wrapper.get('button[type="submit"]').element.focus();
        await getTodaysQuote(wrapper);

        expect(document.activeElement.tagName).toBe('H2');
        expect(document.activeElement.textContent).toBe(en.transfer.sendAgain.todaysQuote);
        expect(document.activeElement.getAttribute('tabindex')).toBe('-1');
    });

    it('goes back to the amount on Change amount', async () => {
        api();
        await mountAttached();
        await getTodaysQuote(wrapper);

        const change = wrapper.findAll('button').find(b => b.text() === en.transfer.sendAgain.changeAmount);
        change.element.focus();
        await changeAmount(wrapper);

        expect(document.activeElement.id).toBe('send-again-amount');
    });

    const pressSeeTodaysQuote = async () => {
        wrapper.get('button[type="submit"]').element.focus();
        await getTodaysQuote(wrapper);
    };
    const pressTestPartner = async () => {
        await getTodaysQuote(wrapper);
        const radio = radioFor(wrapper, TEST_PARTNER);
        radio.element.focus();
        await radio.trigger('click');
        await flushPromises();
    };

    // A refusal that ends the page takes the form, or the quote with the
    // partner just pressed, away with it. Focus goes to the message, out of
    // the tab order as the quote's heading is, so the next Tab is the one way
    // on.
    it.each([
        ['a corridor refusal from Repeat', {repeat: refusal(422, {message: 'Invalid payout method.', errors: {payout_method_id: ['Invalid payout method.']}})}, pressSeeTodaysQuote, en.transfer.sendAgain.noLongerOffered],
        ['a compliance review from Repeat', {repeat: refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: UNDER_REVIEW})}, pressSeeTodaysQuote, UNDER_REVIEW],
        ['a transfer Repeat cannot find', {repeat: refusal(404, {message: 'Transaction not found.'})}, pressSeeTodaysQuote, en.transfer.sendAgain.transferNotFound],
        ['a compliance review on a partner pressed', {quote: fixture('quote-send-100-partner-required'), sendMoney: () => refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: UNDER_REVIEW})}, pressTestPartner, UNDER_REVIEW],
        // Repeat lands on Test Partner, so the old transfer's TerraPay is
        // chosen again for the customer (withChosenPartner), and the halt
        // comes in the middle of See today's quote.
        ['a compliance review on the old partner chosen again', {quote: fixture('quote-send-100-partner-required'), repeat: {...repeated(), payout_company: TEST_PARTNER}, sendMoney: () => refusal(412, {type: COMPLIANCE_REVIEW_PENDING_TYPE, message: UNDER_REVIEW})}, pressSeeTodaysQuote, UNDER_REVIEW],
    ])('moves to the message when %s ends the page', async (_, answers, press, message) => {
        api(answers);
        await mountAttached();

        await press();

        expect(wrapper.get('[role="alert"]').element.contains(document.activeElement)).toBe(true);
        expect(document.activeElement.textContent).toBe(message);
        expect(document.activeElement.getAttribute('tabindex')).toBe('-1');
    });
});

describe('Send again: no double submit', () => {
    it('sends one Repeat however often the button is pressed while it is out', async () => {
        let settle;
        api();
        axios.post.mockImplementation((url) => (url.startsWith('/client/v1/transaction/repeat/')
            ? new Promise(resolve => { settle = () => resolve({data: repeated()}); })
            : Promise.reject(new Error(`unexpected POST ${url}`))));
        const wrapper = await mountSendAgain();

        await wrapper.get('form').trigger('submit');
        await wrapper.get('form').trigger('submit');
        expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
        await wrapper.get('form').trigger('submit');

        expect(repeatCalls()).toHaveLength(1);
        settle();
        await flushPromises();
        expect(wrapper.text()).toContain(en.transfer.sendAgain.todaysRate);
    });

    it('takes one partner at a time, and holds Continue while it re-prices', async () => {
        let settle;
        api({quote: fixture('quote-send-100-partner-required')});
        const repeatOnly = axios.post.getMockImplementation();
        axios.post.mockImplementation((url, body) => (url.startsWith('/client/v1/recipient/send-money/')
            ? new Promise(resolve => { settle = () => resolve({data: repricedWith(TEST_PARTNER)}); })
            : repeatOnly(url, body)));
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        const continueButton = wrapper.findAll('button').find(b => b.text().includes(en.transfer.sendAgain.continue));
        expect(continueButton.attributes('disabled')).toBeDefined();
        await continueButton.trigger('click');

        expect(sendMoneyCalls()).toHaveLength(1);
        expect(router.push).not.toHaveBeenCalled();
        settle();
        await flushPromises();
        expect(checkedPartner(wrapper)).toBe('Test Partner');
    });

    it('goes on to the wizard once, however often Continue is pressed', async () => {
        api();
        const wrapper = await mountSendAgain();
        await getTodaysQuote(wrapper);

        const continueButton = wrapper.findAll('button').find(b => b.text().includes(en.transfer.sendAgain.continue));
        await continueButton.trigger('click');
        await continueButton.trigger('click');

        expect(router.push).toHaveBeenCalledTimes(1);
    });
});

describe('Send again is offered on every transfer', () => {
    const listed = () => fixture('transactions-list').data[0];

    // SD-1630's ruling: every transfer, whatever became of it.
    it.each(Object.values(TransactionState))('on a %s row', (code) => {
        const payload = {...listed(), state: {...listed().state, code}};
        const wrapper = mount(ListItem, {
            props: {transaction: Transaction.getInstance(payload), niceTime: 'now'},
            global: {stubs: {RouterLink}},
        });

        const [link] = linksTo(wrapper, 'sendAgain');
        expect(link.props('to')).toEqual({name: 'sendAgain', params: {transactionId: payload.id}});
        expect(link.text()).toBe(en.account.sendAgain);
        expect(link.attributes('aria-label')).toBe(`Send again to ${payload.recipient.whole_name}`);
    });

    // The row opens its own transfer wherever it is pressed: the link to it
    // carries a span stretched over the nearest positioned box, which must be
    // the host's row (the source guard below), so nothing in ListItem may be
    // positioned around it. Send again is positioned and comes later, so it
    // paints above the span and takes its own presses. jsdom has no layout,
    // so these are the classes and the order that make it so, not a press.
    it('stretches the link to that transfer over the row, with Send again above it', () => {
        const payload = listed();
        const wrapper = mount(ListItem, {
            props: {transaction: Transaction.getInstance(payload), niceTime: 'now'},
            global: {stubs: {RouterLink}},
        });

        const [view] = linksTo(wrapper, 'viewTransaction');
        expect(view.props('to')).toEqual({name: 'viewTransaction', params: {transactionId: payload.id}});
        const stretched = view.find('span.absolute.inset-0');
        expect(stretched.exists()).toBe(true);
        expect(stretched.attributes('aria-hidden')).toBe('true');
        const positioned = [];
        // Up to the element the test mounts into, which stands in for the row.
        for (let el = stretched.element.parentElement; el; el = el.parentElement) {
            if (/(^|\s)(relative|absolute|fixed|sticky)(\s|$)/.test(el.className)) positioned.push(el.className);
        }
        expect(positioned, 'a positioned box inside the row would shrink the link to it').toEqual([]);

        const [again] = linksTo(wrapper, 'sendAgain');
        expect(again.classes()).toContain('relative');
        expect(view.element.contains(again.element)).toBe(false);
        expect(view.element.compareDocumentPosition(again.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('on the transfers list, beside the link to the transfer rather than inside it', async () => {
        axios.get.mockResolvedValue({data: fixture('transactions-list')});
        const wrapper = mount(TransactionsView, {global: {stubs: {RouterLink, Calculator: true, StatementRequestModal: true, Pagination: true}}});
        await flushPromises();

        const rows = wrapper.findAll('li');
        expect(rows).toHaveLength(fixture('transactions-list').data.length);
        for (const row of rows) {
            expect(row.classes()).toContain('relative');
            expect(row.findAll('a')).toHaveLength(2);
            expect(row.findAll('a a')).toHaveLength(0);
        }
        expect(linksTo(wrapper, 'viewTransaction')).toHaveLength(rows.length);
        expect(linksTo(wrapper, 'sendAgain')).toHaveLength(rows.length);
    });

    it.each([
        'transaction-detail',
        'transaction-detail-method-fee',
        'transaction-detail-payment-cancelled',
        'transaction-detail-payment-pending-account',
    ])('on the page of %s', async (name) => {
        installFakeEcho();
        const payload = fixture(name);
        axios.get.mockResolvedValue({data: payload});
        const wrapper = mount(ItemView, {
            props: {id: payload.id},
            global: {stubs: {...modalStubs, RouterLink, Monoova: true, ManualPayment: true, PagaPayment: true}},
        });
        await flushPromises();

        const links = linksTo(wrapper, 'sendAgain');
        expect(links).toHaveLength(1);
        expect(links[0].props('to')).toEqual({name: 'sendAgain', params: {transactionId: payload.id}});
        expect(links[0].text()).toBe(en.account.sendAgain);
    });

    // The captured pages are all still waiting for payment, so the ruling is
    // swept here over every state, paid where the state comes after payment:
    // a finished transfer is the one most often sent again.
    const AWAITING_PAYMENT = [TransactionState.CREATED, TransactionState.INITIATED, TransactionState['PENDING-PAYMENT']];

    it.each(Object.values(TransactionState))('on the page of a %s transfer', async (code) => {
        installFakeEcho();
        const payload = fixture('transaction-detail');
        payload.state = {...payload.state, code};
        if (! AWAITING_PAYMENT.includes(code)) {
            payload.payment = {...payload.payment, state: {...payload.payment.state, code: PaymentState.CAPTURED}};
        }
        axios.get.mockResolvedValue({data: payload});
        const wrapper = mount(ItemView, {
            props: {id: payload.id},
            global: {stubs: {...modalStubs, RouterLink, Monoova: true, ManualPayment: true, PagaPayment: true}},
        });
        await flushPromises();

        expect(wrapper.vm.transaction.data.state.code).toBe(code);
        const links = linksTo(wrapper, 'sendAgain');
        expect(links).toHaveLength(1);
        expect(links[0].props('to')).toEqual({name: 'sendAgain', params: {transactionId: payload.id}});
    });

    // ListItem's link to the transfer stretches over its row, so the row must
    // be positioned and must not itself be a link: a <router-link as="li">
    // renders an <a> (vue-router 4 has no `as`), and Send again inside it
    // would be a link inside a link. Every view that lists transfers is found
    // by its import, not named here.
    it('in every list, from a positioned <li> that is not itself a link', () => {
        const views = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
            const path = `${dir}/${entry.name}`;
            if (entry.isDirectory()) return views(path);
            return entry.name.endsWith('.vue') ? [path] : [];
        });
        const hosts = views('src').filter(file => readFileSync(file, 'utf8').includes("from \"@/components/Transaction/ListItem.vue\""));

        expect(hosts.sort()).toEqual(['src/views/DashboardView.vue', 'src/views/Transaction/IndexView.vue']);
        for (const file of hosts) {
            const source = readFileSync(file, 'utf8');
            const uses = [...source.matchAll(/<ListItem\b/g)];
            expect(uses.length, file).toBeGreaterThan(0);
            for (const use of uses) {
                const before = source.slice(0, use.index);
                const opening = before.slice(before.lastIndexOf('<')).match(/^<([\w-]+)[^>]*>/s);
                expect(opening?.[1], `${file}: the row around ListItem`).toBe('li');
                expect(opening[0], `${file}: the row around ListItem`).toMatch(/class="[^"]*\brelative\b/);
            }
            expect(source, file).not.toMatch(/<router-link[^>]*\bas="li"/);
        }
    });
});

describe('after Send again, in the wizard', () => {
    const wizardStubs = {
        ...modalStubs,
        Progress: true,
        RecipientListing: true,
        RecipientCardShimmer: true,
        AddRecipientWizard: true,
        QuoteDisplay: true,
        Confirm: true,
        CustomerAttributeForm: true,
        DocumentTypeItem: true,
        CategoryDescription: true,
        SpendOtpModal: true,
        TermsModal: true,
        TopUpFlow: true,
        VSelect: true,
        RadioGroup: true,
        RadioGroupOption: true,
        HeldByAction: true,
        RouterLink,
    };

    async function mountWizard(quote) {
        installFakeEcho();
        const customerStore = useCustomerStore(pinia);
        customerStore.isLoaded = true;
        customerStore.customer.data = {
            addressInformationRequired: () => false,
            pendingDocuments: [],
            isBlockedForSending: false,
        };
        axios.get.mockResolvedValue({data: quote});
        const wrapper = mount(WizardView, {props: {id: quote.id}, global: {plugins: [pinia], stubs: wizardStubs}});
        await flushPromises();

        return wrapper;
    }

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('skips the recipient steps, since the quote carries the recipient', async () => {
        const wrapper = await mountWizard(repeated());

        expect(wrapper.vm.snapshot.value).toBe('confirm');
    });

    it('asks who to send to when Repeat answered without the recipient, deleted since', async () => {
        const wrapper = await mountWizard({...repeated(), recipient: null});

        expect(wrapper.vm.snapshot.value).toBe('selectRecipient');
    });

    // The recipient can also be deleted after Repeat has answered. Confirm
    // then refuses with missing_recipient, in the console's words.
    it('goes back to the recipient step on 412 missing_recipient at Confirm', async () => {
        const wrapper = await mountWizard(repeated());
        wrapper.vm.purpose = {id: 'purpose-1', title: 'Family support'};
        wrapper.vm.paymentMethod = {id: 'pm-1', code: 'BANK-TRANSFER', providers: []};
        wrapper.vm.isStepProcessing = true;
        axios.post.mockRejectedValue(refusal(412, {type: 'missing_recipient', message: 'Recipient is not selected for this quote.'}));

        await wrapper.vm.confirmQuote();
        await flushPromises();

        expect(wrapper.vm.isStepProcessing).toBe(false);
        expect(wrapper.vm.preconditionFailedMessage).toBe('Recipient is not selected for this quote.');
        expect(wrapper.vm.snapshot.value).toBe('selectRecipient');
    });
});

describe('Send again: a transfer that will not load', () => {
    it('offers Try again once, and a way back to all transfers', async () => {
        api({detail: refusal(500, {message: 'Server Error'})});
        const wrapper = await mountSendAgain();

        expect(wrapper.text()).toContain(en.transfer.sendAgain.weCouldntLoadThisTransfer);
        expect(wrapper.findAll('button').filter(b => b.text() === en.common.tryAgain)).toHaveLength(1);
        expect(linksTo(wrapper, 'transactions').map(l => l.text())).toEqual([en.transfer.sendAgain.allTransfers]);
        expect(wrapper.find('form').exists()).toBe(false);
    });

    it('loads the transfer on Try again', async () => {
        api({detail: refusal(500, {message: 'Server Error'})});
        const wrapper = await mountSendAgain();

        api();
        await wrapper.findAll('button').find(b => b.text() === en.common.tryAgain).trigger('click');
        await flushPromises();

        expect(wrapper.get('#send-again-amount').element.value).toBe('100.00');
    });
});
