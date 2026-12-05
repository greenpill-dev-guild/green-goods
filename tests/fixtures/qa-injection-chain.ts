// Injected contract reads for the deployed read suites: a scenario's `extensions.chain` part is
// answered on the page's eth_call requests. Not built yet, so it claims no request.
import type { RequestHandler } from "./qa-injection";

export const chainHandler: RequestHandler = {
  name: "chain",
  matches: () => false,
  answer: async () => false,
};
