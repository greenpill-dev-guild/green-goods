# Green Goods v2.2.0 stabilization

**Stage** backlog · **Priority** P0 · **Created** 2026-12-18

A gardener should be able to join a garden, record work on a phone with a poor connection, close the App and return to find their work intact. A steward, never the gardener who submitted it, should see it once, make a decision and pay an eligible reward once. Both people should know what happened and what they can safely do next.

## Release decision

Use eleven working days with one engineering lead, who is also the QA. Aim for production on day 9, Tuesday 5 January 2027, and reserve the last two days for observation and recovery. The lead can hold the release at any point. Ship only with passing evidence and the maintainer available to respond. On 23 December the lead decided to run this release alone, so [the plan's single-person release section](plan.todo.md#single-person-release) says how each check that named a second person changes and what it no longer proves.

- Finish the relevant reliability work, verify sign-in and offline recovery, and make the App, Hub and Agent agree on identity, status and payment.
- Retire Sentry. The account is gone. Verify PostHog, error alerts and independent Agent monitoring. Recovery cannot rely on Sentry.
- Evaluate contract upgrades against a concrete before-and-after task. The first candidate lets one promise cover 120 linked works. Prove voucher compatibility and secure separate execution approval.
- Fix the most consequential friction in the tested journeys. Preserve the time for two QA passes. Hold new features, unrelated redesigns and broad maintenance outside the release.

## Success

Show the complete journey on real phones, with a recoverable interruption and independent readback. Record a second account's isolation, the steward's decision and the final receipt where applicable. No unresolved high-impact failure or missing mandatory evidence can pass the gate. Report sparse production usage honestly.

Start with [the release checklist](plan.todo.md). Use [the design and risk decisions](spec.md) and [the acceptance matrix](eval.md) for implementation and release review. [Green Goods v2.2.0 QA & Release](https://linear.app/green-goods/project/green-goods-v220-qa-and-release-d04d5f70ca09) holds the existing work. This plan authorizes no merge, deployment, live write, signature or transfer.
