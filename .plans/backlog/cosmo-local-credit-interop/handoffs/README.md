# Handoffs

[Voucher go-live packet on Gnosis, 7 December 2026](voucher-golive-packet.md) is the PRD-1100
packet: the rehearsed TAS pool steps plus the escrow and reward adapter upgrades from PRD-1598 and
PRD-1599, its committed manifests, how the first upgrade is scheduled, the reserve policy format
and the inputs still pending. Nothing in it is signed or sent.

[Family Garden voucher pilot preparation](family-garden-voucher-pilot-preparation.md) records the
bounded new collective-issuer setup, unresolved service/control inputs and implementation sequence.
It authorizes no deployment, funding or runtime activation; existing release records below retain
their dated scope.

[Current live pilot deployment package](codex-live-pilot-deployment.md) owns the 22 October
hackathon release decision, the 24 October live target, exact deployment preparation and technical
inputs. External audit intake and a two-week testnet wait are not hackathon prerequisites;
focused tests, deployment simulation, post-deployment smoke and existing contract/Safe controls
remain. The [working issuer terms](../pilot-issuer-terms.md) record accepted service prices/caps,
capacity distinctions and draft remedies, including the selected Claude Team offer.
Older local-only dispatch limits below are historical.

[Tech and Sun steward Safe finalize runbook, 26 October](tas-steward-safe-finalize-runbook.md)
closes the bootstrap-mode gap found in the 26 October review, in which every mirrored steward
could sign alone. It also records the general steward Safe model accepted the same day.

[Dual-chain steward Safes, 29 October](dual-chain-steward-safes.md) extends that model with a native
Arbitrum Safe, automatic source owner reconciliation and bounded release tooling for another
garden. Deployment and activation remain separate from the private preparation package.

[Green Goods voucher offers publishing runbook, 27 October](green-goods-offer-publishing-runbook.md)
publishes the approved assisted-session and Claude offers after the Gnosis mint, limit and approve
batch. Its [terms script](green-goods-offer-terms-batch.mjs) builds a steward's sending page or a Safe
file and checks the agent before seeding; both paths were rehearsed on local forks, and the live
offers went out from a steward account on 27 October.

[Current account/provider proof](codex-gnosis-account-provider-proof.md) owns the root-signing
traces, native batch candidate review and open same-address/provider gates. The
[helper/failure record](codex-helper-provenance-and-failure-safety.md) retains exact provenance
limits and the distinction between validation rollback and execution failure.
[Local blocker repair](codex-local-blockers-and-readiness.md) and the
[connected voucher pilot](codex-local-voucher-pilot.md) retain their dated selected proof;
neither certifies actual member control or live readiness.

[Claude: architecture review and second pass](claude-architecture-review.md) reviews the corrected
voucher-plus-G$ proposal against primary protocol sources. It permits a review artifact, not
runtime implementation or automatic acceptance of the recommendation.

[Claude: architecture review results](claude-architecture-review-results.md) is that review,
completed on 20 October. It recommends no CommitmentPooling upgrade and an allowance-bounded
issuer budget, and lists the decisions that stay with Afo; Afo accepted the no-core-upgrade
boundary the same day as the PRD-1315 candidate.

[Claude: conformance evidence, 20 October](claude-conformance-evidence-2026-10-20.md) records the
read-only proofs that the deployed Gnosis implementations match the published v1.0.0 artifacts and
that both CCIP routers quote the settlement codec's message shape.

[Claude: Linear correction drafts, 20 October](claude-linear-correction-drafts-2026-10-20.md)
holds the issue texts applied to Linear on 20 October after Afo's approval (one retitle,
thirteen description edits, three comments; states, assignees, cycles and dates preserved).

[Claude Fable: research and pitch](claude-fable-research-pitch.md) is the authorized continuation
prompt for research and draft marketing materials. It does not dispatch runtime implementation.

[Claude: PRD-1096 dispatch draft, 20 October](prd-1096-rehearsal-dispatch-draft.md) is the
contracts-lane handoff for the fork rehearsal under the five defaults Afo adopted that day. Afo
approved it with all eight assumptions the same evening. It is not runnable until it is saved at
the lane's reserved path and dispatched.

[Claude: Linear drafts for the voucher direction, 21 October](claude-linear-voucher-direction-drafts-2026-10-21.md)
holds the issue edits and comments for Afo's five voucher-direction decisions, applied to Linear
on 21 October after his approval and read back.

[Codex: earned-voucher contracts](codex-contracts.md) owns the accepted 21 October implementation,
working-tree validation and remaining gates. The other lane paths remain reserved and blocked.
The current spec supersedes the older candidate decisions in the second-pass results and the
dated conformance evidence above.
The [first pass](../architecture-alignment.md), [upgrade proposal](../commitment-upgrade-plan.md)
and [delivery alignment](../delivery-alignment.md) preserve the earlier reasoning. Historical
recommendations do not override the accepted specification or later source-backed proof.
RESR-74's completed research remains dated evidence.

[Codex: direct Gnosis voucher purchases](codex-contracts-purchases.md) records the preceding bounded
implementation, clean-room interface/configuration proof, session alignment and current limits.
It preserves the earned-voucher runtime; its dated results do not certify service access.

[Codex: personal G$ purchases and voucher redemption](codex-service-access.md) is the updated
implementation prompt for the existing local branch, without a worktree. The user has now
dispatched it after proof-gap closure. [The execution continuation](codex-service-access-execution.md)
owns closed purchase proof gaps, the approved validator repair and service implementation evidence.
The [selected API/storage record](codex-service-access-api.md) was written before source edits.
Focused core/funding/escrow, full package/verifier, storage, size, pinned forks and selected
component proofs pass. The execution continuation preserves the initially failed checks,
bounded repairs, source identities and proof limits. No live-release readiness is claimed.

[Codex: local service-access integration](codex-service-access-integration.md) records the next
accepted sequence: Indexer projections, Shared state/actions and member journeys. Cohesive local
commits are authorized; production activation and member-signing proof remain gated. Its labeled
DEV rehearsal does not certify transaction execution or service delivery.

[Codex: voucher safeguards reconciliation](codex-voucher-reconciliation.md) records the user's
newer acceptance, escrow setup and immutable final settlement requirements. Earlier local
contract and incremental-release proof remains dated checkpoint evidence. Its signed checkpoint
and later safeguard implementation are recorded in that handoff; the earlier pending-signing
boundary is historical. Personal G$ and every live gate remain separate.
