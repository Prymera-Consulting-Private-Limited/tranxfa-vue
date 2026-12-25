# API fixtures

55 **real** responses captured from a freshly seeded local `console.remitso`,
not hand-written mocks. They exist so tests fail when the backend changes a
field the SPA reads — the model mappers ignore unknown keys, so nothing else
catches that drift.

Load them with `tests/fixtures.js`:

```js
import {fixture, fixtureResponse, fixtureError, mockApi} from "./fixtures.js";

const payload = fixture('profile-05-onboarded');          // plain object
axios.get.mockResolvedValue(fixtureResponse('quote-send-100'));
axios.post.mockRejectedValue(fixtureError('confirm-quote', 412));

// or route several endpoints at once, longest pattern wins:
mockApi(axios, {
    '/client/v1/profile': 'profile-05-onboarded',
    '/client/v1/quote':   'quote-send-100',
    '/client/v1/quote/confirm': {name: 'confirm-quote', status: 412},
});
```

`fixture()` returns a fresh copy each call, so a test that mutates a payload
cannot leak into the next.

## Onboarding states

The five `profile-0*` fixtures are the same customer at each stage of the real
onboarding flow. They are the inputs the onboarding machine's guards read, so
they are the cheapest way to test navigation without standing up a backend.

| Fixture | `identityInformationRequired()` | `addressInformationRequired()` |
| ------- | --- | --- |
| `profile-01-fresh` | true | true |
| `profile-02-email-verified` | true | true |
| `profile-03-identity-done` | false | true |
| `profile-04-address-done` | false | false |
| `profile-05-onboarded` | false | false |

## The transfer flow, in order

`quote-default` → `quote-send-100` → `quote-saved` →
`transaction-quote-no-recipient` → `recipient-added` → `quote-set-recipient` →
`transaction-quote-with-recipient` → `confirm-quote` (a 412).

### Past the 412

`confirm-quote` is a 412 because a fresh customer always has a pending POI.
To get a real transaction the POI must be **approved in the console**
(AML & Compliance → the customer → Upload Proof of Identity → Approve), with
the name and date of birth matching the profile so the POI check passes.

These five were captured that way and **the re-capture script cannot
regenerate them** — it makes a new customer, who has no approved document:

| Fixture | What it is |
| ------- | ---------- |
| `profile-06-kyc-approved` | Same customer with POI cleared; `pending_documents` is now `POA`, `SOF` |
| `confirm-quote-success` | The 200 a confirm returns once KYC passes — a `Transaction` |
| `transaction-detail` | `GET /transaction/{id}` with its payment envelope (MONOOVA / BANK-TRANSFER, state `CREATED`) |
| `transactions-list` | The paginated list, with the `pagination` block |
| `payment-retry` | `POST /transaction/payment/{id}` |

Provider-specific payment screens (PENDING with a `payment_url`, REDIRECTED,
AUTHORIZED) are **not** capturable locally — the gateways need real
credentials. Keep using `makeTransaction({stateCode, providerCode})` from
`tests/helpers.js` for those.

## Error envelopes

These are the branches the SPA actually keys off, so they matter more than the
happy paths.

| Fixture | Status | Why it matters |
| ------- | ------ | -------------- |
| `confirm-quote` | 412 | `type=account_verification_required` with `pending_documents`. The wizard's flow-control response — see the 412 table in `CLAUDE.md`. |
| `error-422-confirm-missing` | 422 | `purpose_id`, `payment_method_id`, `third_party_declaration_accepted` |
| `error-422-signup-declaration` | 422 | The error `SignUpView` silently drops, making Continue look inert |
| `error-422-signup-validation` | 422 | Ordinary signup field validation |
| `error-422-login-bad-credentials` | 422 | **`message` only, no `errors` map** — a rejected credential is not a field error. A view that reads only `errors` shows nothing. |
| `error-422-login-unroutable-email-domain` | 422 | Login applies an MX check that signup does not — `@example.com` registers but can never sign in |
| `error-422-update-identity` | 422 | Partially-filled identity category, as `CustomerAttributeForm` renders it |
| `error-422-recipient-empty` | 422 | Per-attribute errors keyed by channel attribute name |
| `error-422-mobile-duplicate` | 422 | Mobile already in use |
| `error-401-profile` | 401 | Triggers the axios interceptor's redirect to `signIn` |
| `wallet-subscription-unavailable-404` | 404 | **No `type` field** → `WalletAvailability.UNAVAILABLE`. The whole probe contract. |
| `error-500-account-verification-token-no-vendor-credentials` | 500 | What a KYC token request returns with no vendor credentials configured |

## Quote edge cases

- `quote-alert-max-amount` — over the limit comes back as a **200 with
  `alerts.send_amount`**, not an error. `Calculator` copies it into the send
  field's errors.
- `quote-below-minimum` — a 200 with empty `alerts`.
- `quote-receive-100` — `amount_type=receive`, the other direction.

## Everything else

`countries` (250), `countries-source`, `payout-targets` (7 corridors),
`payout-methods`, `payout-channel` (the recipient form definition),
`document-categories` (POI/POA/SOF with their `api` codes),
`resources-relationships`, `resources-occupations`, `resources-salary-ranges`,
`password-policy`, `tasks`, `devices`, `recipients-list`,
`recipients-empty-list`, `transactions-empty-list`, `recipient-detail`,
`account-verification-token-system` (presigned S3 upload shape),
plus `signup` / `login` / `verify-email` / `update-*` success envelopes.

## The hotel journey

Four fixtures were captured from **a staging installation** rather than a local
console, because hotels need a supplier the local stack does not have
(SD-1218). They are the real answers to a Los Angeles search for 1-4 October
2026, trimmed to what the specs read - two hotels of 246, two rates of 18,
three photos of fifty - with nothing renamed:

| Fixture | Endpoint |
| ------- | -------- |
| `travel-regions-los-angeles` | `GET /travel/regions?query=Los` - an envelope: `regions`, `labels`, `is_featured` |
| `travel-hotels-search-region` | `POST /travel/hotels/search/region` - each hotel carries `rate_count` and one `cheapest_rate`, never a `rates[]` |
| `travel-hotel-view` | `POST /travel/hotel/{search}/{hotel}` - the one place a `rates[]` with tokens exists |
| `travel-quote-created` | `POST /travel/hotel/quote/{search}/{hotel}` - shaped from the quote contract; the hold itself was not taken out |

**Hand-migrated by SD-1249, pending re-capture.** SD-1245 turned
`payable_at_property` into a list of charges in the property's own currency, and
SD-1220 added `rates[].id` on the hotel page. Neither had reached that staging
installation when these were last captured, so three fixtures were edited by hand to the new
shape: the two captured `AUD 67.00` amounts became one `USD 44.00` `city_tax`
entry, the search results' `null` became `[]`, and the two hotel-page rates
gained ids (`rate-sd1249-*`). The amounts and ids are illustrative, not captured,
and the totals still carry the old retail prices rather than SD-1245's net rate.
Re-capture all four once staging runs a console with SD-1245, and delete this
note.

`tests/hotel-journey.spec.js` mounts the real screens over these and walks
lookup, results, hotel and hold. The two search fixtures are the shapes the
sister white-label's results list crashed on before SD-1218, so a re-capture that changes
them should fail that spec rather than the mappers alone.

**`travel-hotel-view-extras` is not a capture either (SD-1259).** It is
`travel-hotel-view` with `hotel.house_rules.charges` replaced by the 18 charges
console PR #638 (SD-1256) lists for Conrad Los Angeles, built by its assembler
from the supplier's sandbox dump: each with `detail`, `applies_from_age` and
`applies_to_age`, and the euro, children's and late check-out charges the
console used to drop. The `labels` added are the console's own wording
(`HotelLabels::detail()`: a detail reads as its code without the type prefix,
sentence-cased). The `inclusion` of the three deposits is `UNSPECIFIED` as in
the capture, and `PAID` elsewhere, which is a guess. Re-capture it from the
hotel page once staging has the console change and a catalog reload, and
delete this note.

**Hand-migrated by SD-2006, pending re-capture.** SD-2006 has every hotel price
line say which line it is part of (`included_in`) and carry its amount with
those lines inside (`amount_with_included`, in all four forms), and lets a
house-rule charge be stated as a `percentage`. No staging console sent either
when this was written, so these were edited by hand to the console's
documented shape:

- `travel-hotels-search-region`, `travel-hotel-view-extras` and
  `travel-quote-created`: Conrad's single `taxes_and_fees` line of AUD 89.34
  became two named taxes inside the room, Resort fee AUD 14.87 and Service fee
  AUD 74.47, with the room at AUD 809.98 with them. The extras fixture's second
  rate keeps one `taxes_and_fees` line, also inside the room. The search's
  first hotel keeps its tax of AUD 0.00, inside the room. Totals are unchanged.
- `travel-order-view-awaiting-hotel`: its one room line of AUD 482.50 became
  the room at AUD 403.10 (AUD 451.47 with its taxes), Resort fee AUD 8.06,
  Service fee AUD 40.31 and Convenience fee AUD 31.03. The total is unchanged.
- `travel-hotel-view-extras` gained a 19th charge, the supplier's own example:
  a breakage deposit of 20%, per person per stay, with no currency, and the two
  labels it needs. The other 18 charges carry no `percentage` key, as a console
  before SD-2006 sends them.

The split of each tax is illustrative, not captured. `travel-hotel-view` is
deliberately left without the new fields: it is the response of a console
before SD-2006, which production keeps until it is updated, and
`tests/hotel-price-lines.spec.js` reads it as such. Re-capture the others once
staging serves SD-2006, and delete this note.

## Paying for a hotel by bank transfer, and cancelling it (captured)

**Captured from a staging installation on 19 September 2026**, by walking SD-1269 and
SD-1270 in the browser against a console with SD-1238, SD-1248, SD-1261 and
SD-1230 deployed. One story, in order:

1. Charming Duplex Home (`01a0a76b-…`), a booking the hotel had confirmed
   and nobody had paid for, was paid by Bank Transfer (AUD 151.81). Pay Order
   answered `travel-order-payment-pending-account`, and the booking then read
   as `travel-order-view-deposit-pending`, and the list as
   `travel-orders-open-payment`.
2. Paying another booking by Bank Transfer was refused:
   `error-409-pay-order-account-held-by-order`, whose `held_by` names the
   first booking and its payment.
3. That payment was cancelled: `travel-order-payment-cancelled`. The booking
   then read as `travel-order-view-price-locked`, and cancelling it again
   answered `error-409-cancel-payment-not-open`.
4. `travel-order-view-complete` is a booking on the same account that had been
   paid.

So the ids agree across them: the payment id in Pay Order, in the order view's
`payments[]`, in `open_payment` and in `held_by.payment_id` is the same payment.
No money moved, and both bookings were left unpaid. The account paid into and
every payment reference are redacted, as **Sanitisation** below lists, so the
attempts' references, which differed, now read alike.

| Fixture | What it is |
| ------- | ---------- |
| `travel-order-payment-pending-account` | Pay Order, 201 `PENDING` with a Monoova bank transfer `client_payment_account` |
| `travel-order-view-deposit-pending` | Order view while that payment waits: two attempts that failed, then the open one |
| `travel-orders-open-payment` | The bookings list, five rows: one whose `open_payment` names the waiting payment, and four where it is null (two paid, two price locked) |
| `error-409-pay-order-account-held-by-order` | Pay Order 409 `account_held`, with `held_by` naming the booking in the way (SD-1261) |
| `travel-order-payment-cancelled` | Cancel Order Payment, 200: the payment in Pay Order's shape, `CANCELLED` |
| `error-409-cancel-payment-not-open` | Cancel Order Payment, 409 `payment_not_open` |
| `travel-order-view-price-locked` | Order view of a booking the hotel has confirmed and nobody has paid for: `FULFILLED`, "Price Locked", `is_paid` false, `next_step` `pay` (SD-1230) |
| `travel-order-view-complete` | Order view of a paid booking: `FULFILLED`, "Order Complete", `is_paid` true, `next_step` null |

`FULFILLED` only says the hotel confirmed the room. Whether it is paid is
`is_paid`, and the screens read that, never the state or the total.

## Cancelling a transfer's payment, and paying again (captured)

**Captured from a staging installation on 27 September 2026**, walking SD-1423
against a console with SD-1418 and console #766. The walk used one transfer
(AUD 1.39, Monoova bank transfer), whose number now reads `XX-X0-0000000`. The same files sit in `remitso-frontend-v2`,
whose `README-transfer-cancel-payment.md` carries the full account.

| Fixture | What it is |
| ------- | ---------- |
| `transaction-detail-payment-pending-account` | `GET /transaction/{id}`: the payment `PENDING` with its account details, the transfer `PENDING-PAYMENT` |
| `transaction-detail-payment-cancelled` | The same transfer with its payment `CANCELLED`. The account details are still on it, and must not be shown as somewhere to pay |
| `transaction-payment-cancelled` | Cancel Transfer Payment, 200: the payment, `CANCELLED` |
| `error-409-transfer-cancel-payment-not-open` | The same cancel pressed again, 409 `payment_not_open` |
| `payment-retry-after-cancel` | Pay again after the cancel, 200: a new payment, `CREATED`, account present |
| `error-412-checkout-collides-held-by-transfer` | Confirm refused while that payment held the account: 412 `account_held`, `held_by` naming the transfer and its `payment_id` |

The collision fixture was written by hand until this walk, with
`held_by.payment_id` null. A transfer in `held_by` does carry its payment's id;
the cancel still takes the transfer's `id`.

`total_payment_amount` and `total_payment_amount_formatted` are set by hand to
`1.39`, the values the same payments read after console #766. Before that fix
the console sent `"1"` and `"1.00"`. The account paid into, every payment
reference and the recipient's name and bank details are redacted, as
**Sanitisation** below lists.

## A payment method's fee and limits (captured)

**Captured from a staging installation on 17 October 2026**, walking SD-1792 against
console 2026.10.6. The AUD → FJD fee rule gave Bank Transfer a 4.75 fee, a
20.00 minimum and a 5.00 multiple, and PayID nothing. The quote was AUD 25 to
a Fijian mobile wallet, made with Send Money to Recipient.

| Fixture | What it is |
| ------- | ---------- |
| `quote-saved-method-fees` | `GET /quote/{id}`: each of `payment_methods[]` with its `fee`, `total_amount`, `min_amount` and `amount_multiplier`. Bank Transfer totals 29.75 while the quote's own total is 25.00 |
| `transaction-detail-method-fee` | `GET /transaction/{id}` for the same quote confirmed by Bank Transfer: `method_fee` 4.75, the payment `PENDING` for 29.75 (its number now `XX-X0-0000000`, cancelled after the capture) |

The recipient's name and mobile number are replaced with `Test Recipient` and
`7000000`, and the account paid into and the payment reference are redacted,
as **Sanitisation** below lists. Nothing else is changed.

## Flights: what each fare is (captured)

**Captured from a staging installation on 23 December 2026**, for SD-2438,
against a console that sends a `fare` on every flight fare. A one-way search,
Sydney to Melbourne on 24 February 2027 for one adult; then the fare options
for two of its offers and for a Jetstar offer.

| Fixture | Endpoint |
| ------- | -------- |
| `flights-search-syd-mel` | `POST /travel/flights/search`. The body itself, not wrapped in `data`. Trimmed to 7 of its 98 offers (`total_offers` still says 98), otherwise as sent apart from the scrubbing **Sanitisation** lists |
| `flights-branded-fares-va-one-stop` | `GET /travel/flights/offer/{offer}/branded-fares` for offer `01a2a43b-e171-72d1-8470-263e3043a232`, VA515 + VA734 via OOL: Lt, Ch, Fl (economy) and Bu (business) |
| `flights-branded-fares-qf-non-stop` | The same for offer `01a2a43b-e13a-732e-97b9-519cc8dad5b0`, QF439: Flex (economy), Bus and Jflx (business) |
| `flights-branded-fares-none` | The same for a Jetstar offer: `fares` is `[]`. Jetstar offers none |

Every search offer carries a fare, and every one of them has `refund` and
`change` `NOT_STATED`, which the app shows as nothing at all, never as a no.
The names are as sent: "Lite", "Red Edeal", "Choice", and `null` on all three
Jetstar offers (JQ501, JQ509, JQ416 + JQ451), whose bags are `pieces` 0
except JQ509's `weight` 20 `KG`.
"Choice" (VA658 + VA284 via CBR) is the one with `varies_by_flight` true.

The chosen search offer and the first fare option look alike and are not the
same: the search's "Lite" is AUD 258.66 and the option "Lt" AUD 252.37. The
app shows both.

Quirks of the fare-options answer, all as sent, which is why the fare options
draw the flights from the chosen search offer rather than from these:

- `carrier.name` is the code (`"VA"`), not the airline's name.
- `aircraft.name` is the code (`"73H"`).
- Every arrival `terminal` is `null`.
- Every itinerary `duration` is `null`.

One quote was captured as well, `flights-quote-va-fl`:
`GET /travel/flights/quote/{quote}` for a quote made on a staging installation
on 23 December 2026 from the Fl fare option of VA515 + VA734 via OOL. Like the
search, it is the body itself, not wrapped in `data`, and it is as sent apart
from the scrubbing **Sanitisation** lists. Its fare is Fl, `ECONOMY`, `pieces` 1, `refund` `FEE`, `change`
`NO_FEE`: the same object as the Fl option's, as are its price lines and its
total of AUD 393.70. It carries the fare-options quirks above: `carrier.name`
is `"VA"`, `aircraft.name` is `"73H"`, both arrival terminals are `null` and
the itinerary's `duration` is `null`. Its hold lapsed 15 minutes after it was
made, so `tests/flight-fares.spec.js` moves `expires_at` on before drawing the
review, and touches nothing else.

No booking or order with a fare was captured. An order made before the deploy
reads `"fare": null`. The order payloads in `tests/flight-fares.spec.js`, and
the quotes its guards and edge cases build around each captured fare, are
written by hand to the handout's shape, each carrying one of the captured fare
objects above verbatim.

## Written by hand, not captured

These could not be captured on the walk above. Each is written from the
backend's handout and its code on `develop`, and says so here until it is
captured:

| Fixture | What it is | Why it is not a capture |
| ------- | ---------- | ----------------------- |
| `travel-order-payment-created` | Pay Order, 201 `CREATED` with no account: the account is still being opened | Monoova answered with the account at once |
| `travel-order-payment-failed` | Pay Order, 201 `FAILED`. Carries `failure_reason`, which the app never shows | Needs a failing provider |
| `travel-order-view-deposit-setting-up` | Order view whose payment is still `CREATED` with no account | As `-created` |
| `travel-order-view-deposit-failed` | Order view whose payment `FAILED`. No `failure_reason`: the order view never carries it | As `-failed` |
| `error-409-pay-order-*`, other than `-account-held-by-order` | One Pay Order 409 per SD-1248 `type`, plus `untyped` for a console older than SD-1248. Messages are the customer wording the api sends for each type (`lang/en/message.php`, through `ServicePaymentRefusal::customerMessageKey()`); `untyped` keeps the old wording, as an old console would send it | Each needs its own refusal set up |
| `error-412-wallet-topup-collides-held-by-topup` | The wallet load collision with `held_by` naming a wallet load | Needs a waiting wallet load |
| `travel-order-view-awaiting-hotel` | Order view before the hotel has answered: `CONFIRMED`, "Awaiting Hotel Confirmation", `is_paid` false, `next_step` null (SD-1230). The state of a booking made before SD-1282 | Lasts a minute or two after booking |
| `travel-order-view-awaiting-payment` | Order view of an order opened and not paid: `CREATED`, "Awaiting Payment", `is_paid` false, `next_step` `pay` "Pay to Book", `fulfilment.state` `CREATED` (SD-1282) | Pay-first is not on staging yet |
| `travel-order-view-booking-your-room` | Order view of a paid order being booked: `CONFIRMED`, "Booking Your Room", `is_paid` true, `fulfilment.state` `PROCESSING` | As above |
| `travel-order-view-undelivered` | Order view of a paid order the hotel could not provide: `CONFIRMED`, "Booking Failed", `is_paid` true, `next_step` null, `fulfilment.state` `UNDELIVERED`. The order's `state` is the same as the one above; only `fulfilment` tells them apart | As above |
| `travel-order-view-cancelled` | Order view of a paid booking the hotel confirmed and the customer then cancelled: `CANCELLED`, "Your booking has been cancelled", `is_confirmed` true with its `confirmed_at` kept, `cancelled_at` set, `payable_at_property` empty (SD-2080) | Not captured on a console carrying SD-2080 yet |

The two hand-written order views listed `guests` as a bare array of rooms.
The api sends `{"rooms": [...]}`, as the capture shows, and they now do too;
the model reads a bare array as a flat list of guests, so the old shape named
nobody.

The three SD-1282 order views are written from the console's handout and its
wording on `develop` (`lang/en/message.php`), and `fulfilment` is from the
handout's state table: it is not merged or deployed yet, so it is the field most
likely to differ. What the console sends in `cancellation` for an order it never
booked is not known either: the fixture says `can_cancel_now` true with no quote,
and the spec also tries a free quote. Re-capture all three once SD-1282 and its
follow-up are on staging, and delete this note.

`travel-order-view-cancelled` is `travel-order-view-complete` edited by hand to
the console's SD-2080 shape (console.remitso #1396, `HotelOrderPresenter` and
its `HotelBookingViewApiTest` on `develop`). Only these changed: `state`,
`state_label` and `state_description` take the console's cancelled wording
(`lang/en/message.php`); `cancelled_at` is added after `confirmed_at`, which
keeps its value; `payable_at_property` is added as `[]`, as the console sends
it for every cancelled booking; and `cancellation` holds an `ACCEPTED` request
with `can_cancel_now` false and no quote, in `OrderViewController`'s shape. The
amounts are the booking's own: it was non-refundable, so nothing is owed back.
`travel-order-view-complete` is left as captured, apart from the scrubbing
**Sanitisation** lists, without either new key, which is what a console older
than SD-2080 sends. Re-capture by cancelling a booking
on a staging console that carries SD-2080, and delete this paragraph.

PayID cannot be captured at all: the provider's sandbox refuses it. Nothing
here is a PayID payment, and nothing in the app assumes which rail's
attributes it is showing.

## Send again and the payout partner (SD-2460), written by hand

No staging capture was possible when SD-2460 was built, so these two are
captured fixtures edited by hand to the console's documented shapes
(console.remitso `origin/remitso`, `TransactionQuoteResource` and
`GeneratedQuoteResource`). Nothing was added that those resources do not send.

| Fixture | Made from | What changed by hand |
| ------- | --------- | -------------------- |
| `transaction-repeat` | `transaction-quote-with-recipient` | What Repeat Transaction answers. Repeat returns the saved-quote resource, the shape this capture already has, and it carries none of Get Quote's fields (no `require_payout_company_selection`, `payout_companies` or `alerts`). Only two values changed: `id` became `a2af2460-0000-4aad-a509-000000000001`, since Repeat makes a new quote, and `pending_documents` became `[]`, so the wizard opens on Confirm. It is on the corridor of `transaction-detail` and `quote-send-100`, from the same capture, at the same `local_amount` "100.00" and partner TerraPay. Its recipient is the capture's, Grace Hopper, whose id differs from the one on `transaction-detail` (Repeat attaches the transfer's own `recipient_id`). It has no `delivery_time`, which the console now adds to every saved quote and the app does not read |
| `quote-send-100-partner-required` | `quote-send-100` | Get Quote on a corridor that asks the customer to choose the payout partner. `require_payout_company_selection` became `true`, and `payout_companies` gained a second entry, `Test Partner` (`TEST_PARTNER`, id `a2af2460-0000-4376-8e1c-000000000002`), with only the `id`, `code` and `title` a partner has. No captured corridor asks for a choice |

The specs lay their variants over these inline, each saying why: Repeat on
another partner, a recipient deleted since (`recipient: null`, as Repeat
answers then), a partner list without TerraPay, Send Money to Recipient's
answer as `transaction-repeat` with another `id` and `payout_company`, and
`transaction-detail` with `transaction-repeat` at 1,250.50 with a 5.00 fee,
where the raw amount, its renderings and the total part (only the values of
the amount, fee, sub-total and total fields changed, as
`SharedExamples::quote()` adds them up). The same pair is also laid over at
1,813.20 for the recipient to receive, with `amount_type` receive on the
quote: no Repeat for a receive amount has been captured, so capture one too.
`tests/fixtures-contract.spec.js` fails if a saved quote gains a field only
Get Quote sends, or a partner gains a field beyond those three. Re-capture
both on a staging console with a corridor that requires a partner, and delete
this section.

## Sanitisation

Captures are scrubbed before they land here:

- AWS presigned-URL credentials replaced with a same-shaped placeholder.
- Laravel debug bodies reduced to `message` / `type` / `exception`; stack
  traces and absolute paths removed.
- Session tokens replaced.
- The whole of every `client_payment_account`'s `attributes` (the account a
  customer pays into), not only its number: Account Name becomes
  `Test Collections Pty Ltd`, BSB `000-000` and Account Number `123456789`. An
  attribute with any other key keeps its shape with every letter replaced by
  `X` and every digit by `0`.
- Every `payment_reference`, wherever it sits, the same way: every letter `X`,
  every digit `0`, every other character kept (`XX0000000`, `XX-X0-0000000`).
  Where the same value appears under another key - a `transaction_number`, a
  `shared_reference`, a `held_by.reference`, a sentence - it is replaced there
  too, so a suffix such as `-001` survives on `XX-X0-0000000-001`.
- A staging installation's api host in a pagination link replaced with
  `api-staging.example.com`.
- A staging recipient's name and number replaced with `Test Recipient` and
  `7000000`, and any other detail of their account (an IFSC code) by its own
  shape, every letter an `X` and every digit a `0`.

`scripts/sanitise-fixtures.py` makes the first three of these and none of the
rest: the account, reference, host and recipient scrubs are made by hand.
`tests/fixtures-contract.spec.js` asserts no `AKIA…` key or `/Users/` path
survives, and `tests/fixtures-redaction.spec.js` that every
`client_payment_account` attribute and every `payment_reference` is one of the
placeholders above, so a careless re-capture fails the suite. The redaction
spec cannot see a bank detail under another key, a recipient, nor the
reference repeated in another field: read a re-capture's diff for
`transaction_number`, `shared_reference` and `held_by.reference`. The
placeholders are the ones the sister white-label's copies of these fixtures
use, so a fixture shared by the two repositories reads the same in both, apart
from `travel-orders-open-payment`'s pagination host, which only this
repository replaces.

Note the profile endpoint **masks the email local part**
(`re*************@gmail.com`). Never assert a full address.

## Re-capturing

Fixtures drift as the backend changes. To refresh them you need a local stack
(`docs/local-development.md`), then:

```sh
scripts/capture-api-fixtures.sh
```

It signs up a fresh customer, walks the whole onboarding and transfer flow,
writes `tests/fixtures/api/`, and runs `scripts/sanitise-fixtures.py` over the
result, which makes only the scrubs **Sanitisation** says it makes.

Every re-capture churns UUIDs, timestamps and the generated email, so the diff
is always large. Read it for **shape** changes — a renamed or vanished field —
and ignore the identifier noise. Assertions here should key off structure and
enum values, never a specific id.

Behaviours to keep in mind when writing assertions:

- The generated address is `remitso.fixture+<epoch>@gmail.com`, and the profile
  endpoint masks it. Match a pattern, not a literal.
- A 422 does **not** always carry `errors` (see the table above).
- `transaction_number` is a **string** (`"TP7402166"`), even though
  `models/transaction.js` documents it as `{number|null}` and `Volume.vue`
  coerces it with `+ ''`.
- The transaction payload carries `timeline`, `documents`,
  `coupon_discount_amount` and `exchange_rate_before_coupon`, and the mappers
  read **none** of them. `Transaction` even declares a `documents` field that
  `getInstance` never fills. A contract test pins this so the gap stays
  visible rather than being rediscovered.
