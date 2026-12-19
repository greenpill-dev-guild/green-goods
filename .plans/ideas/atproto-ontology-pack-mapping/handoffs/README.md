# Handoffs

No lane has started, so there are no lane handoffs yet. They are written when the hub moves to
`active`.

A session picking this up reads the spec's [decision log](../spec.md#5-decision-log) first, then the
[steps](../plan.todo.md#steps-in-dependency-order). T1 to T5 do not depend on
unbuilt local-first work. The maintainer accepted all 18 decisions on 19 December 2026.
T1 and T2 are done. Each later step still waits for its own go-ahead.

Before any claim of `passed` or `completed`, a lane handoff carries the validation receipt and the
failing-then-passing test proof described in the repository's plan template.
