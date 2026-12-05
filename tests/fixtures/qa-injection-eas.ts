// Injected EAS attestations for the deployed read suites: a scenario's `extensions.eas` part is
// answered on the EAS GraphQL reads the page sends. Not built yet, so it claims no request.
import type { RequestHandler } from "./qa-injection";

export const easHandler: RequestHandler = {
  name: "eas",
  matches: () => false,
  answer: async () => false,
};
