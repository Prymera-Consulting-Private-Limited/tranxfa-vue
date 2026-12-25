# API surface

Every endpoint this SPA calls, and the composable that owns it. All paths are
relative to `VITE_APP_BASE_URL` and sit under the backend's API host.

> **The API itself is documented elsewhere, and that copy is authoritative.**
> The console has an **API Documentation** page (left menu) covering every
> `/client/v1` endpoint: parameters, response fields with their types, whether
> each value is programmable or free-text, examples, and a dedicated error-code
> page. Its endpoint list is generated from the live route table, so it cannot
> drift out of existence the way a hand-written list can.
>
> Read that page for request and response *shapes*. This document exists for
> what it does not cover: **which composable owns each call**, and which
> responses this SPA branches on. Do not grow it into a second API reference -
> maintaining two is how they disagree.
>
> The backend keeps its side in sync through its `api-docs-sync` skill, which
> cites this repo's `src/composables/*.js` and `src/models/*.js` as the
> authority for what clients actually send. So a change here can oblige a
> change there: if you add, drop or reshape a call, say so in the PR's
> **Backend contract** section.

Generated from source; to refresh:

```sh
grep -rhoE "axios\.(get|post|put|delete)\(\s*[\`'\"][^\`'\"]+" src \
  | sed -E "s/axios\.//; s/\(\s*[\`'\"]/ /" | sort -u
```

## Transport

- Cookie session (Laravel Sanctum), **not** bearer tokens.
- `axios.defaults.withCredentials = true`, `withXSRFToken = true`.
- Every request gets `Accept: application/json` and
  `ngrok-skip-browser-warning: yes` (devs tunnel the backend).
- A response interceptor redirects to `signIn` on `401`; opt out per-request
  with `config.skipAuthRedirect = true`.
- `GET /sanctum/csrf-cookie` must precede the first state-changing request.

The backend additionally gates `/client/v1/*` on the caller's `Origin` matching
its `SPA_DOMAINS` allowlist (`SkipApiAuthForSpa`), which is why the dev server
must run on an exact expected host **and port**.

## Auth and profile — `customer_utils`

| Method | Path                              | Notes                                   |
| ------ | --------------------------------- | --------------------------------------- |
| POST   | `/client/v1/signup`               | `email`, `password`, `confirm_password`, `third_party_declaration_accepted` |
| POST   | `/client/v1/login`                | returns the profile payload             |
| POST   | `/client/v1/get-login-otp`        | mobile/OTP sign-in channel              |
| POST   | `/client/v1/mfa`                  | `otp`                                   |
| POST   | `/client/v1/resend-mfa-otp`       |                                         |
| POST   | `/client/v1/logout`               |                                         |
| GET    | `/client/v1/profile`              | de-duplicated by `refresh()`            |
| POST   | `/client/v1/forgot-password`      |                                         |
| POST   | `/client/v1/reset-password`       | token is **base64**; client `atob()`s it |
| POST   | `/client/v1/change-password`      |                                         |
| GET    | `/client/v1/password-policy`      | cached in `password_policy` store       |
| POST   | `/client/v1/resend-email-verification` |                                    |
| POST   | `/client/v1/verify-email-address` | `otp`                                   |
| POST   | `/client/v1/update-email`         |                                         |
| POST   | `/client/v1/update-country`       | `country_id`                            |
| POST   | `/client/v1/update-mobile-number` | `mobile_number_country_id`, `mobile_number` |
| POST   | `/client/v1/update?category=…`    | dotted keys un-flattened to nested objects |
| POST   | `/client/v1/apply-info-from-poi`  | resolves a POI/profile name mismatch    |
| GET    | `/client/v1/tasks`                | dashboard to-do list                    |
| GET    | `/client/v1/devices`              |                                         |
| DELETE | `/client/v1/device/{id}`          |                                         |

## KYC — `customer_utils`

| Method | Path                                                        | Notes |
| ------ | ----------------------------------------------------------- | ----- |
| GET    | `/client/v1/document-categories`                            |       |
| GET    | `/client/v1/account-verification/token/{categoryId}/{typeId}` | Returns a provider session token **or** a presigned S3 PUT URL, depending on the document type's `api`. Pass `file_name`/`file_type` for `SYSTEM` uploads, `return_url` for hosted-redirect providers. |
| GET    | `/client/v1/account-verification/liveliness-token`          | only used by dead code |
| POST   | `/client/v1/document/upload`                                | `pages[]` = S3 object keys, plus `document_category_id` / `document_type_id` query params |

Document bytes go **directly to S3** via `aws_s3_utils.uploadToPreSignedS3Url`
(that request deliberately disables credentials and XSRF). Only object keys
reach the API.

## Quotes and transfer — `quote_utils`

| Method | Path                                | Notes                                    |
| ------ | ----------------------------------- | ---------------------------------------- |
| GET    | `/client/v1/quote`                  | live re-quote; params `amount_type`, `amount`, `payment_*_id`, `payout_*_id`, `payout_company_id` |
| POST   | `/client/v1/quote`                  | persists the quote → id for the wizard; takes `payout_company_id` |
| GET    | `/client/v1/quote/{id}`             | → `TransactionQuote`                     |
| POST   | `/client/v1/quote/recipient/{id}`   | `recipient_id`                           |
| POST   | `/client/v1/quote/confirm/{id}`     | `purpose_id`, `payment_method_id`, `payment_data`, `third_party_declaration_accepted` |

`GET /quote` failure modes the Calculator handles explicitly: `422` with
`errors.amount` / `errors.send_amount` (attributed to the send or receive field
by `amountType`), and `503` with a `message` (rates unavailable).

**Payout partner (SD-2460).** Only `GET /quote` says whether the corridor asks
the customer to choose who pays out: `require_payout_company_selection` and
`payout_companies` (id, code, title, best rate first). No saved quote carries
either. Where it is true and there is more than one partner,
`PayoutPartnerOptions` shows them and the choice is sent as `payout_company_id`
on the next `GET /quote`, `POST /quote` or `POST /recipient/send-money/{id}`. A
single partner is not shown: the quote already has them. The console keeps a
chosen partner only while it can pay the amount (SD-1753), so the screen always
shows the answer's `payout_company`, never the one pressed.

`pricingRefusal()` in `quote_utils` reads a refused pricing POST (Repeat, Save
Quote, Send Money to Recipient): `412 compliance_review_pending` stops, a
`422` on `send_amount` or `amount` belongs beside the amount, and a `422` on
`payment_country_id`, `payment_currency_id`, `payout_country_id`,
`payout_currency_id` or `payout_method_id` means the corridor is no longer
offered. A `422` on `payout_company_id` is not one of those: only that partner
is no longer offered, and the quote stays as it was.

Two answers from a partner re-price on Send again mean something else. From
Send Money to Recipient, a `422` "Invalid recipient." on those corridor fields
means the recipient is now paid on another channel, and a `404` means they have
been deleted; either way the quote is saved through `POST /quote` without them.
A `422` on `send_amount` means the amount cannot go through that partner, either
past their rates or, for an amount to receive, over the customer's sending limit
at their rate. The quote stays as it was.

An amount outside a payment channel's own limits is not refused, even on a
POST: the limit is priced in its place, with `amount_type` `send`. A `GET
/quote` says so in its alerts and a saved quote says nothing, so Send again
compares `amount_type` and `amount` with what it asked for.

`POST /quote/confirm/{id}` is the flow-control endpoint — see the `412` `type`
table in `CLAUDE.md`.

## Recipients — `recipient_utils`

| Method | Path                                          | Notes                       |
| ------ | --------------------------------------------- | --------------------------- |
| GET    | `/client/v1/recipients`                       | paginated                   |
| GET    | `/client/v1/recipients/whisper`               | typeahead                   |
| POST   | `/client/v1/recipients/add`                   | `payout_channel_id`, optional `quote_id` |
| GET    | `/client/v1/recipient/{id}`                   |                             |
| POST   | `/client/v1/recipient/edit/{id}`              |                             |
| DELETE | `/client/v1/recipient/{id}`                   |                             |
| GET    | `/client/v1/recipient/name-lookup/{channelId}` | resolves account → name    |
| POST   | `/client/v1/recipient/send-money/{id}`        | quote scoped to a recipient; takes `payout_company_id`, keeps the recipient |

## Payout configuration — `payout_channel_utils`

| Method | Path                          | Returns                                    |
| ------ | ----------------------------- | ------------------------------------------ |
| GET    | `/client/v1/payout/targets`   | country + currency pairs                   |
| GET    | `/client/v1/payout/methods`   | methods for a target                       |
| GET    | `/client/v1/payout/channel`   | **the channel + its `attributes[]`** — the form definition |

`/payout/channel` is what makes recipient forms dynamic. Its
`configuration` carries `recipient_type`, `confirm_account_number`,
`name_lookup_requirements`, `name_validation_requirements`.

## Transactions — `transaction_utils`

| Method | Path                                            | Notes                    |
| ------ | ----------------------------------------------- | ------------------------ |
| GET    | `/client/v1/transactions`                       | paginated                |
| GET    | `/client/v1/transaction/{id}`                   |                          |
| POST   | `/client/v1/transaction/payment/{id}`           | retry / re-init payment; Pay again after a cancel |
| POST   | `/client/v1/transaction/payment/{id}/cancel`    | Cancel payment (SD-1418); `{id}` is the transfer |
| POST   | `/client/v1/transaction/payment-sent/{paymentId}` | "I've made payment"    |
| POST   | `/client/v1/transaction/repeat/{id}`            | Send again (SD-2460): `amount_type` send with the transfer's raw `local_amount`, or receive with its raw `payout_amount`, or the amount typed for either; → a saved quote, for another amount (as `amount_type` send) where a payment channel's limits do not allow the one asked for, at today's rate with the transfer's recipient, or `recipient: null` if deleted since. Names no partner |
| GET    | `/client/v1/transaction/payment/currencies`     |                          |
| POST   | `/client/v1/transaction/statement`              | statement request        |

## Payment holding the account — `held_payment_utils`

Checkout's "Cancel it and continue" on `payment_amount_collides`, by `held_by.kind`.
The order calls are written out here because checkout must not import travel.

| Method | Path                                                              | Notes                  |
| ------ | ----------------------------------------------------------------- | ---------------------- |
| POST   | `/client/v1/transaction/payment/{id}/cancel`                      | `transfer`             |
| POST   | `/client/v1/travel/order/{id}/payment/{paymentId}/cancel`         | `service_order`, HOTELS |
| POST   | `/client/v1/travel/flights/order/{id}/payment/{paymentId}/cancel` | `service_order`, FLIGHTS |
| POST   | `/client/v1/wallet/topups/{id}/cancel`                            | `wallet_topup`         |

## Flights — `flight_utils`, `order_utils` with FLIGHTS

Licensed as `FLIGHTS`, apart from hotels (SD-2397). Pay calls Book a Flight,
which holds the seats before any money moves; the order then carries
`pay_by`, and unpaid seats are given back about a minute after it (SD-2408).

| Method | Path                                                       | Notes |
| ------ | ---------------------------------------------------------- | ----- |
| GET    | `/client/v1/travel/flights/locations`                      | `q`; airports and cities |
| POST   | `/client/v1/travel/flights/search`                         | by price |
| POST   | `/client/v1/travel/flights/availability`                   | by schedule, one way, unpriced |
| GET    | `/client/v1/travel/flights/offer/{id}/branded-fares`       | fare options |
| POST   | `/client/v1/travel/flights/quote/{offerId}`                | prices an offer |
| GET    | `/client/v1/travel/flights/quote/{id}`                     | `410` once the price lapses |
| POST   | `/client/v1/travel/flights/booking/{quoteId}`              | sent once; `409`, `502`, or `UNRESOLVED` |
| GET    | `/client/v1/travel/flights/orders`                         | list rows carry no `pay_by` |
| GET    | `/client/v1/travel/flights/order/{id}`                     | `pay_by`, `is_paid`, `is_ticketed` |
| GET    | `/client/v1/travel/flights/payment-methods`                |       |
| POST   | `/client/v1/travel/flights/order/{id}/payment`             | `409` `booking_no_longer_held`, `booking_awaiting_confirmation` |
| POST   | `/client/v1/travel/flights/order/{id}/payment/{paymentId}/cancel` |       |
| GET    | `/client/v1/travel/flights/order/{id}/cancellation`        | what cancelling would cost; offered on paid bookings only |
| POST   | `/client/v1/travel/flights/order/{id}/cancellation`        |       |

## Wallet — `wallet_utils`

| Method | Path                                       | Notes                              |
| ------ | ------------------------------------------ | ---------------------------------- |
| GET    | `/client/v1/wallet/subscription`           | **the availability probe** — its 404 body is meaningful |
| POST   | `/client/v1/wallet/subscription`           | `terms_version_id` (accept)        |
| POST   | `/client/v1/wallet/subscription/close`     | requires zero balance              |
| GET    | `/client/v1/wallet/terms`                  |                                    |
| GET    | `/client/v1/wallet`                        | balances                           |
| GET    | `/client/v1/wallet/movements`              | paginated ledger                   |
| GET    | `/client/v1/wallet/deposit-instructions`   |                                    |
| GET    | `/client/v1/wallet/topups`                 |                                    |
| POST   | `/client/v1/wallet/topups`                 | declare an incoming top-up         |
| POST   | `/client/v1/wallet/topups/{id}/cancel`     |                                    |
| POST   | `/client/v1/wallet/spend-otp`              | `quote_id`; authorises a wallet spend |

Refusal `type` values are enumerated in `enums/wallet_refusal_type.js`.

## Reference data

| Method | Path                                             | Composable          |
| ------ | ------------------------------------------------ | ------------------- |
| GET    | `/client/v1/countries`                           | `country_utils` (cached) |
| GET    | `/client/v1/countries/source`                    | `country_utils`     |
| GET    | `/client/v1/resources/relationships`             | `resource_utils`    |
| GET    | `/client/v1/resources/occupations`               | `resource_utils`    |
| GET    | `/client/v1/resources/currency-salary-ranges`    | `resource_utils`    |
| GET    | `/client/v1/resources/sub-delivery-options/{id}` | `resource_utils`    |
| GET    | `/client/v1/monthly-budgets/current`             | `monthly_budget_utils` |
| GET    | `/client/v1/monthly-budgets/history`             | `monthly_budget_utils` |
| POST   | `/client/v1/monthly-budgets`                     | `monthly_budget_utils` |

## Broadcast channels

| Channel                          | Events                                                   |
| -------------------------------- | -------------------------------------------------------- |
| `client-customer.{customerId}`   | `CustomerDocumentUploaded`, `CustomerDocumentProcessing`, `CustomerDocumentApproved`, `CustomerDocumentRejected` |
| `client-payment.{paymentId}`     | `PaymentTransactionStateUpdated`                          |
| `client-transaction.{transactionId}` | transaction state updates                            |
| `client-service-order.{orderId}` | `.flight.disrupted` on a flight booking                   |

## Backend endpoints the SPA does not use

The console exposes considerably more than this SPA consumes. Present in
`routes/api.php` but unused here — relevant if you are asked to build one of
these features, since the backend side may already exist:

`/client/v1/get-app-token`, `/biometric-enrolment`, `/biometric-login`,
`/create-pin`, `/address/autocomplete`, `/account-closure`,
`/account-closure-reasons`, `/exchange-rates`, `/exchange-rate-alert*`,
`/public/quote`, `/service-status`, `/version-update`,
`/customer/identity-verification-token`, `/customer/attributes`, and the
`/travel/*` hotel-booking family (used only by `feature/travel_hotels`).
