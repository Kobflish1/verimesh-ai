# VeriMesh — Cryptographically Attested Multi-Agent Runtime

> **Submission for the Zyrelyx Global AI Hackathon**  
> Enterprise-grade multi-agent DAG orchestration where every planning decision, deterministic tool computation, policy guardrail check, adversarial invariant audit, and autonomous fault recovery is sealed into a live **Web Crypto SHA-256 hash-chained Merkle Receipt Ledger** with **Time-Travel Snapshot Replay**, **Interactive Chaos Fault Injection**, and **Zero-Key + Optional In-Memory BYOK LLM Support**.

- **License:** [MIT](./LICENSE)
- **Narrated HD Walkthrough Video:** [`docs/verimesh_demo.mp4`](./docs/verimesh_demo.mp4) (1440×900 · 24fps H.264 + 48kHz AAC narrated end-to-end demo)
- **Zero-Key Live Runtime:** Runs 100% deterministically in-browser with zero backend or API keys required — judges can test all 3 enterprise workflows, inject all 3 simultaneous faults, tamper the ledger, and export attested JSON audit bundles in seconds.

---

## Why VeriMesh Exists

Production multi-agent frameworks fail silently on three real operational failure modes:
1. **Transient upstream rate limits & timeouts (HTTP 429 / SLA stalls)** that crash entire pipelines without circuit-breaker isolation or fallback workers.
2. **Silent hallucinations & broken numerical arithmetic** propagating unchecked from executor tools into downstream actions.
3. **Unguarded high-blast-radius side effects** (100% regional rollbacks, over-cap treasury wires, bypassed SBOM holds) with unstructured text logs that no SRE, CFO, or compliance auditor can cryptographically verify.

**VeriMesh** introduces **Cryptographically Attested Multi-Agent Execution**:

1. **5 Specialized Agents on an Asynchronous Topological DAG (`src/runtime/dagEngine.ts`, `src/runtime/agents.ts`):**
   - **PlannerAgent** — Validates DAG acyclicity via Kahn's topological sort (rejecting cycles and dangling edges), allocates per-node timeouts, retry ceilings, and USD budgets, and partitions independent tasks into parallel execution waves.
   - **ToolExecutorAgent** — Runs real deterministic computation tools (`analyzeCloudTelemetry`, `analyzeFinOpsLedger`, `auditSupplyChainSBOM`, `executeDryRunWebhook`) concurrently inside Wave 1 (`Promise.all`) over structured enterprise datasets.
   - **PolicyGovernorAgent** — Evaluates declarative guardrails (`budgetCapUsd`, `maxBlastRadiusPct`, PII contact redaction, prohibited SPDX licenses, CVSS thresholds, dual-approval escalation) *before* any side effect occurs.
   - **AdversarialVerifierAgent** — Independently recomputes mathematical conservation equations, SHA-256 lockfile comparisons, and source-ID provenance directly from raw datasets, quarantining injected hallucinations and corrupted outputs.
   - **SupervisorRecoveryAgent** — Autonomously resolves live runtime faults via exponential backoff + circuit-breaker fallback, tainted-output quarantine + isolated clean quorum re-execution, and policy scope-down / dual-approval gating before sealing a signed dry-run checkpoint.
2. **SHA-256 Hash-Chained Merkle Receipt Ledger (`src/runtime/receiptLedger.ts`):**
   - Built natively on standard Web Crypto (`globalThis.crypto.subtle.digest('SHA-256', ...)`) with recursive lexicographical canonical JSON (`canonicalStringify`) and an async promise-chained mutex queue so concurrent Wave 1/2 `Promise.all` agents serialize cleanly without hash-chain forks.
   - Every receipt seals `index`, `prevHash`, `payloadHash`, `receiptHash`, `policyVerdict`, and `verifierStatus` into a binary Merkle tree with per-leaf inclusion proofs (`generateMerkleProof` / `verifyMerkleProof`).
   - Clicking **"Tamper Step #2 (Test Verifier)"** mutates receipt #2 without re-signing so `verifyReceiptChain()` pinpoints the exact altered index and SHA-256 digest divergence in real time.
3. **Deterministic Time-Travel Snapshot Replay:**
   - Immutable `TimelineSnapshot` checkpoints capture every DAG wave transition, edge status, receipt count, and Merkle root progression, enabling full rewind/step/play scrubbing across the execution timeline.
4. **Zero-Key Deterministic Engine + Optional In-Memory BYOK LLM Adapter (`src/runtime/llmAdapter.ts`):**
   - Optional BYOK drawer supports **OpenAI**, **Anthropic**, and **Google Gemini** REST APIs strictly in React component RAM (never persisted to `localStorage`, cookies, or servers) with strict JSON schema validation and automatic deterministic fallback.

---

## System Architecture

```mermaid
flowchart LR
    subgraph CP["Control Plane & Chaos Harness"]
        U["Operator / Judge UI<br/>(3 Enterprise Scenarios)"]
        C["Chaos Fault Injection<br/>(Timeout/429 · Corruption · Policy Breach)"]
        B["Optional BYOK LLM Adapter<br/>(RAM-Only OpenAI / Anthropic / Gemini<br/>+ Zero-Key Deterministic Fallback)"]
    end

    subgraph DAG["5-Agent Asynchronous Topological DAG (Kahn Sort + Promise.all Waves)"]
        P["Wave 0: PlannerAgent<br/>(Acyclicity · Budgets · Wave Partition)"]
        E1["Wave 1A: ToolExecutorAgent<br/>(Deterministic Domain Engine<br/>+ Circuit Breaker / Backoff)"]
        E2["Wave 1B: ToolExecutorAgent<br/>(Action Envelope & Contact Prep)"]
        G["Wave 2A: PolicyGovernorAgent<br/>(Budget/Blast Caps · PII Redaction)"]
        V["Wave 2B: AdversarialVerifierAgent<br/>(Zero-Trust Invariant & Provenance Audit)"]
        S["Wave 3: SupervisorRecoveryAgent<br/>(Quarantine · Quorum Re-Exec · Scope-Down)"]
    end

    subgraph AUDIT["Cryptographic Audit & Deterministic Replay"]
        L["SHA-256 Merkle Receipt Ledger<br/>(Canonical JSON · Async Mutex · prevHash Chain<br/>· Binary Merkle Inclusion Proofs)"]
        T["Time-Travel Snapshot Replay<br/>(Immutable Wave Checkpoints & Scrubber)"]
        X["Live Tamper Verifier &<br/>Signed JSON Audit Export"]
    end

    U --> P
    B -. "Optional Mission Brief" .-> P
    C -. "Inject Faults" .-> E1
    C -. "Inject Policy Breach" .-> E2
    P --> E1
    P --> E2
    E1 --> G
    E2 --> G
    E1 --> V
    G --> S
    V --> S

    P -. "Receipt #0" .-> L
    E1 -. "Receipt #1/#2" .-> L
    E2 -. "Receipt #1/#2" .-> L
    G -. "Policy Verdict" .-> L
    V -. "Invariant Proof" .-> L
    S -. "Final Attestation" .-> L

    DAG -. "Immutable Wave Snapshots" .-> T
    L --> X
    T --> U
    X --> U
```

---

## Included Enterprise Workflows

| Workflow | Real Structured Computation & Dataset | Enforced Mathematical Invariants & Policy Guardrails |
| --- | --- | --- |
| **1. Cloud Incident Triage & Safe Rollback** | 4-region `checkout-api` telemetry (`INC-2026-1221-884`), p99 latency & 5xx error z-score correlation against deployment history | Traffic conservation (`sum === 100%`), commit SHA provenance (`9f4e2a8c1d7b`), canary blast-radius `<= 35%`, operator email PII redaction |
| **2. FinOps Invoice & Treasury Reconciliation** | Q4 8-invoice batch (`$148,920`), duplicate billing (`INV-9044-DUP`), FX slippage (`$1,080`), unauthorized vendor (`Apex Shadow Consulting`) | Double-entry conservation (`totalInvoiced === settled + pending + disputed`), `$37,750` disputed held / `$21,400` released under `$25,000` policy cap, contact PII masking |
| **3. Release Gate & Supply-Chain SBOM Compliance** | 8-package release manifest (`verimesh-core@2.4.0`), SHA-256 lockfile audit, SPDX license scan, CVSS/EPSS scoring | 100% package coverage, lockfile tamper detection (`byte-frame-parser`), `AGPL-3.0` block, mandatory release hold on `CVSS >= 7.0` |

---

## Quickstart & Full Verification Commands

Requires **Node.js 20+** (native Web Crypto API `crypto.subtle`).

```bash
# 1. Clean install from lockfile
npm ci

# 2. Strict TypeScript type-check (strict + noUncheckedIndexedAccess)
npm run typecheck

# 3. Run full 12-test Vitest unit & end-to-end verification suite
npx vitest run

# 4. Build production bundle (./dist)
npm run build

# 5. Launch local dev server or preview production build
npm run dev
# or:
npm run preview -- --host 127.0.0.1 --port 4173
```

### Automated Visual E2E QA & Narrated Demo Reproduction

```bash
# Serve built bundle on http://127.0.0.1:4173/ and run 6-check Playwright visual QA
npm run preview -- --host 127.0.0.1 --port 4173 &
PREVIEW_PID=$!
python3 qa/e2e_visual_qa.py
kill $PREVIEW_PID

# Re-generate synchronized 1440x900 24fps H.264 + AAC narrated walkthrough video
python3 qa/capture_demo_video.py
```

### Live Judge 30-Second Interactive Walkthrough

1. Open the app — **Cloud Incident RCA** auto-executes and seals 6 SHA-256 receipts (`CHAIN VERIFIED · 6/6`).
2. Click **"Inject All 3 & Run"** in the left Adversarial Fault Injection panel to simultaneously fire a Wave 1 connector timeout/429, a hallucinated output, and a 100% rollback policy breach — watch `AdversarialVerifierAgent` quarantine the tainted payload, `PolicyGovernorAgent` block the unsafe rollback, and `SupervisorRecoveryAgent` recover `3/3` faults autonomously.
3. Click **"Tamper Step #2 (Test Verifier)"** in the right Receipts rail to observe live SHA-256 digest mismatch diagnosis, then click **"Restore Attested Chain"**.
4. Switch to **FinOps Reconciliation** and **Release Gate & SBOM**, scrub the **Time-Travel Replay** slider across execution waves, inspect **Zero-Key Mode** (BYOK RAM-only drawer), and click **"Export JSON"** to download the full attested audit bundle.

---

## Deployment (GitHub Pages & Vercel)

### GitHub Pages (Automated CI/CD)
`.github/workflows/deploy-pages.yml` automatically runs `npm ci`, `npm run typecheck && npm test && npm run build`, and deploys `./dist` to GitHub Pages on every push to `main` or `master` (or manual `workflow_dispatch`). `vite.config.ts` sets `base: './'` so relative asset paths work seamlessly on any GitHub Pages subpath.

### 1-Click Vercel Deployment
`vercel.json` is preconfigured with `npm run typecheck && npm run build`, SPA rewrites, and strict security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`):

```bash
npx vercel --prod
```

---

## Project Structure

```text
verimesh-ai/
├── .github/workflows/
│   └── deploy-pages.yml         # Automated CI verification + GitHub Pages deployment
├── docs/
│   ├── verimesh_demo.mp4        # Synchronized 1440x900 24fps H.264 + AAC narrated walkthrough
│   └── screenshots/             # Verified 1440x900 & 1280x800 visual QA captures
├── qa/
│   ├── e2e_visual_qa.py         # Playwright E2E, visual QA & responsive layout verifier
│   └── capture_demo_video.py    # Neural TTS + Playwright + FFmpeg HD narrated video generator
├── src/
│   ├── main.tsx
│   ├── App.tsx                  # Mission-control shell, replay state & tamper simulator
│   ├── styles/instrument.css    # Dark telemetry instrument styling
│   ├── runtime/
│   │   ├── types.ts             # Strict domain, receipt, Merkle & snapshot types
│   │   ├── receiptLedger.ts     # Web Crypto SHA-256 chain + Merkle proofs + verifier
│   │   ├── scenarios.ts         # 3 structured enterprise workflows & datasets
│   │   ├── tools.ts             # Deterministic domain engines, policy & invariant math
│   │   ├── agents.ts            # 5 specialized agents (Planner, Executor, Policy, Verifier, Supervisor)
│   │   ├── dagEngine.ts         # Kahn DAG validator, parallel waves, circuit breaker & snapshots
│   │   └── llmAdapter.ts        # Optional RAM-only BYOK OpenAI/Anthropic/Gemini adapter
│   └── components/
│       ├── DagCanvas.tsx        # Interactive SVG multi-agent DAG + Time-Travel Replay scrubber
│       ├── FaultConsole.tsx     # Adversarial Fault Injection + telemetry KPIs + policy envelope
│       ├── ReceiptInspector.tsx # Hash-chained receipts, Merkle proofs, Node Audit & Dataset views
│       └── ByokDrawer.tsx       # Memory-only optional BYOK LLM configuration drawer
├── tests/
│   └── verimesh.test.ts         # 12-test Vitest cryptographic, DAG, domain & chaos recovery suite
├── DEVPOST_SUBMISSION.md        # Complete Zyrelyx rubric-mapped Devpost submission packet
├── LICENSE                      # MIT License
├── package.json
├── tsconfig.json
├── vercel.json
└── vite.config.ts
```

---

## License

Released under the [MIT License](./LICENSE).
