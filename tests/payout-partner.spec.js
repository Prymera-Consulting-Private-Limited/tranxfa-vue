import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {flushPromises, mount} from "@vue/test-utils";
import {createPinia, setActivePinia} from "pinia";
import axios from "axios";
import en from "@/locales/en.json";
import i18n from "@/i18n.js";
import {useCustomerStore} from "@/stores/customer.js";
import Customer from "@/models/customer.js";
import Company from "@/models/company.js";
import Quote from "@/models/quote.js";
import Recipient from "@/models/recipient.js";
import PayoutPartnerOptions from "@/components/Transaction/PayoutPartnerOptions.vue";
import {fixture} from "./fixtures.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn()}}));
vi.mock('@/router/index.js', () => ({default: {push: vi.fn()}}));

// SD-2460: the one payout partner picker, shown wherever a quote asks the
// customer to choose (require_payout_company_selection). Send again's use of
// it is in send-again.spec.js; this is the picker itself and the normal send
// flow, the calculator.
const pinia = createPinia();
setActivePinia(pinia);
const {default: Calculator} = await import("@/components/Calculator.vue");

// quote-send-100-partner-required is the captured Get Quote with the flag set
// and a second partner added by hand (tests/fixtures/README.md).
const partnerRequired = () => fixture('quote-send-100-partner-required');
const [TERRAPAY, TEST_PARTNER] = partnerRequired().payout_companies;

// The name the calculator gives the group, read from the catalogue.
const LABEL = en.calculator.payoutPartner;

// The picker's line for a partner the console did not price, read from the
// catalogue. Its words are pinned once, in send-again.spec.js, since Send
// again opens on transfers never paid; the screens here follow them.
const notThrough = (requested, partner) => i18n.global.t('transfer.payoutPartner.amountCannotGoThrough', {requested: requested.title, partner: partner.title});
const NOT_THROUGH = en.transfer.payoutPartner.amountCannotGoThrough.split('{requested}')[0].trim();

/**
 * The picker's line, read from the line itself, not the page around it: the
 * radios print every partner's name, so the page would hold both names
 * whatever the line said. A sentence built from the catalogue follows a
 * rewording that names neither partner, so the names are checked too.
 *
 * The line is about a quote, which is not a transfer until it is paid, so it
 * says who the quote is with, never that anyone will pay the money out.
 */
function expectNotThrough(wrapper, requested, partner) {
    const line = wrapper.findComponent(PayoutPartnerOptions).find('[role="status"]');

    expect(line.text()).toBe(notThrough(requested, partner));
    expect(line.text()).toContain(requested.title);
    expect(line.text()).toContain(partner.title);
    expect(line.text()).not.toMatch(/\b(will pay|pays? it out|paid)\b/i);
}

const company = (data) => Company.getInstance(data);
const radios = (wrapper) => wrapper.findAll('[role="radio"]');
const checkedPartner = (wrapper) => radios(wrapper).find(r => r.attributes('aria-checked') === 'true')?.text();
const radioFor = (wrapper, partner) => radios(wrapper).find(r => r.text() === partner.title);

describe('the payout partner picker', () => {
    const mountPicker = (props) => mount(PayoutPartnerOptions, {
        props: {partners: [company(TERRAPAY), company(TEST_PARTNER)], label: LABEL, ...props},
    });

    it('lists every partner and checks the quote\'s own, matched by id', () => {
        // Every re-price hands back a new Company for the same partner.
        const wrapper = mountPicker({modelValue: company(TEST_PARTNER)});

        expect(radios(wrapper).map(r => r.text())).toEqual(['TerraPay', 'Test Partner']);
        expect(checkedPartner(wrapper)).toBe('Test Partner');
        expect(wrapper.get('[role="radiogroup"]').attributes('aria-label')).toBe(LABEL);
    });

    it('hands the choice up and does not check it itself', async () => {
        const wrapper = mountPicker({modelValue: company(TERRAPAY)});

        await radioFor(wrapper, TEST_PARTNER).trigger('click');

        expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
        expect(wrapper.emitted('update:modelValue')[0][0].id).toBe(TEST_PARTNER.id);
        expect(checkedPartner(wrapper)).toBe('TerraPay');
    });

    it('asks for nothing when the partner already chosen is pressed', async () => {
        const wrapper = mountPicker({modelValue: company(TERRAPAY)});

        await radioFor(wrapper, TERRAPAY).trigger('click');

        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('takes no choice while the host re-prices', async () => {
        const wrapper = mountPicker({modelValue: company(TERRAPAY), disabled: true});

        await radioFor(wrapper, TEST_PARTNER).trigger('click');

        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
        expect(radioFor(wrapper, TEST_PARTNER).attributes('aria-disabled')).toBe('true');
    });

    // SD-1753: the console keeps a chosen partner only while it can pay the
    // amount, and replaces it without a word otherwise.
    it('says so when the choice came back replaced', () => {
        const wrapper = mountPicker({modelValue: company(TERRAPAY), requested: company(TEST_PARTNER)});

        expectNotThrough(wrapper, TEST_PARTNER, TERRAPAY);
    });

    // The pressed partner keeps the focus, so a selected look that follows
    // focus shows two partners chosen. jsdom has no :focus-visible to speak
    // of, so this pins the fill and not the keyboard's outline.
    it('gives only the partner the quote is priced with the selected look', async () => {
        const wrapper = mount(PayoutPartnerOptions, {
            attachTo: document.body,
            props: {partners: [company(TERRAPAY), company(TEST_PARTNER)], label: LABEL, modelValue: company(TERRAPAY)},
        });

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await wrapper.setProps({requested: company(TEST_PARTNER)});

        expect(document.activeElement).toBe(radioFor(wrapper, TEST_PARTNER).element);
        expect(radios(wrapper).filter(r => r.classes('bg-brand-50')).map(r => r.text())).toEqual(['TerraPay']);
        wrapper.unmount();
    });

    it('says nothing while re-pricing, when the choice stood, or for a partner this corridor never offered', () => {
        const elsewhere = {id: 'another-partner', code: 'ELSEWHERE', title: 'Elsewhere'};

        expect(mountPicker({modelValue: company(TERRAPAY), requested: company(TEST_PARTNER), disabled: true}).find('[role="status"]').exists()).toBe(false);
        expect(mountPicker({modelValue: company(TEST_PARTNER), requested: company(TEST_PARTNER)}).find('[role="status"]').exists()).toBe(false);
        expect(mountPicker({modelValue: company(TERRAPAY), requested: company(elsewhere)}).find('[role="status"]').exists()).toBe(false);
    });
});

describe('the picker in the calculator', () => {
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

    /**
     * Get Quote, answering with the partner the console would keep: the one
     * named, unless `replaces` says it cannot pay and names the one instead.
     */
    function quoteApi({base = partnerRequired, replaces = {}} = {}) {
        axios.get.mockImplementation(async (url, config) => {
            const data = base();
            const named = data.payout_companies?.find(p => p.id === config?.params?.payout_company_id);
            if (named) {
                data.payout_company = replaces[named.id] ?? named;
            }
            return {status: 200, data};
        });
    }

    async function mountCalculator(props = {}) {
        const store = useCustomerStore(pinia);
        store.isLoaded = true;
        store.customer.data = Customer.getInstance(fixture('profile-05-onboarded'));
        const wrapper = mount(Calculator, {props, global: {plugins: [pinia], stubs}});
        await flushPromises();

        return wrapper;
    }

    const lastGetParams = () => axios.get.mock.calls.at(-1)[1].params;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    // The console lists every partner on the corridor whether it asks or not,
    // so only the flag tells the two apart. The captured quote-send-100 lists
    // a single one, which would be hidden anyway.
    it.each([
        ['with its one partner', () => fixture('quote-send-100')],
        ['though it lists several partners', () => ({...partnerRequired(), require_payout_company_selection: false})],
    ])('is not shown where the corridor does not ask, %s', async (_, base) => {
        quoteApi({base});
        const wrapper = await mountCalculator();

        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain(en.calculator.payoutPartner);
    });

    // One partner is no choice. The quote is priced with them already, and is
    // saved with them.
    it('is not shown for a single partner, who still goes with the saved quote', async () => {
        quoteApi({base: () => ({...partnerRequired(), payout_companies: [TERRAPAY]})});
        const wrapper = await mountCalculator();

        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain(en.calculator.payoutPartner);
        axios.post.mockResolvedValue({data: fixture('quote-saved')});
        await wrapper.get('form').trigger('submit');
        await flushPromises();

        expect(axios.post.mock.calls.at(-1)[0]).toBe('/client/v1/quote');
        expect(axios.post.mock.calls.at(-1)[1].payout_company_id).toBe(TERRAPAY.id);
    });

    it('is shown where it asks, with the quote\'s partner checked', async () => {
        quoteApi();
        const wrapper = await mountCalculator();

        expect(wrapper.text()).toContain(en.calculator.payoutPartner);
        expect(radios(wrapper).map(r => r.text())).toEqual(['TerraPay', 'Test Partner']);
        expect(checkedPartner(wrapper)).toBe('TerraPay');
    });

    it('re-prices with the chosen partner at once', async () => {
        quoteApi();
        const wrapper = await mountCalculator();
        axios.get.mockClear();

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(axios.get).toHaveBeenCalledTimes(1);
        expect(lastGetParams().payout_company_id).toBe(TEST_PARTNER.id);
        expect(checkedPartner(wrapper)).toBe('Test Partner');
    });

    it('saves the quote with the partner it was priced with', async () => {
        quoteApi();
        const wrapper = await mountCalculator();
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();
        axios.post.mockResolvedValue({data: fixture('quote-saved')});

        await wrapper.get('form').trigger('submit');
        await flushPromises();

        expect(axios.post.mock.calls.at(-1)[0]).toBe('/client/v1/quote');
        expect(axios.post.mock.calls.at(-1)[1].payout_company_id).toBe(TEST_PARTNER.id);
    });

    it('shows the partner the quote came back with, and says why, when the choice was replaced', async () => {
        quoteApi({replaces: {[TEST_PARTNER.id]: TERRAPAY}});
        const wrapper = await mountCalculator();

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expectNotThrough(wrapper, TEST_PARTNER, TERRAPAY);
    });

    // Send money saves the quote on screen, so it goes with the partner the
    // console priced and never the one pressed, which the screen has just said
    // cannot take the amount. The recipient's Send posts the same quote.
    it.each([
        ['with no recipient', () => ({}), () => '/client/v1/quote'],
        ['to a recipient', () => ({recipient: Recipient.getInstance(fixture('recipient-detail'))}), () => `/client/v1/recipient/send-money/${fixture('recipient-detail').id}`],
    ])('saves the partner the console put in place of the one pressed, %s', async (_, props, url) => {
        quoteApi({replaces: {[TEST_PARTNER.id]: TERRAPAY}});
        const wrapper = await mountCalculator(props());
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();
        expect(checkedPartner(wrapper)).toBe('TerraPay');
        axios.post.mockResolvedValue({data: fixture('quote-saved')});

        await wrapper.get('form').trigger('submit');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post.mock.calls[0][0]).toBe(url());
        expect(axios.post.mock.calls[0][1].payout_company_id).toBe(TERRAPAY.id);
    });

    // The console keeps a chosen partner while it can pay the amount, so the
    // choice is asked for again rather than the replacement that came back.
    it('asks for the chosen partner again on the next amount', async () => {
        quoteApi({replaces: {[TEST_PARTNER.id]: TERRAPAY}});
        const wrapper = await mountCalculator();
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();
        axios.get.mockClear();

        wrapper.getComponent({name: 'MoneyInput'}).vm.$emit('update:amount', 50);
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();

        expect(lastGetParams().payout_company_id).toBe(TEST_PARTNER.id);
    });

    // A refused re-quote decided nothing about the partner: the quote on
    // screen is the last good one, for the partner it was asked for.
    it('says nothing about the partner when the re-quote was refused, and still asks for them next', async () => {
        quoteApi();
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValueOnce({response: {status: 422, data: {errors: {amount: ['The amount field must be a number.']}}}});

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expect(wrapper.text()).toContain('The amount field must be a number.');
        expect(wrapper.text()).not.toContain(NOT_THROUGH);

        wrapper.getComponent({name: 'MoneyInput'}).vm.$emit('update:amount', 50);
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();

        expect(lastGetParams().payout_company_id).toBe(TEST_PARTNER.id);
        expect(checkedPartner(wrapper)).toBe('Test Partner');
    });

    // Only a quote that came back says anything of a partner. Refused on the
    // partner itself, the console has said nothing about whether the amount
    // can go through them.
    it('says nothing of the partner when the request is refused on the partner itself', async () => {
        quoteApi();
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValueOnce({response: {status: 422, data: {message: 'Invalid payout company.', errors: {payout_company_id: ['Invalid payout company.']}}}});

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();

        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expect(wrapper.text()).not.toContain(NOT_THROUGH);
    });

    // A request refused outright decides nothing about any partner, so the
    // line about one put in another's place before goes: kept beside an
    // amount refused outright, it would name a quote for an amount that
    // cannot be sent at all.
    it('says nothing of the partner beside a later amount refused outright, after the choice was replaced', async () => {
        const LIMIT = 'You have reached your sending limit for this period. You cannot send more at the moment. Need a higher limit? please contact our customer support team.';
        quoteApi({replaces: {[TEST_PARTNER.id]: TERRAPAY}});
        const wrapper = await mountCalculator();
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();
        expectNotThrough(wrapper, TEST_PARTNER, TERRAPAY);
        axios.get.mockRejectedValueOnce({response: {status: 422, data: {message: LIMIT, errors: {send_amount: [LIMIT]}}}});

        wrapper.getComponent({name: 'MoneyInput'}).vm.$emit('update:amount', 5000);
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();

        expect(wrapper.findAllComponents({name: 'MoneyInput'}).flatMap(field => field.props('errors'))).toEqual([LIMIT]);
        expect(wrapper.text()).not.toContain(NOT_THROUGH);
    });

    // Not a 422 alone. A failure with a message, or one that never reached
    // the console, puts its panel in place of the whole form, picker and all,
    // so no line can stand beside it. A gateway's 503 page carries no message
    // for that panel, so the form stays up with the old quote, and the line
    // would stay with it.
    it('says nothing of the partner after a 503 with no message of its own, after the choice was replaced', async () => {
        quoteApi({replaces: {[TEST_PARTNER.id]: TERRAPAY}});
        const wrapper = await mountCalculator();
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();
        expectNotThrough(wrapper, TEST_PARTNER, TERRAPAY);
        axios.get.mockRejectedValueOnce({response: {status: 503, data: '<html><body><h1>503 Service Temporarily Unavailable</h1></body></html>'}});

        wrapper.getComponent({name: 'MoneyInput'}).vm.$emit('update:amount', 5000);
        await vi.advanceTimersByTimeAsync(300);
        await flushPromises();

        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(true);
        expect(wrapper.text()).not.toContain(NOT_THROUGH);
    });

    // The quote on screen stands when a partner pressed is refused the
    // amount, priced with the partner it already had, and Send money saves
    // that quote: the refusal beside the amount does not hold Send at the
    // amount on screen.
    it('still sends the quote on screen, with its partner, once a partner pressed is refused the amount', async () => {
        quoteApi();
        const wrapper = await mountCalculator();
        axios.get.mockRejectedValueOnce({response: {status: 422, data: {message: 'Amount is too big.', errors: {send_amount: ['Amount is too big.']}}}});
        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();
        expect(checkedPartner(wrapper)).toBe('TerraPay');
        expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
        axios.post.mockResolvedValue({data: fixture('quote-saved')});

        await wrapper.get('form').trigger('submit');
        await flushPromises();

        expect(axios.post).toHaveBeenCalledTimes(1);
        expect(axios.post.mock.calls[0][0]).toBe('/client/v1/quote');
        expect(axios.post.mock.calls[0][1].payout_company_id).toBe(TERRAPAY.id);
    });

    it('stays on screen while it re-prices, and takes no second choice', async () => {
        quoteApi();
        const wrapper = await mountCalculator();
        let settle;
        axios.get.mockImplementationOnce(() => new Promise(resolve => {
            settle = () => resolve({status: 200, data: {...partnerRequired(), payout_company: TEST_PARTNER}});
        }));

        await radioFor(wrapper, TEST_PARTNER).trigger('click');
        await flushPromises();
        expect(wrapper.find('[role="radiogroup"]').exists()).toBe(true);
        expect(radioFor(wrapper, TERRAPAY).attributes('aria-disabled')).toBe('true');
        await radioFor(wrapper, TERRAPAY).trigger('click');

        expect(axios.get).toHaveBeenCalledTimes(2);
        settle();
        await flushPromises();
        expect(checkedPartner(wrapper)).toBe('Test Partner');
    });
});

describe('the Get Quote mapping the picker reads', () => {
    it('reads the flag and the partners, each as id, code and title', () => {
        const quote = Quote.getInstance(partnerRequired());

        expect(quote.requirePayoutCompanySelection).toBe(true);
        expect(quote.payoutCompanies.map(c => [c.id, c.code, c.title])).toEqual([
            [TERRAPAY.id, 'TERRA_PAY', 'TerraPay'],
            [TEST_PARTNER.id, 'TEST_PARTNER', 'Test Partner'],
        ]);
    });
});
