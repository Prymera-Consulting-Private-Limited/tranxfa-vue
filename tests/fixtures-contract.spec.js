import {describe, expect, it} from "vitest";
import {fixture, fixtureNames} from "./fixtures.js";
import Customer from "@/models/customer.js";
import Quote from "@/models/quote.js";
import TransactionQuote from "@/models/transaction_quote.js";
import PayoutChannel from "@/models/payout_channel.js";
import Recipient from "@/models/recipient.js";
import Country from "@/models/country.js";
import Transaction from "@/models/transaction.js";
import TransactionState from "@/models/transaction_state.js";
import PaymentTransaction from "@/models/payment_transaction.js";
import CustomerAttributeCategory from "@/enums/customer_attribute_category.js";
import RecipientDataType from "@/enums/recipient_data_type.js";

// These run the real mappers over real captured payloads, so they fail if the
// backend changes a field name the SPA reads. That is the point: the mappers
// are silent on unknown keys, so only a fixture-backed assertion catches drift.

describe('fixtures', () => {
    it('are all valid JSON and non-empty', () => {
        const names = fixtureNames();
        expect(names.length).toBeGreaterThan(40);
        for (const name of names) {
            expect(fixture(name), name).toBeTruthy();
        }
    });

    it('hands back an independent copy each time', () => {
        const first = fixture('profile-05-onboarded');
        first.name = 'mutated';
        expect(fixture('profile-05-onboarded').name).not.toBe('mutated');
    });

    it('carries no AWS credentials or local paths', () => {
        for (const name of fixtureNames()) {
            const raw = JSON.stringify(fixture(name));
            expect(raw, name).not.toMatch(/AKIA[A-Z0-9]{10,}/);
            expect(raw, name).not.toMatch(/\/Users\//);
        }
    });
});

describe('Customer mapper against captured profiles', () => {
    it('maps the onboarded profile', () => {
        const customer = Customer.getInstance(fixture('profile-05-onboarded'));

        expect(customer.id).toBeTruthy();
        // The profile endpoint masks the local part — this is what the MFA and
        // email-verification screens render, so never assert a full address.
        expect(customer.account.email).toMatch(/^\w{2}\*+@gmail\.com$/);
        expect(customer.account.isEmailVerified).toBe(true);
        expect(customer.account.mobileNumber).toBeTruthy();
        expect(customer.country).toBeInstanceOf(Country);
        expect(customer.country.iso2Alpha).toBe('AU');
        expect(customer.attributes.length).toBeGreaterThan(0);
    });

    // The onboarding machine's guards are these three predicates, so they are
    // asserted directly against each captured stage of the real flow.
    it.each([
        ['profile-01-fresh',          {identity: true,  address: true}],
        ['profile-02-email-verified', {identity: true,  address: true}],
        ['profile-03-identity-done',  {identity: false, address: true}],
        ['profile-04-address-done',   {identity: false, address: false}],
        ['profile-05-onboarded',      {identity: false, address: false}],
    ])('%s drives the onboarding guards correctly', (name, expected) => {
        const customer = Customer.getInstance(fixture(name));

        expect(customer.identityInformationRequired()).toBe(expected.identity);
        expect(customer.addressInformationRequired()).toBe(expected.address);
    });

    it('exposes attributes grouped by the categories the forms filter on', () => {
        const customer = Customer.getInstance(fixture('profile-02-email-verified'));
        const categories = new Set(customer.attributes.map(a => a.category));

        expect(categories.has(CustomerAttributeCategory.IDENTITY)).toBe(true);
        expect(categories.has(CustomerAttributeCategory.ADDRESS)).toBe(true);
    });

    it('keeps dotted attribute names, which updateProfileAttribute un-flattens', () => {
        const customer = Customer.getInstance(fixture('profile-02-email-verified'));
        const names = customer.attributes.map(a => a.attribute);

        expect(names).toContain('birth_detail.birth_date');
        expect(names).toContain('address.address_line_1');
    });
});

describe('Quote mapper', () => {
    it('maps the calculator quote, including pre-formatted money', () => {
        const quote = Quote.getInstance(fixture('quote-send-100'));

        expect(quote.amountType).toBeTruthy();
        expect(quote.exchangeRate).toBeTruthy();
        expect(quote.exchangeRateFormatted).toBeTruthy();
        // The SPA never formats currency itself.
        expect(quote.localAmountCurrencyPrefixed).toMatch(/\d/);
        expect(quote.foreignAmountCurrencyPrefixed).toMatch(/\d/);
        expect(quote.sources.length).toBeGreaterThan(0);
        expect(quote.targets.length).toBeGreaterThan(0);
        expect(quote.payoutMethods.length).toBeGreaterThan(0);
    });

    it('surfaces an over-limit as an alert on a 200, not an error', () => {
        const payload = fixture('quote-alert-max-amount');
        const quote = Quote.getInstance(payload);

        // Calculator reads alerts.send_amount and pushes it into the send-field
        // errors; the request itself succeeded.
        expect(quote.alerts?.send_amount).toMatch(/maximum/i);
        expect(quote.transferDisableReason).toBeNull();
    });
});

describe('TransactionQuote mapper', () => {
    it('maps a quote with no recipient chosen yet', () => {
        const quote = TransactionQuote.getInstance(fixture('transaction-quote-no-recipient'));

        expect(quote.id).toBeTruthy();
        expect(quote.recipient).toBeNull();
    });

    it('maps a quote once a recipient is attached', () => {
        const quote = TransactionQuote.getInstance(fixture('transaction-quote-with-recipient'));

        expect(quote.recipient).toBeInstanceOf(Recipient);
        expect(quote.recipient.wholeName).toBe('Grace Hopper');
        expect(quote.purposes.length).toBeGreaterThan(0);
        expect(quote.paymentMethods.length).toBeGreaterThan(0);
        expect(quote.pendingDocuments.map(d => d.code)).toContain('POI');
    });

    it('maps what Repeat answers, in the saved quote\'s shape', () => {
        const quote = TransactionQuote.getInstance(fixture('transaction-repeat'));

        expect(quote.amountType).toBe('send');
        expect(quote.amount).toBe('100.00');
        expect(quote.recipient.wholeName).toBe('Grace Hopper');
        expect(quote.payoutCompany.title).toBe('TerraPay');
        expect(quote.totalAmountCurrencyPrefixed).toBe('AUD 100.00');
        expect(quote.pendingDocuments).toEqual([]);
    });
});

// SD-2460. Only Get Quote (the console's GeneratedQuoteResource) carries the
// discovery fields: the partner picker's require_payout_company_selection and
// payout_companies among them. Every saved quote - Save, Update, Set
// Recipient, Send Money to Recipient and Repeat - is TransactionQuoteResource,
// which has none of them. A fixture written by hand that gave a saved quote
// the flag would let a spec pass against an answer the API never sends.
//
// What it cannot judge: a field the API does send, set to a value it never
// would. That is for the README's note on each hand-written fixture.
describe('fixtures keep each quote to its own shape', () => {
    const GET_QUOTE_ONLY = ['require_payout_company_selection', 'payout_companies', 'alerts', 'sources', 'targets', 'payout_methods', 'exchange_rate_date', 'transfer_disable_reason'];
    const SAVED_QUOTES = ['quote-saved', 'quote-saved-method-fees', 'quote-set-recipient', 'transaction-quote-no-recipient', 'transaction-quote-with-recipient', 'transaction-repeat'];

    // Found by shape rather than by name, so a saved quote added later is
    // read too: a saved quote is the one with recipients[] and payment_methods[].
    const isSavedQuote = (payload) => !!payload && !Array.isArray(payload) && Array.isArray(payload.recipients) && Array.isArray(payload.payment_methods);
    const savedQuotes = () => fixtureNames().filter(name => isSavedQuote(fixture(name)));

    it('finds every saved quote, and the list names each one it finds', () => {
        expect(savedQuotes().sort()).toEqual([...SAVED_QUOTES].sort());
    });

    it('gives no saved quote a field only Get Quote sends', () => {
        const offenders = savedQuotes().flatMap(name => GET_QUOTE_ONLY
            .filter(field => Object.hasOwn(fixture(name), field))
            .map(field => `${name}: ${field}`));

        expect(offenders).toEqual([]);
    });

    // CompanyResource is id, code and title: no rate, no limits.
    it('gives every payout partner only an id, a code and a title', () => {
        const offenders = fixtureNames().flatMap((name) => {
            const payload = fixture(name);
            const partners = [...(payload?.payout_companies ?? []), ...(payload?.payout_company ? [payload.payout_company] : [])];
            return partners
                .filter(partner => JSON.stringify(Object.keys(partner).sort()) !== JSON.stringify(['code', 'id', 'title']))
                .map(partner => `${name}: ${Object.keys(partner).join(', ')}`);
        });

        expect(offenders).toEqual([]);
    });
});

describe('PayoutChannel mapper', () => {
    it('maps the channel attributes that define the recipient form', () => {
        const channel = PayoutChannel.getInstance(fixture('payout-channel'));

        expect(channel.id).toBeTruthy();
        expect(channel.attributes.length).toBeGreaterThan(0);

        const types = channel.attributes.map(a => a.type);
        expect(types).toContain(RecipientDataType.NAME);
        expect(types).toContain(RecipientDataType.ACCOUNT_NUMBER);

        for (const attribute of channel.attributes) {
            expect(attribute.attribute, 'every attribute needs a name').toBeTruthy();
            expect(attribute.label, `${attribute.attribute} needs a label`).toBeTruthy();
        }
    });

    it('every attribute type has a component mapping', () => {
        // Mirrors AttributeCollection's componentMap. An unmapped type silently
        // degrades to a plain text input, so it is worth failing loudly here.
        const mapped = new Set(Object.values(RecipientDataType));
        const channel = PayoutChannel.getInstance(fixture('payout-channel'));

        for (const attribute of channel.attributes) {
            expect(mapped.has(attribute.type), `unmapped type: ${attribute.type}`).toBe(true);
        }
    });
});

describe('Error envelopes the SPA branches on', () => {
    it('412 account_verification_required carries pending documents', () => {
        const body = fixture('confirm-quote');

        expect(body.type).toBe('account_verification_required');
        expect(body.pending_documents.length).toBeGreaterThan(0);
        // The wizard re-maps these into quote.pendingDocuments.
        expect(body.pending_documents[0].code).toBeTruthy();
    });

    it('every 422 carries a message the SPA can display', () => {
        for (const name of fixtureNames().filter(n => n.startsWith('error-422'))) {
            expect(fixture(name).message, name).toBeTruthy();
        }
    });

    it('validation 422s carry a field errors map; a rejected credential does not', () => {
        // Two distinct shapes from the same status code. Views that only read
        // `errors` show nothing on a bad-credentials response, so SignInView
        // renders `message` instead.
        const validation = fixture('error-422-update-identity');
        expect(validation.errors).toBeTypeOf('object');
        expect(Object.keys(validation.errors).length).toBeGreaterThan(0);

        const credentials = fixture('error-422-login-bad-credentials');
        expect(credentials.errors).toBeUndefined();
        expect(credentials.message).toMatch(/does not match/i);
    });

    it('signup rejects an unaccepted third-party declaration', () => {
        // The bug this documents: SignUpView only surfaces email/password/
        // confirm_password, so this error is silently dropped.
        const body = fixture('error-422-signup-declaration');

        expect(Object.keys(body.errors)).toContain('third_party_declaration_accepted');
    });

    it('the wallet probe 404 has no type, meaning UNAVAILABLE', () => {
        const body = fixture('wallet-subscription-unavailable-404');

        // wallet_utils.probe(): a 404 without a JSON type means the deployment
        // holds no wallet licence, as opposed to the customer being eligible.
        expect(body.type).toBeUndefined();
        expect(body.wallet_offered).toBeUndefined();
    });
});

describe('Transaction mapper against a real confirmed transfer', () => {
    // Captured after a POI was approved in the console, which is what turns the
    // confirm 412 into a 200. See tests/fixtures/README.md.
    it('maps the transaction returned by a successful confirm', () => {
        const transaction = Transaction.getInstance(fixture('confirm-quote-success'));

        expect(transaction.id).toBeTruthy();
        // transaction_number is a STRING like "TP7402166", despite the model's
        // JSDoc saying {number|null} and Volume.vue coercing it with `+ ''`.
        expect(transaction.transactionNumber).toBeTypeOf('string');
        expect(transaction.transactionNumber).toMatch(/^[A-Z]+\d+$/);
        expect(transaction.state).toBeInstanceOf(TransactionState);
        expect(transaction.state.code).toBe('CREATED');
        expect(transaction.payment).toBeInstanceOf(PaymentTransaction);
    });

    it('maps the transaction detail, including its payment envelope', () => {
        const transaction = Transaction.getInstance(fixture('transaction-detail'));

        expect(transaction.recipient.wholeName).toBe('Grace Hopper');
        expect(transaction.state.progress).toBeGreaterThan(0);
        expect(transaction.state.colorScheme).toBeTruthy();

        const payment = transaction.payment;
        expect(payment.paymentProvider.code).toBeTruthy();
        expect(payment.paymentMethod.code).toBeTruthy();
        expect(payment.state.code).toBeTruthy();
        // Money is always rendered pre-formatted.
        expect(payment.totalPaymentAmountCurrencyPrefixed).toMatch(/\d/);
    });

    it('maps the paginated transactions list', () => {
        const body = fixture('transactions-list');

        expect(body.data.length).toBeGreaterThan(0);
        expect(body.pagination).toMatchObject({
            current_page: expect.any(Number),
            per_page: expect.any(Number),
            total: expect.any(Number),
            total_pages: expect.any(Number),
        });
        for (const row of body.data) {
            expect(Transaction.getInstance(row).id).toBeTruthy();
        }
    });

    // Documents the gap rather than asserting it is fine: the API sends these
    // and the SPA reads none of them. If a feature needs one, map it first.
    it('records the transaction fields the mappers currently ignore', () => {
        const payload = fixture('transaction-detail');
        const unmapped = ['timeline', 'documents', 'coupon_discount_amount', 'exchange_rate_before_coupon'];

        for (const key of unmapped) {
            expect(payload, `${key} vanished from the API`).toHaveProperty(key);
        }

        // Transaction declares a `documents` field but getInstance never fills
        // it, so it stays empty even though the payload carries the key.
        const transaction = Transaction.getInstance(payload);
        expect(transaction.documents).toEqual([]);
        expect(transaction.timeline).toBeUndefined();
    });

    it('profile-06 shows POI cleared once approved', () => {
        const before = Customer.getInstance(fixture('profile-05-onboarded'));
        const after = Customer.getInstance(fixture('profile-06-kyc-approved'));

        expect(before.pendingDocuments.map(d => d.code)).toContain('POI');
        expect(after.pendingDocuments.map(d => d.code)).not.toContain('POI');
    });
});
