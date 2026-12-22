// Where a flight booking stands with the airline, as Book a Flight answers it
// in `booking.state` (SD-2397). Only that call sends it: everywhere else the
// screens are driven by the order's own state, is_paid and is_ticketed.
//
// A booking is not a ticket. PNR-CREATED means the seats are held and nothing
// is ticketed yet, paid or not.
const FlightBookingState = Object.freeze({
    // The seats are held until the ticketing deadline.
    PNR_CREATED: 'PNR-CREATED',
    // The airline did not answer, so the seats may or may not be held. The
    // booking is shown as pending, cannot be paid or cancelled, and is never
    // booked again: a second call could hold a second set of seats.
    UNRESOLVED: 'UNRESOLVED',
    TICKETED: 'TICKETED',
    // The deadline passed with no tickets. Nothing is refunded automatically;
    // the operator's team handles it.
    EXPIRED_UNTICKETED: 'EXPIRED-UNTICKETED',
    CANCELLED: 'CANCELLED',
    // Never held. Anything paid is refunded in full.
    FAILED: 'FAILED',
});

export default FlightBookingState;
