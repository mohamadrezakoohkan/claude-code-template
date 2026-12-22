/**
 * A problem the buyer can solve. The message is shown to the buyer as it is, so it must say what to
 * do next. Any other error is a fault in the shop, and its details stay in the server log.
 */
export class BuyerError extends Error {}
