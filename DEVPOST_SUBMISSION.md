# VeriMesh — Zyrelyx Global AI Hackathon Submission Packet (Devpost)

- **Hackathon:** Zyrelyx Global AI Hackathon (`https://zyrelyx-global-ai-hackathon.devpost.com/`)
- **Deadline:** December 31, 2026 (`Judging: Jan 1–8, 2027 | Winners: Jan 9, 2027`)
- **Cash Prizes:** 1st Place `$7,000` cash | 2nd Place `$5,000` cash | 3rd Place `$3,000` cash (+ Adaption Labs credits)
- **License:** MIT (`LICENSE`)

---

## Copy-Paste Devpost Fields

### Project Name
`VeriMesh — Cryptographically Attested Multi-Agent Runtime`

### Elevator Pitch / Tagline (<= 200 chars)
`Cryptographically attested 5-agent topological DAG runtime with Web Crypto SHA-256 Merkle receipt chains, adversarial verification, policy guardrails, chaos recovery, and time-travel replay.`

### Built With (Tags)
`TypeScript`, `React 19`, `Vite 6`, `Web Crypto API (SHA-256)`, `Vitest`, `Playwright`, `GitHub Actions`, `SVG`

---

## Full Devpost Story (Mapped to All 4 Zyrelyx Judging Rubric Dimensions)

### Inspiration & Real-World Utility (25% — Real-World Utility & Scalability)
Production enterprise multi-agent systems fail silently on three real failure modes that block adoption in finance, SRE, and DevSecOps:
1. **Transient upstream rate limits & timeouts (HTTP 429 / SLA stalls)** that crash multi-step chains mid-flight without circuit-breaker isolation or fallback workers.
2. **Silent hallucinations and arithmetic drift** in downstream agent tool calls that propagate fabricated totals, commit SHAs, or suppressed CVEs into automated actions.
3. **Unguarded high-blast-radius actions** exceeding financial disbursement ceilings or canary traffic limits — leaving behind unstructured text logs that no SRE, CFO, or SOX/SOC2 auditor can cryptographically verify.

**VeriMesh** solves all three across **three complete, realistic enterprise workflows** backed by real deterministic computation (zero mocked text streams) and **zero API keys required** to evaluate:
- **Cloud Incident Triage & Safe Rollback (`SRE / Production Ops`):** Correlates SEV-1 `checkout-api` p99 latency & 5xx error z-scores across 4 regional clusters (`INC-2026-1221-884`), attributes the offending deployment commit (`9f4e2a8c1d7b`), redacts on-call PII emails, and enforces a `<= 35%` canary blast-radius guardrail — blocking unguarded 100% rollbacks and safely scoping down to 25% regional tranches.
- **FinOps Invoice & Treasury Reconciliation (`Finance / Autonomous Treasury`):** Audits an 8-invoice `$148,920` Q4 treasury batch, enforces double-entry conservation (`totalInvoiced === settled + pending + disputed`), catches duplicate billing (`INV-9044-DUP`), unauthorized vendors (`Apex Shadow Consulting`), and FX slippage (`$1,080`), holding `$37,750` disputed while capping auto-disbursement at `$21,400` under the `$25,000` policy ceiling (escalating over-cap batches behind a human dual-approval gate).
- **Release Gate & Supply-Chain SBOM Compliance (`DevSecOps / Security`):** Audits `verimesh-core@2.4.0` across 8 direct/transitive packages, exposing lockfile SHA-256 tampering (`byte-frame-parser`), prohibited `AGPL-3.0` copyleft licensing (`graph-layout-kit`), and critical CVEs (`CVSS 9.1` / `8.6`), deterministically enforcing a mandatory Release Hold and remediation plan.

---

### How We Built It — Technical Architecture & Engineering Depth (35% — Technical Architecture & Engineering Depth)
VeriMesh is engineered as a strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), zero-backend client-side multi-agent runtime with clear separation between orchestration, domain tools, cryptography, and telemetry UI:

1. **5-Agent Asynchronous Topological DAG Engine (`src/runtime/dagEngine.ts`, `src/runtime/agents.ts`):**
   - `PlannerAgent` synthesizes an execution plan validated by **Kahn's topological sort** (`validateAndPartitionDAG`), deterministically rejecting cycles or dangling edges and partitioning independent nodes into parallel waves (`Wave 0 -> Wave 1A/1B -> Wave 2A/2B -> Wave 3`).
   - Nodes inside Wave 1 and Wave 2 execute concurrently via genuine `Promise.all` parallelism, with per-node timeouts, bounded retries, exponential backoff, and explicit circuit-breaker state transitions (`CLOSED -> OPEN -> HALF_OPEN -> CLOSED`).
   - `ToolExecutorAgent`, `PolicyGovernorAgent`, `AdversarialVerifierAgent`, and `SupervisorRecoveryAgent` communicate via typed payload snapshots with zero hidden global state.
2. **Web Crypto SHA-256 Hash-Chained Merkle Receipt Ledger (`src/runtime/receiptLedger.ts`):**
   - Uses native Web Crypto (`globalThis.crypto.subtle.digest('SHA-256', ...)`) — zero external crypto polyfills — with recursive lexicographical canonical JSON (`canonicalStringify`) so digests are bit-identical across browsers and Node 20+.
   - An internal **async promise-chained mutex queue** (`appendQueue`) serializes concurrent `Promise.all` wave appends onto a strictly monotonic hash chain (`prevHash === receipts[i-1].receiptHash`) with zero index or fork races.
   - Builds a binary SHA-256 Merkle tree over all receipt hashes with per-leaf inclusion proof generation (`generateMerkleProof`) and independent verification (`verifyMerkleProof`).
   - Independent verifier `verifyReceiptChain()` validates monotonic indices, `prevHash` continuity, canonical `payloadHash`, header `receiptHash`, and Merkle root commitment, pinpointing the exact altered receipt index and digest divergence.
3. **Deterministic Time-Travel Snapshot Replay (`TimelineSnapshot`):**
   - Captures immutable wave-by-wave DAG state snapshots (nodes, edges, latencies, receipt counts, costs, and progressive Merkle roots), letting operators scrub, step, or play/pause across the full execution history.
4. **Zero-Key Engine + Memory-Only Optional BYOK Adapter (`src/runtime/llmAdapter.ts`):**
   - Supports optional live mission-brief enrichment via **OpenAI**, **Anthropic**, and **Google Gemini** REST APIs with strict JSON schema validation, 9-second abort timeouts, and automatic deterministic fallback. API keys live strictly in React component RAM and never touch `localStorage`, cookies, or disk.

---

### What Makes VeriMesh Novel (25% — Innovation & Originality)
Instead of treating agent safety as post-hoc prompt instructions or passive log viewers, VeriMesh introduces **three verifiable primitives inside the execution loop itself**:
1. **Zero-Trust Adversarial Verification (`AdversarialVerifierAgent`):** Never trusts executor claims — independently recomputes conservation equations, commit provenance, and lockfile SHA-256 equality directly against raw source datasets, quarantining corrupted payloads (`TAINT QUARANTINED`) before downstream actions fire.
2. **Interactive One-Click Chaos Fault Injection (`Inject All 3 & Run`):** Judges don't have to take reliability claims on faith — one click injects a simultaneous HTTP 429 timeout, hallucinated/corrupted output, and policy cap/blast-radius breach, letting judges watch circuit-breaker recovery, taint quarantine + clean quorum re-execution, and policy scope-down resolve `3/3` faults autonomously.
3. **Live Interactive Tamper Proof (`Tamper Step #2`):** Judges can maliciously mutate Receipt #2 directly in the browser and immediately verify cryptographic detection (`TAMPER DETECTED AT RECEIPT #2`, exact `ATTESTED` vs `COMPUTED` SHA-256 digests, and invalidated Merkle inclusion proof), then restore the attested chain and export the full signed JSON audit bundle.

---

### Walkthrough Video & Verification Documentation (15% — Walkthrough Video & Docs)
- **Broadcast-Quality Narrated HD Walkthrough Video:** [`docs/verimesh_demo.mp4`](./docs/verimesh_demo.mp4)
  - **Format:** `1440×900` progressive, `24 fps` constant H.264 (High Profile, `yuv420p`) + `48 kHz` stereo AAC (`114 kbps`, broadcast `-16 LUFS` loudness normalized)
  - **Narration:** Synchronized neural voiceover (`en-US-ChristopherNeural`) across 6 timed chapters (`94.74s` total, `5.18 MiB` — instant YouTube/Devpost upload)
  - **Chapters Covered:**
    1. `0:00–0:18` — Production multi-agent failure modes, 5-agent DAG + Web Crypto SHA-256 Merkle architecture, live Cloud Incident RCA execution
    2. `0:18–0:34` — Live `Inject All 3 & Run` chaos stress test (429 circuit breaker, AdversarialVerifier quarantine, PolicyGovernor 100%→25% safe scope-down, `3/3` autonomous recovery)
    3. `0:34–0:50` — Interactive `Tamper Step #2` cryptographic mismatch diagnosis, chain restoration, `Node Audit` quarantined taint diff & invariant checks, and `Dataset` view
    4. `0:50–1:10` — Multi-domain enterprise scale: `FinOps Reconciliation` (`$37,750` disputed held / `$21,400` released under `$25,000` cap) + `Release Gate & SBOM` (lockfile SHA-256 tamper, `AGPL-3.0`, critical CVEs)
    5. `1:10–1:26` — Deterministic `Time-Travel Replay` snapshot scrubbing across DAG waves + `Zero-Key Mode` RAM-only BYOK drawer (OpenAI / Anthropic / Gemini)
    6. `1:26–1:35` — Closing verified state & one-click JSON audit export
- **Automated Verification Evidence:**
  - `npm run typecheck`: `0` TypeScript errors (`tsc --noEmit`, strict + `noUncheckedIndexedAccess`)
  - `npx vitest run`: `12/12` Vitest unit & E2E tests passing (canonical SHA-256 digests, concurrent `Promise.all` mutex serialization, Merkle inclusion proofs, tamper index detection, Kahn cycle rejection, all 3 domain engines + invariants, simultaneous 3-fault recovery, and BYOK fallback)
  - `npm run build`: Clean production Vite build (`./dist`, `base: './'` for GitHub Pages subpath compatibility)
  - Playwright Visual & E2E QA (`qa/e2e_visual_qa.py`): `6/6` checks PASS (`all_passed: true`), `0` console errors, `0` page errors, `0` failed requests, `0` horizontal overflow at both `1440×900` and `1280×800`
  - Visual Screenshots: `docs/screenshots/01_initial_1440.png` through `07_responsive_1280.png`

---

## Challenges & What's Next
- **Challenges Overcome:** Guaranteeing deterministic, race-free SHA-256 hash chaining across truly concurrent `Promise.all` DAG waves required a promise-chained async mutex and recursive lexicographical JSON canonicalization (`canonicalStringify`) so browser Web Crypto and Node 20+ produce bit-identical digests without third-party cryptographic dependencies.
- **What's Next:** Pluggable remote KMS / hardware-enclave receipt signing (Ed25519 / Sigstore Cosign anchoring), OpenTelemetry trace bridge for Datadog/Grafana ingestion, and persistent distributed worker queues (Temporal / NATS JetStream) preserving the exact same deterministic receipt verification contract.

---

## 1-Minute Live Deployment & Devpost Submission Runbook
1. Publish standalone public repo from `projects/verimesh-ai/` (`gh repo create Kobflish1/verimesh-ai --public --source=. --push`) — GitHub Actions `.github/workflows/deploy-pages.yml` automatically runs `npm ci`, `npm run typecheck && npm test && npm run build`, and deploys `./dist` live to `https://kobflish1.github.io/verimesh-ai/` (or deploy via Vercel using `vercel.json`).
2. Upload `docs/verimesh_demo.mp4` (`94.74s`, `5.18 MiB`, 1440×900 24fps H.264 + 48kHz AAC) to YouTube/Loom (public/unlisted) and paste the live app URL, GitHub repo URL, video URL, and copy-paste rubric sections above into `https://zyrelyx-global-ai-hackathon.devpost.com/` before **December 31, 2026**.
