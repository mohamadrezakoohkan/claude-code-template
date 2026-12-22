/**
 * A problem the buyer can solve. The message says what happened, in words for a person: no names of tools or
 * fields. The next step says what to do, in words for an AI agent, which gets both. The page shows a person only
 * the message, because its buttons are the next step. Any other error is a fault in the shop, and its details
 * stay in the server log.
 */
export class BuyerError extends Error {
  readonly nextStep: string;

  constructor(message: string, nextStep: string) {
    super(message);
    this.nextStep = nextStep;
  }
}
