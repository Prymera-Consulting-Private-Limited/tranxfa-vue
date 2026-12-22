import {afterEach, describe, expect, it, vi} from "vitest";
import {ref} from "vue";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), defaults: {}, interceptors: {request: {use: vi.fn()}, response: {use: vi.fn()}}}}));

// SD-2397: flights are licensed apart from hotels, so each product brings its
// own two tabs and neither drags the other in. The tabs follow the
// installation's licence (value_added_services), never a flag.
describe('the travel tabs in the header', () => {
    afterEach(() => {
        vi.doUnmock('@/router/index.js');
        vi.resetModules();
    });

    const names = navigation => navigation.map(item => item.name);

    it('lists no flight tabs when the licence does not carry flights', async () => {
        const navigation = await headerNavigation(['HOTELS']);

        expect(names(navigation)).toContain('Hotels');
        expect(names(navigation)).not.toContain('Flights');
        expect(names(navigation)).not.toContain('Flight bookings');
    });

    it('lists flights and flight bookings alone when the licence carries only flights', async () => {
        const navigation = await headerNavigation(['FLIGHTS']);

        expect(names(navigation)).not.toContain('Hotels');
        expect(navigation.filter(item => item.href.startsWith('flight')).map(item => [item.name, item.href])).toEqual([
            ['Flights', 'flights'],
            ['Flight bookings', 'flightBookings'],
        ]);
    });

    it('lists both products, hotels first, when the licence carries both', async () => {
        const navigation = await headerNavigation(['HOTELS', 'FLIGHTS']);

        expect(names(navigation).filter(name => ['Hotels', 'Bookings', 'Flights', 'Flight bookings'].includes(name)))
            .toEqual(['Hotels', 'Bookings', 'Flights', 'Flight bookings']);
    });

    // One flight booking is not the bookings list, so its route name lights no
    // tab. The page names its tab in meta.navItem (router-contract.spec.js
    // checks that every flight page does), and the header lights that one.
    it('lights the tab the current page names', async () => {
        const lit = async route => (await headerNavigation(['FLIGHTS'], route))
            .filter(item => item.current)
            .map(item => item.name);

        expect(await lit({name: 'flightBooking', meta: {navItem: 'flightBookings'}})).toEqual(['Flight bookings']);
        expect(await lit({name: 'flightQuote', meta: {navItem: 'flights'}})).toEqual(['Flights']);
        expect(await lit({name: 'flights', meta: {}})).toEqual(['Flights']);
        expect(await lit({name: 'dashboard', meta: {}}), 'a page that names no flight tab lights none').not.toContain('Flights');
    });
});

/**
 * The header's navigation, for an installation licensed for these products,
 * on this route. The tabs are a computed inside Header.vue; mounting it is
 * the only way to read them as the customer gets them.
 *
 * @param {string[]} licensedProducts
 * @param {{name: string, meta: object}} route
 */
async function headerNavigation(licensedProducts, route = {name: 'dashboard', meta: {}}) {
    vi.resetModules();
    vi.doMock('@/router/index.js', () => ({default: {currentRoute: ref(route), push: vi.fn()}}));

    const axios = (await import('axios')).default;
    axios.get.mockResolvedValue({data: {is_available: true, active_window: null, upcoming_window: null, value_added_services: licensedProducts}});
    const {refreshServiceStatus} = await import('@/composables/service_status.js');
    await refreshServiceStatus();

    const {createPinia, setActivePinia} = await import('pinia');
    setActivePinia(createPinia());
    const {mount} = await import('@vue/test-utils');
    const {default: Header} = await import('@/components/Header.vue');

    const wrapper = mount(Header, {
        global: {stubs: {RouterLink: {template: '<a><slot /></a>'}, BrandLogo: true, Teleport: true}},
    });
    const navigation = wrapper.vm.navigation;
    wrapper.unmount();

    return navigation;
}
