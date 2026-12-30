# ship-change

This skill stops at the stage you request. A readiness check leaves your files and Git unchanged. A commit stays local. It publishes only when you ask it to push, open a pull request or update one.

**When to use it:** Ask for a readiness check, a local commit, a push or a pull request, or to address the review comments on one.

**What you get:** The result and evidence for your requested stage. A push requires the push gate. Pull request readiness also requires green GitHub CI on the current head.

**How to invoke:** Name the stage you want. A dry run only describes the checks.

[`SKILL.md`](./SKILL.md) in this folder is the executable contract; this README is the human
summary the [Skills Catalog](https://docs.greengoods.app/builders/agentic/skills) projects.
