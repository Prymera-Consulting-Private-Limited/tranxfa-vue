import axios from "axios";
export function useTransactionUtils() {
    const getTransaction = async (id) => {
        return axios.get(`/client/v1/transaction/${id}`);
    }

    const retryPayment = async (id, paymentData = null) => {
        return axios.post(`/client/v1/transaction/payment/${id}`, paymentData);
    }

    /**
     * Withdraws the transfer's waiting payment (SD-1418). On bank transfer and
     * PayID that frees the customer's deposit account at once; until then every
     * other payment into it is refused. The transfer stays open and can be paid
     * again.
     *
     * 200 is the payment, CANCELLED. A 409 payment_not_open means it is too
     * late: paid, failed, already cancelled, or held at the provider. A 409
     * payment_not_cancellable (SD-1422) means this gateway cannot withdraw it.
     * Either way the transfer is re-read afterwards.
     *
     * @param {string} id the transfer's id
     */
    const cancelPayment = async (id) => {
        return axios.post(`/client/v1/transaction/payment/${id}/cancel`);
    }

    /**
     * @param {number|null} page
     * @param {object} filters the documented List Transactions filters
     *   (q, state_id, payout_method_id, payout_country_id, recipient_id,
     *   start_date, end_date, limit); undefined values are not sent
     */
    const get = async (page = null, filters = {}) => {
        return axios.get(`/client/v1/transactions`, {
            params: {
                page: page,
                ...filters,
            },
        });
    }

    const iHaveMadePayment = async (id) => {
        return axios.post(`/client/v1/transaction/payment-sent/${id}`);
    }

    /**
     * Repeat Transaction (SD-2460): a new saved quote on a past transfer's
     * corridor, for its recipient, at today's rate. It answers in Save
     * Quote's shape, and like Save Quote it is priced as a POST, so it refuses
     * an amount or a corridor it cannot honour rather than pricing another
     * (SD-1752). It names no payout partner: the console picks the best-rate
     * one that can pay.
     *
     * The amount goes back as it was handed in. For a transfer sent again
     * unchanged that is the transfer's own local_amount string, never a
     * figure the browser has formatted or worked out.
     *
     * @param {string} transactionId the past transfer's id
     * @param {{amount_type: string, amount: (string|number)}} body
     */
    const repeat = async (transactionId, {amount_type, amount}) => {
        return axios.post(`/client/v1/transaction/repeat/${transactionId}`, {
            amount_type,
            amount,
        });
    }

    return {
        get,
        retryPayment,
        cancelPayment,
        getTransaction,
        iHaveMadePayment,
        repeat,
    }
}