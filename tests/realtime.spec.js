import {afterEach, describe, expect, it, vi} from "vitest";
import {readdirSync, readFileSync} from "node:fs";
import {customerChannel, leaveCustomerChannel, privateChannelsEnabled, pusherEchoOptions, sanctumAuthorizer} from "@/realtime.js";
import {installFakeEcho} from "./helpers.js";

vi.mock('axios', () => ({default: {get: vi.fn(), post: vi.fn(), defaults: {}}}));

const ENDPOINT = 'https://api.example/client/v1/broadcasting/auth';

describe('the production Echo options', () => {
    const base = {VITE_PUSHER_APP_KEY: 'key', VITE_PUSHER_APP_CLUSTER: 'ap4'};

    it('talks to pusher.com by default over TLS', () => {
        const options = pusherEchoOptions(base);
        expect(options).toMatchObject({broadcaster: 'pusher', key: 'key', cluster: 'ap4', forceTLS: true});
        expect(options.wsHost).toBeUndefined();
        expect(options.authorizer).toBeUndefined();
    });

    // Every deployment sets VITE_PUSHER_HOST to Pusher's REST host, read off
    // the live bundles on 17 Dec 2026. api-ap4.pusher.com answers a websocket
    // with 404 where ws-ap4.pusher.com answers 101, so a build that connected
    // there would get no live updates at all.
    it('connects by cluster whatever VITE_PUSHER_HOST says', () => {
        for (const host of ['api-ap4.pusher.com', 'https://api-eu.pusher.com/']) {
            const options = pusherEchoOptions({...base, VITE_PUSHER_HOST: host, VITE_PUSHER_PORT: '443', VITE_PUSHER_SCHEME: 'https'});
            expect(options).toEqual({broadcaster: 'pusher', key: 'key', cluster: 'ap4', forceTLS: true});
        }
    });

    it('authorises private channels through the API when an endpoint is set', () => {
        const options = pusherEchoOptions({...base, VITE_BROADCAST_AUTH_ENDPOINT: ENDPOINT});
        expect(options.authorizer).toBeTypeOf('function');
    });
});

describe('the authoriser', () => {
    it('posts the socket and channel to the endpoint with the app session', async () => {
        const http = {post: vi.fn().mockResolvedValue({data: {auth: 'sig'}})};
        const callback = vi.fn();

        sanctumAuthorizer(ENDPOINT, http)({name: 'private-client-payment.p1'}).authorize('123.456', callback);
        await Promise.resolve();

        expect(http.post).toHaveBeenCalledWith(ENDPOINT, {socket_id: '123.456', channel_name: 'private-client-payment.p1'});
        expect(callback).toHaveBeenCalledWith(null, {auth: 'sig'});
    });

    it('tells pusher when the API refuses', async () => {
        const refused = new Error('403');
        const http = {post: vi.fn().mockRejectedValue(refused)};
        const callback = vi.fn();

        sanctumAuthorizer(ENDPOINT, http)({name: 'private-x'}).authorize('1.1', callback);
        await Promise.resolve();
        await Promise.resolve();

        expect(callback).toHaveBeenCalledWith(refused, null);
    });
});

// Customer, payment and transaction events rode public channels named only
// by a UUID. They go private the moment the deployment can authorise them.
describe('customer channels', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('stay public until the deployment can authorise them', () => {
        vi.stubEnv('VITE_BROADCAST_AUTH_ENDPOINT', '');
        installFakeEcho();

        expect(privateChannelsEnabled()).toBe(false);
        customerChannel('client-payment.p1');
        expect(globalThis.Echo.channel).toHaveBeenCalledWith('client-payment.p1');
        expect(globalThis.Echo.private).not.toHaveBeenCalled();
    });

    it('are private once it can', () => {
        vi.stubEnv('VITE_BROADCAST_AUTH_ENDPOINT', ENDPOINT);
        installFakeEcho();

        expect(privateChannelsEnabled()).toBe(true);
        customerChannel('client-payment.p1');
        expect(globalThis.Echo.private).toHaveBeenCalledWith('client-payment.p1');
        expect(globalThis.Echo.channel).not.toHaveBeenCalled();
    });

    it('leave by the name they joined with, whichever form it took', () => {
        installFakeEcho();
        leaveCustomerChannel('client-payment.p1');
        expect(globalThis.Echo.leave).toHaveBeenCalledWith('client-payment.p1');
    });
});

// SD-2391. From console 2026.12.6 (SD-1295) the API sends customer events on
// private channels only. A screen that calls Echo itself instead of going
// through customerChannel() either stays public and hears nothing, or asks for
// a private channel with no authoriser and is refused. The bookings page did
// the second for months, under a name nothing sent on.
//
// This reads the source, so it sees only a direct `Echo.` call. It cannot see
// Echo reached through another name (`const echo = window.Echo`), and it says
// nothing about whether a channel name is one the API sends on.
describe('every screen', () => {
    const sourceFiles = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) return sourceFiles(path);
        return /\.(?:js|vue)$/.test(entry.name) ? [path] : [];
    });

    const CALLS_ECHO = /\bEcho\.(?:channel|private|leaveChannel|leave)\(/;

    it('subscribes and leaves through the realtime helpers', () => {
        const offenders = sourceFiles('src')
            .filter(file => file !== 'src/realtime.js')
            .filter(file => CALLS_ECHO.test(readFileSync(file, 'utf8')));

        expect(offenders, 'use customerChannel() and leaveCustomerChannel() from src/realtime.js').toEqual([]);
    });
});
