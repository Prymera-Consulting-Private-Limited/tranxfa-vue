import {reactive} from "vue";
import Quote from "@/models/quote.js";
import axios from "axios";
import {getCustomerMessage} from "@/composables/api_utils.js";
import {MFA_REQUIRED_TYPE} from "@/composables/checkout_safety.js";

/**
 * The 412 a pricing call answers while compliance reviews the customer's
 * account (EnsureNoPendingIdentityReview). Staff decide the review, not
 * anything the customer does, so the documented response is to show the
 * message and stop: asking again only asks again.
 */
export const COMPLIANCE_REVIEW_PENDING_TYPE = 'compliance_review_pending';

/**
 * What a refused pricing POST (Repeat, Save Quote, Send Money to Recipient)
 * means for the customer. These calls share the console's
 * getQuoteExceptionResponse, so they refuse alike.
 */
export const PricingRefusal = Object.freeze({
    // The interceptor in main.js has already taken the customer to MFA and
    // will bring them back; nothing to show.
    MFA_REQUIRED: 'mfa_required',
    COMPLIANCE_REVIEW: 'compliance_review',
    // The amount: over a limit (send_amount), or refused by validation.
    AMOUNT: 'amount',
    // The way the money went is no longer offered.
    CORRIDOR: 'corridor',
    NOT_FOUND: 'not_found',
    // Pricing could not run at all: a 503 carries a message, but it can be
    // the console's own ("Invalid or missing sell rate."), not customer words.
    UNAVAILABLE: 'unavailable',
    OTHER: 'other',
});

const AMOUNT_FIELDS = ['send_amount', 'amount'];

// The documentation names only the payout side, but the code also refuses the
// paying side when the customer's country or payment channel has changed since
// (TransactionQuote.php 191-222). To the customer both mean the same thing.
const CORRIDOR_FIELDS = ['payment_country_id', 'payment_currency_id', 'payout_country_id', 'payout_currency_id', 'payout_method_id'];

/**
 * @param {*} error an axios error from a pricing POST
 * @returns {{kind: string, message?: (string|null), messages?: string[]}}
 */
export function pricingRefusal(error) {
    const status = error?.response?.status;
    const data = error?.response?.data ?? {};

    if (status === 412 && data.type === MFA_REQUIRED_TYPE) {
        return {kind: PricingRefusal.MFA_REQUIRED};
    }
    if (status === 412 && data.type === COMPLIANCE_REVIEW_PENDING_TYPE) {
        return {kind: PricingRefusal.COMPLIANCE_REVIEW, message: getCustomerMessage(error)};
    }
    if (status === 422) {
        const errors = data.errors && typeof data.errors === 'object' ? data.errors : {};
        const messages = AMOUNT_FIELDS
            .flatMap(field => (Array.isArray(errors[field]) ? errors[field] : []))
            .filter(message => typeof message === 'string' && message.length > 0);
        if (messages.length > 0) {
            return {kind: PricingRefusal.AMOUNT, messages};
        }
        if (CORRIDOR_FIELDS.some(field => Object.hasOwn(errors, field))) {
            return {kind: PricingRefusal.CORRIDOR};
        }
    }
    if (status === 404) {
        return {kind: PricingRefusal.NOT_FOUND};
    }
    if (status === 503) {
        return {kind: PricingRefusal.UNAVAILABLE};
    }

    return {kind: PricingRefusal.OTHER};
}

export function useQuoteUtils() {
    const quote = reactive({
        data: new Quote(),
    });

    /**
     * @param {Object|null} query
     * @param {Object} config extra axios config. The calculator passes an
     *   AbortSignal: this function assigns quote.data itself, so a caller cannot
     *   discard a stale reply after the fact - it has to not arrive.
     */
    const getQuote = async (query = null, config = {}) => {
        const params = {
            amount_type: query?.amountType,
            amount: query?.amount,
            payment_country_id: query?.paymentCountry?.id,
            payment_currency_id: query?.paymentCurrency?.id,
            payout_country_id: query?.payoutCountry?.id,
            payout_currency_id: query?.payoutCurrency?.id,
            payout_method_id: query?.payoutMethod?.id,
            payout_company_id: query?.payoutCompany?.id,
        };

        await axios.get('/client/v1/quote', {
            ...config,
            params: params,
        }).then((response) => {
            quote.data = Quote.getInstance(response.data);
        });
    }

    const saveQuote = async (quote) => {
        const data = {
            amount_type: quote?.amountType,
            amount: quote?.amount,
            payment_country_id: quote?.paymentCountry?.id,
            payment_currency_id: quote?.paymentCurrency?.id,
            payout_country_id: quote?.payoutCountry?.id,
            payout_currency_id: quote?.payoutCurrency?.id,
            payout_method_id: quote?.payoutMethod?.id,
            payout_company_id: quote?.payoutCompany?.id,
        };
        return axios.post('/client/v1/quote', data);
    }

    const getTransferQuote = async (id) => {
        return axios.get(`/client/v1/quote/${id}`);
    }

    const setRecipient = async (quoteId, recipient) => {
        return axios.post(`/client/v1/quote/recipient/${quoteId}`, {
            recipient_id: recipient.id,
        });
    }

    /**
     * @param {TransactionQuote} quote
     * @param {Object} purpose
     * @param {PaymentMethod} paymentMethod
     * @param {Object|null} paymentDataAttributes
     * @param {Boolean} thirdPartyDeclarationAccepted
     * @param {String|null} walletOtp
     * @returns {Promise<axios.AxiosResponse<any>>}
     */
    const confirmQuote = async (quote, purpose, paymentMethod, paymentDataAttributes = null, thirdPartyDeclarationAccepted = false, walletOtp = null) => {
        return axios.post(`/client/v1/quote/confirm/${quote.id}`, {
            purpose_id: purpose.id,
            payment_method_id: paymentMethod.id,
            payment_data: paymentDataAttributes,
            third_party_declaration_accepted: thirdPartyDeclarationAccepted,
            wallet_otp: walletOtp,
        });
    }

    return {
        quote,
        getQuote,
        saveQuote,
        getTransferQuote,
        setRecipient,
        confirmQuote,
    }
}