import {describe, expect, it} from 'vitest';
import {readdirSync, readFileSync} from 'node:fs';

// SD-1821: one brand's card checkout told customers they could pay for "un día
// más", worked out from the payment's expires_at. That field is when the
// platform's sweep cancels an attempt nobody paid, not time the customer is
// given, and the window behind it is configuration that changes per provider
// and per installation. A payment is asked for now, and no screen says how
// long the customer has.
const sourceFiles = (dir) => readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
  const path = `${dir}/${entry.name}`;
  if (entry.isDirectory()) return sourceFiles(path);
  return /\.(?:js|vue)$/.test(entry.name) ? [path] : [];
});

const READS_EXPIRY = /\bexpiresAt\b|\bexpires_at\b/;

// Models map the field and are allowed to; nothing else is, unless it is named
// here with the reason.
const MAY_READ_EXPIRY = {
  // A hotel quote's price hold: how long a price is held while the customer
  // checks the details. It is a hold on a price, not time to pay.
  'src/views/Travel/Hotels/HotelQuoteView.vue': 'hotel price hold',
  // A flight quote's price hold, as the hotel's (SD-2397).
  'src/views/Travel/Flights/QuoteView.vue': 'flight price hold',
  // When a flight search lapses its offer ids die, so the results are marked
  // out of date at that moment. Never shown as a time (SD-2397).
  'src/views/Travel/Flights/IndexView.vue': 'flight search lapse',
};

// SD-2397: a flight's seats are held before it is paid for. The screens showed
// the airline's ticketing deadline (confirmation.last_ticketing_at, and the
// quote's ticketing_deadline) as "Pay by"; it is the airline's own, days away,
// and is not a time to pay. No screen reads it.
const READS_TICKETING_DEADLINE = /\blastTicketingAt\b|\blast_ticketing_at\b|\bticketingDeadline\b|\bticketing_deadline\b/;

// SD-2408 (ruled 21 Dec, the flights pay flow handout): the one exception to
// SD-1821. Seats are booked with the airline when the customer presses Pay and
// are given back at pay_by unless paid, so a flight's payment screens count
// down to pay_by and say the limit in plain words. Money sent after it does not
// buy the seats and is returned by hand. Only the flight models and the one
// clock read it, so every screen that shows the time also reads the order
// again when it runs out.
const READS_PAY_BY = /\.payBy\b|\.pay_by\b/;

const PAY_BY_CLOCK = 'src/composables/travel/flights/pay_by.js';

// Catalogue strings allowed to give a time to pay, with the reason.
const MAY_GIVE_TIME_TO_PAY = {
  'en.json flights.pay.releasedIfLate': 'SD-2408: a flight is paid inside pay_by, or its seats are released',
};

// The shapes the removed copy took, in English and in one brand's Spanish. It
// cannot catch a deadline put in other words ("you have a day"), nor a figure
// in text the console sends (payment_terms, a bank account's instruction),
// which is the console's.
const DEADLINE_WORDING = /\bpay by \{|\bpay within\b|\bpayable for\b|\bpayment window\b|\b24 ?h\b|\b\d+ ?(?:hours?|horas?)\b|\bexpires \{|\bpagar durante\b|\bplazo de pago\b/i;

const strings = (node, path = '') => (typeof node === 'string'
  ? [[path, node]]
  : Object.entries(node).flatMap(([key, value]) => strings(value, path ? `${path}.${key}` : key)));

describe('no screen gives the customer a time to pay', () => {
  it('reads expires_at only in the models and the named exceptions', () => {
    const offenders = sourceFiles('src')
      .filter(file => ! file.startsWith('src/models/') && ! (file in MAY_READ_EXPIRY))
      .filter(file => READS_EXPIRY.test(readFileSync(file, 'utf8')));

    expect(offenders, `expires_at is the sweep's, not the customer's (SD-1821). Read the payment state instead:\n  ${offenders.join('\n  ')}`)
      .toEqual([]);
  });

  it('names no exception that has stopped reading it', () => {
    const stale = Object.keys(MAY_READ_EXPIRY).filter(file => ! READS_EXPIRY.test(readFileSync(file, 'utf8')));

    expect(stale, 'an exception nobody needs any more only widens the gap').toEqual([]);
  });

  it('reads a flight\'s ticketing deadline only in the models', () => {
    const offenders = sourceFiles('src')
      .filter(file => ! file.startsWith('src/models/'))
      .filter(file => READS_TICKETING_DEADLINE.test(readFileSync(file, 'utf8')));

    expect(offenders, `the airline's ticketing deadline is not a time to pay and is not shown (SD-2397, SD-2408):\n  ${offenders.join('\n  ')}`)
      .toEqual([]);
  });

  it('reads a flight\'s pay_by only in the flight models and its clock', () => {
    const offenders = sourceFiles('src')
      .filter(file => ! file.startsWith('src/models/travel/flights/') && file !== PAY_BY_CLOCK)
      .filter(file => READS_PAY_BY.test(readFileSync(file, 'utf8')));

    expect(offenders, `count down to pay_by with usePayBy, which reads the order again when it runs out (SD-2408):\n  ${offenders.join('\n  ')}`)
      .toEqual([]);
  });

  it('has a pay_by clock that still reads pay_by', () => {
    expect(READS_PAY_BY.test(readFileSync(PAY_BY_CLOCK, 'utf8')), 'an exception nobody needs any more only widens the gap').toBe(true);
  });

  const catalogueStrings = () => readdirSync('src/locales')
    .filter(name => name.endsWith('.json'))
    .flatMap(name => strings(JSON.parse(readFileSync(`src/locales/${name}`, 'utf8')))
      .map(([key, text]) => [`${name} ${key}`, text]));

  it('has no deadline wording in any catalogue, but the named exceptions', () => {
    const offenders = catalogueStrings()
      .filter(([where, text]) => DEADLINE_WORDING.test(text) && ! (where in MAY_GIVE_TIME_TO_PAY))
      .map(([where, text]) => `${where}: ${text}`);

    expect(offenders, `a payment is asked for now, with no time attached (SD-1821):\n  ${offenders.join('\n  ')}`)
      .toEqual([]);
  });

  it('names no catalogue exception that has stopped giving a time', () => {
    const found = Object.fromEntries(catalogueStrings());
    const stale = Object.keys(MAY_GIVE_TIME_TO_PAY).filter(where => ! (where in found) || ! DEADLINE_WORDING.test(found[where]));

    expect(stale, 'an exception nobody needs any more only widens the gap').toEqual([]);
  });
});
