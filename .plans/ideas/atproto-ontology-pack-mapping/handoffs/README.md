# Handoffs

No lane has started, so there are no lane handoffs yet. They are written when the hub moves to
`active`.

A session picking this up reads the spec's [decision log](../spec.md#5-decision-log) first, then the
[steps](../plan.todo.md#steps-in-dependency-order). T1 to T5 do not depend on
unbuilt local-first work. T1 corrects facts and needs no decision; the others need the maintainer's
answers to the decisions they name.

Before any claim of `passed` or `completed`, a lane handoff carries the validation receipt and the
failing-then-passing test proof described in the repository's plan template.
