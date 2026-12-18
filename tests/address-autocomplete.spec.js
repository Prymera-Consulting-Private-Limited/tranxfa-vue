import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {flushPromises, mount} from "@vue/test-utils";
import {createPinia, setActivePinia} from "pinia";
import {fixture} from "./fixtures.js";
import PlacesAddress from "@/models/places_address.js";
import Customer from "@/models/customer.js";
import {addressAutocompleteEnabled, googleMapsApiKey} from "@/feature_flags.js";

// Google answers with typed parts, not lines. These are the shapes the Places
// API (New) returns for the three cases that differ: an ordinary street
// address, a UK one with no locality, and a named building with no street.
const part = (longText, ...types) => ({longText, shortText: longText, types});

const MELBOURNE = [
    part('1', 'street_number'),
    part('Collins Street', 'route'),
    part('Melbourne', 'locality', 'political'),
    part('Victoria', 'administrative_area_level_1', 'political'),
    part('Australia', 'country', 'political'),
    part('3000', 'postal_code'),
];

const LONDON = [
    part('10', 'street_number'),
    part('Downing Street', 'route'),
    part('London', 'postal_town'),
    part('England', 'administrative_area_level_1', 'political'),
    part('SW1A 2AA', 'postal_code'),
];

describe('PlacesAddress', () => {
    it('maps a street address onto the profile attributes', () => {
        expect(PlacesAddress.getInstance(MELBOURNE).toAttributes()).toEqual({
            'address.address_line_1': '1 Collins Street',
            'address.city': 'Melbourne',
            'address.region': 'Victoria',
            'address.postcode': '3000',
        });
    });

    it('writes the state in full, not as its abbreviation', () => {
        const components = MELBOURNE.map(c => c.types.includes('administrative_area_level_1')
            ? {...c, shortText: 'VIC'} : c);

        expect(PlacesAddress.getInstance(components).region).toBe('Victoria');
    });

    it('finds the city under postal_town where there is no locality', () => {
        expect(PlacesAddress.getInstance(LONDON).city).toBe('London');
    });

    it('falls back to the suggestion text for a place with no street', () => {
        const components = [part('Melbourne', 'locality'), part('3000', 'postal_code')];

        expect(PlacesAddress.getInstance(components, 'Federation Square').addressLine1).toBe('Federation Square');
    });

    it('clears a part Google did not send, so the old value cannot linger', () => {
        const components = MELBOURNE.filter(c => ! c.types.includes('postal_code'));

        expect(PlacesAddress.getInstance(components).toAttributes()['address.postcode']).toBe('');
    });

    it('never touches line 2, which only the customer knows', () => {
        expect(PlacesAddress.getInstance(MELBOURNE).toAttributes()).not.toHaveProperty('address.address_line_2');
    });
});

describe('the Google key is the switch', () => {
    afterEach(() => vi.unstubAllEnvs());

    it.each([undefined, '', '   '])('is off when the key is %j', (value) => {
        vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', value);

        expect(googleMapsApiKey()).toBeNull();
        expect(addressAutocompleteEnabled()).toBe(false);
    });

    it('is on when a key is set, and hands it over trimmed', () => {
        vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', ' AIza-test ');

        expect(googleMapsApiKey()).toBe('AIza-test');
        expect(addressAutocompleteEnabled()).toBe(true);
    });
});

describe('useGooglePlacesUtils', () => {
    const fetchAutocompleteSuggestions = vi.fn();
    const fetchFields = vi.fn();
    const tokens = [];

    class AutocompleteSessionToken {
        constructor() {
            tokens.push(this);
        }
    }

    const prediction = (placeId, main, secondary) => ({
        placeId,
        mainText: {text: main},
        secondaryText: {text: secondary},
        toPlace: () => ({fetchFields, addressComponents: MELBOURNE}),
    });

    beforeEach(() => {
        vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIza-test');
        tokens.length = 0;
        fetchFields.mockReset().mockResolvedValue({});
        fetchAutocompleteSuggestions.mockReset().mockResolvedValue({
            suggestions: [{placePrediction: prediction('p1', '1 Collins Street', 'Melbourne VIC, Australia')}],
        });
        // With importLibrary already present the loader adds no script tag.
        window.google = {maps: {importLibrary: vi.fn(async () => ({AutocompleteSessionToken, AutocompleteSuggestion: {fetchAutocompleteSuggestions}}))}};
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        delete window.google;
    });

    it('searches addresses in the customer country only', async () => {
        const {useGooglePlacesUtils} = await import('@/composables/google_places_utils.js');

        const result = await useGooglePlacesUtils().suggest('1 Collins', 'AU');

        expect(fetchAutocompleteSuggestions.mock.calls[0][0]).toMatchObject({
            input: '1 Collins',
            includedRegionCodes: ['au'],
            includedPrimaryTypes: expect.arrayContaining(['street_address']),
        });
        expect(result).toEqual([expect.objectContaining({id: 'p1', mainText: '1 Collins Street', secondaryText: 'Melbourne VIC, Australia'})]);
    });

    it('bills keystrokes and the pick as one session, then starts a new one', async () => {
        const {useGooglePlacesUtils} = await import('@/composables/google_places_utils.js');
        const places = useGooglePlacesUtils();

        const [first] = await places.suggest('1 Col', 'AU');
        await places.suggest('1 Collins', 'AU');
        const address = await places.resolve(first);
        await places.suggest('2 Collins', 'AU');

        const used = fetchAutocompleteSuggestions.mock.calls.map(([request]) => request.sessionToken);
        expect(used[0]).toBe(used[1]);
        expect(used[2]).not.toBe(used[0]);
        expect(fetchFields).toHaveBeenCalledWith({fields: ['addressComponents']});
        expect(address.city).toBe('Melbourne');
    });
});

describe('loadGoogleMaps', () => {
    afterEach(() => {
        document.head.querySelectorAll('script[src*="maps.googleapis.com"]').forEach(tag => tag.remove());
        delete window.google;
        vi.resetModules();
    });

    it('waits for Google to call back, not for the script tag to load', async () => {
        vi.resetModules();
        const {loadGoogleMaps} = await import('@/composables/script_loader.js');
        const ready = vi.fn();

        loadGoogleMaps('AIza-test').then(ready);
        const script = document.head.querySelector('script[src*="maps.googleapis.com"]');

        // The load event fires while importLibrary is still missing. Resolving
        // here failed every customer's first search.
        script.dispatchEvent(new Event('load'));
        await flushPromises();
        expect(ready).not.toHaveBeenCalled();

        window[new URL(script.src).searchParams.get('callback')]();
        await flushPromises();
        expect(ready).toHaveBeenCalledOnce();
    });

    it('can be tried again after the script fails to load', async () => {
        vi.resetModules();
        const {loadGoogleMaps} = await import('@/composables/script_loader.js');
        const tag = () => document.head.querySelector('script[src*="maps.googleapis.com"]');

        const first = loadGoogleMaps('AIza-test');
        tag().dispatchEvent(new Event('error'));
        await expect(first).rejects.toThrow('Could not load');

        const second = loadGoogleMaps('AIza-test');
        window[new URL(tag().src).searchParams.get('callback')]();
        await expect(second).resolves.toBeUndefined();
    });
});

describe('highlightParts', () => {
    it('marks the typed run and keeps the rest', async () => {
        const {highlightParts} = await import('@/composables/google_places_utils.js');

        expect(highlightParts('1 Collins Street', [{startOffset: 0, endOffset: 9}])).toEqual([
            {text: '1 Collins', match: true},
            {text: ' Street', match: false},
        ]);
    });

    it('survives matches out of order, overlapping or past the end', async () => {
        const {highlightParts} = await import('@/composables/google_places_utils.js');

        const parts = highlightParts('1 Collins Street', [{startOffset: 10, endOffset: 99}, {startOffset: 0, endOffset: 1}, {startOffset: 0, endOffset: 1}]);

        expect(parts.map(p => p.text).join('')).toBe('1 Collins Street');
        expect(parts.filter(p => p.match).map(p => p.text)).toEqual(['1', 'Street']);
    });

    it('returns the text whole when Google sent no matches', async () => {
        const {highlightParts} = await import('@/composables/google_places_utils.js');

        expect(highlightParts('1 Collins Street', undefined)).toEqual([{text: '1 Collins Street', match: false}]);
    });
});

describe('the search box after a pick', () => {
    const LABELS = {
        'address.address_line_1': 'Address Line 1',
        'address.address_line_2': 'Address Line 2',
        'address.city': 'City',
        'address.region': 'State',
        'address.postcode': 'Postcode',
    };

    const mountPicked = async (components) => {
        vi.doMock('@/composables/google_places_utils.js', async (original) => ({
            ...(await original()),
            useGooglePlacesUtils: () => ({
                suggest: vi.fn(),
                resolve: vi.fn(async () => PlacesAddress.getInstance(components)),
            }),
        }));
        vi.resetModules();
        const AddressAutocomplete = (await import('@/components/CustomerAttribute/AddressAutocomplete.vue')).default;
        const wrapper = mount(AddressAutocomplete, {props: {regionCode: 'AU', countryName: 'Australia', fieldLabels: LABELS}});

        // The combobox's own selection path, without driving its keyboard.
        await wrapper.findComponent({name: 'Combobox'}).vm.$emit('update:modelValue', {id: 'p1', mainText: '1 Collins Street'});
        await flushPromises();

        return wrapper;
    };

    afterEach(() => {
        vi.doUnmock('@/composables/google_places_utils.js');
        vi.resetModules();
    });

    it('shows the address and ticks every field it filled, in the backend words', async () => {
        const wrapper = await mountPicked(MELBOURNE);

        expect(wrapper.text()).toContain('1 Collins Street, Melbourne, Victoria 3000');
        expect(wrapper.findAll('li').map(li => li.text())).toEqual(['Address Line 1', 'City', 'State', 'Postcode']);
        expect(wrapper.emitted('customer:address:selected')).toHaveLength(1);
    });

    it('names a field Google could not supply', async () => {
        const wrapper = await mountPicked(MELBOURNE.filter(c => ! c.types.includes('postal_code')));

        const chips = wrapper.findAll('li');

        expect(chips.at(-1).findAll('span').map(s => s.text())).toEqual(['Postcode', 'Please fill in']);
        expect(chips.slice(0, -1).every(chip => ! chip.text().includes('Please fill in'))).toBe(true);
    });

    it('goes back to searching on Change, without clearing anything', async () => {
        const wrapper = await mountPicked(MELBOURNE);

        await wrapper.find('button').trigger('click');

        expect(wrapper.find('input').exists()).toBe(true);
        expect(wrapper.emitted('customer:address:selected')).toHaveLength(1);
    });
});

describe('the address form', () => {
    let CustomerAttributeForm;
    let AddressAutocomplete;

    beforeEach(async () => {
        setActivePinia(createPinia());
        const {useCustomerStore} = await import('@/stores/customer.js');
        useCustomerStore().customer.data = Customer.getInstance(fixture('signup'));
        CustomerAttributeForm = (await import('@/components/Customer/CustomerAttributeForm.vue')).default;
        AddressAutocomplete = (await import('@/components/CustomerAttribute/AddressAutocomplete.vue')).default;
    });

    afterEach(() => vi.unstubAllEnvs());

    const mountForm = () => mount(CustomerAttributeForm, {
        props: {categories: 'address', showLoading: false},
        global: {stubs: {AddressAutocomplete: true}},
    });

    it('is unchanged on a deployment without a key', () => {
        vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');

        expect(mountForm().findComponent(AddressAutocomplete).exists()).toBe(false);
    });

    it('fills the fields from a picked address and leaves line 2 alone', async () => {
        vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIza-test');
        const wrapper = mountForm();
        const value = (name) => wrapper.find(`input[name="${name}"]`).element.value;

        await wrapper.find('input[name="address.address_line_2"]').setValue('Unit 4');
        const search = wrapper.findComponent(AddressAutocomplete);
        expect(search.props('regionCode')).toBe('AU');

        search.vm.$emit('customer:address:selected', PlacesAddress.getInstance(MELBOURNE));
        await flushPromises();

        expect(value('address.address_line_1')).toBe('1 Collins Street');
        expect(value('address.address_line_2')).toBe('Unit 4');
        expect(value('address.city')).toBe('Melbourne');
        expect(value('address.region')).toBe('Victoria');
        expect(value('address.postcode')).toBe('3000');
    });
});
