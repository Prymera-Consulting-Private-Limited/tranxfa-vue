/**
 * Realtime (Laravel Echo) configuration and the channel helpers the customer
 * screens use.
 *
 * Customer, payment and transaction events rode public channels named only by
 * UUID, and the production Echo had no authorisation endpoint, so private
 * channels could not have been used even where the code asked for them. From
 * console 2026.12.6 (SD-1295) the API sends these events on private channels
 * only and authorises each subscription itself. Until that endpoint is
 * configured here the customer channels stay public, so the cut-over is a
 * deployment setting rather than a release.
 */
import axios from "axios";

/**
 * @returns {string|null} where subscriptions are authorised, e.g.
 *   https://api.example/client/v1/broadcasting/auth
 */
export function broadcastAuthEndpoint() {
    const value = String(import.meta.env.VITE_BROADCAST_AUTH_ENDPOINT ?? '').trim();

    return value.length ? value : null;
}

/**
 * Whether customer-scoped channels are subscribed as private channels.
 *
 * @returns {boolean}
 */
export function privateChannelsEnabled() {
    return broadcastAuthEndpoint() !== null;
}

/**
 * Authorises a private channel through the API with the same cookie session
 * and XSRF header every other request carries. Pusher's built-in authoriser
 * sends neither across origins.
 *
 * @param {string} endpoint
 * @param {typeof axios} http
 * @returns {Function} a pusher-js authorizer generator
 */
export function sanctumAuthorizer(endpoint, http = axios) {
    return (channel) => ({
        authorize: (socketId, callback) => {
            http.post(endpoint, {socket_id: socketId, channel_name: channel.name})
                .then(response => callback(null, response.data))
                .catch(error => callback(error, null));
        },
    });
}

/**
 * The options the production Echo is built with.
 *
 * The websocket host comes from the cluster alone. Every deployment sets
 * VITE_PUSHER_HOST, but to Pusher's REST API host (api-<cluster>.pusher.com,
 * some with a scheme in front), which refuses a websocket. pusher-js never
 * read the `host` option it was passed, so that went unnoticed; reading it as
 * wsHost would cut every deployment off. A self-hosted server needs its own
 * setting when one exists.
 *
 * @param {object} env import.meta.env or a stand-in
 * @param {typeof axios} http
 * @returns {object}
 */
export function pusherEchoOptions(env, http = axios) {
    const options = {
        broadcaster: 'pusher',
        key: env.VITE_PUSHER_APP_KEY,
        cluster: env.VITE_PUSHER_APP_CLUSTER,
        forceTLS: true,
    };

    const endpoint = String(env.VITE_BROADCAST_AUTH_ENDPOINT ?? '').trim();
    if (endpoint) {
        options.authorizer = sanctumAuthorizer(endpoint, http);
    }

    return options;
}

/**
 * A channel that carries one customer's data. Private when the deployment
 * can authorise it, public otherwise.
 *
 * @param {string} name e.g. client-customer.<id>
 */
export function customerChannel(name) {
    return privateChannelsEnabled() ? window.Echo.private(name) : window.Echo.channel(name);
}

/**
 * @param {string} name the same name that was passed to customerChannel
 */
export function leaveCustomerChannel(name) {
    // leave() covers the public, private- and presence- forms of the name.
    window.Echo.leave(name);
}
