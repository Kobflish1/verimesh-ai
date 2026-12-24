import { describe, expect, it } from 'vitest';
import {
  executeVeriMeshWorkflow,
  validateAndPartitionDAG,
} from '../src/runtime/dagEngine';
import { enrichPlanWithOptionalLLM } from '../src/runtime/llmAdapter';
import {
  canonicalStringify,
  computeMerkleRoot,
  generateMerkleProof,
  ReceiptLedger,
  sha256Hex,
  simulateReceiptTamper,
  verifyMerkleProof,
  verifyReceiptChain,
} from '../src/runtime/receiptLedger';
import { getScenario } from '../src/runtime/scenarios';
import {
  analyzeCloudTelemetry,
  analyzeFinOpsLedger,
  auditSupplyChainSBOM,
  evaluatePolicyGuardrails,
  verifyDomainInvariants,
} from '../src/runtime/tools';
import type { DAGEdgeSpec, DAGNodeSpec } from '../src/runtime/types';

describe('VeriMesh Cryptographic Receipt Ledger & Merkle Proofs', () => {
  it('produces deterministic canonical JSON digests independent of key insertion order', async () => {
    const a = { z: 1, a: { c: 3, b: 2 }, arr: [{ y: 9, x: 8 }] };
    const b = { arr: [{ x: 8, y: 9 }], a: { b: 2, c: 3 }, z: 1 };
    expect(canonicalStringify(a)).toBe(canonicalStringify(b));
    expect(await sha256Hex(canonicalStringify(a))).toBe(
      await sha256Hex(canonicalStringify(b)),
    );
  });

  it('appends SHA-256 hash-chained receipts, verifies chain integrity, and proves Merkle inclusion', async () => {
    const ledger = new ReceiptLedger('run-crypto-test');
    await ledger.append({
      stepId: 's0',
      nodeId: 'planner-dag',
      agentRole: 'planner',
      actionType: 'PLAN',
      payload: { waveCount: 4 },
      policyVerdict: 'N/A',
      verifierStatus: 'N/A',
      latencyMs: 12,
      costUsd: 0.0004,
      timestampMs: 1700000000000,
    });
    await ledger.append({
      stepId: 's1',
      nodeId: 'exec-primary',
      agentRole: 'executor',
      actionType: 'COMPUTE',
      payload: { totalInvoicedUsd: 148920 },
      policyVerdict: 'N/A',
      verifierStatus: 'PENDING',
      latencyMs: 22,
      costUsd: 0.0016,
      timestampMs: 1700000000025,
    });
    await ledger.append({
      stepId: 's2',
      nodeId: 'supervisor-recovery',
      agentRole: 'supervisor',
      actionType: 'ATTEST',
      payload: { ok: true },
      policyVerdict: 'ALLOW',
      verifierStatus: 'VERIFIED',
      latencyMs: 10,
      costUsd: 0.0012,
      timestampMs: 1700000000050,
    });

    const receipts = ledger.getReceipts();
    expect(receipts).toHaveLength(3);
    expect(receipts[1]?.prevHash).toBe(receipts[0]?.receiptHash);
    expect(receipts[2]?.prevHash).toBe(receipts[1]?.receiptHash);

    const root = await ledger.getMerkleRoot();
    expect(root).toMatch(/^[a-f0-9]{64}$/);
    expect(root).toBe(await computeMerkleRoot(receipts.map((r) => r.receiptHash)));

    const report = await verifyReceiptChain(receipts, root);
    expect(report.valid).toBe(true);
    expect(report.checkedCount).toBe(3);
    expect(report.merkleRootMatches).toBe(true);

    // Verify Merkle inclusion proofs for every leaf
    const hashes = receipts.map((r) => r.receiptHash);
    for (let i = 0; i < hashes.length; i += 1) {
      const proof = await generateMerkleProof(hashes, i);
      expect(proof).not.toBeNull();
      expect(await verifyMerkleProof(proof!)).toBe(true);
    }
  });

  it('catches payload tampering at the exact corrupted receipt index', async () => {
    const ledger = new ReceiptLedger('run-tamper-test');
    for (let i = 0; i < 4; i += 1) {
      await ledger.append({
        stepId: `s-${i}`,
        nodeId: `node-${i}`,
        agentRole: 'executor',
        actionType: 'STEP',
        payload: { seq: i, amount: 1000 * (i + 1) },
        policyVerdict: 'ALLOW',
        verifierStatus: 'VERIFIED',
        latencyMs: 10,
        costUsd: 0.001,
      });
    }
    const clean = ledger.getReceipts();
    const attestedRoot = await ledger.getMerkleRoot();
    const tampered = simulateReceiptTamper(clean, 2);

    const report = await verifyReceiptChain(tampered, attestedRoot);
    expect(report.valid).toBe(false);
    expect(report.failureIndex).toBe(2);
    expect(report.failureField).toBe('payloadHash');
  });

  it('serializes concurrent Promise.all ledger appends without hash-chain forks', async () => {
    const ledger = new ReceiptLedger('run-concurrency-test');
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        ledger.append({
          stepId: `parallel-${i}`,
          nodeId: `worker-${i}`,
          agentRole: 'executor',
          actionType: 'PARALLEL_STEP',
          payload: { worker: i, value: i * 17 },
          policyVerdict: 'ALLOW',
          verifierStatus: 'VERIFIED',
          latencyMs: 5 + i,
          costUsd: 0.0005,
        }),
      ),
    );
    expect(results).toHaveLength(8);
    expect(results.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const report = await ledger.verify();
    expect(report.valid).toBe(true);
    expect(report.checkedCount).toBe(8);
  });
});

describe('Topological DAG Scheduler & Cycle Protection', () => {
  it('partitions acyclic DAGs into parallel waves and rejects cycles', () => {
    const nodes: DAGNodeSpec[] = [
      {
        id: 'A',
        label: 'A',
        role: 'planner',
        toolName: 't',
        wave: 0,
        lane: 0,
        dependsOn: [],
        timeoutMs: 1000,
        maxRetries: 1,
        budgetCeilingUsd: 0.01,
        description: '',
      },
      {
        id: 'B',
        label: 'B',
        role: 'executor',
        toolName: 't',
        wave: 1,
        lane: 0,
        dependsOn: ['A'],
        timeoutMs: 1000,
        maxRetries: 1,
        budgetCeilingUsd: 0.01,
        description: '',
      },
      {
        id: 'C',
        label: 'C',
        role: 'executor',
        toolName: 't',
        wave: 1,
        lane: 1,
        dependsOn: ['A'],
        timeoutMs: 1000,
        maxRetries: 1,
        budgetCeilingUsd: 0.01,
        description: '',
      },
      {
        id: 'D',
        label: 'D',
        role: 'supervisor',
        toolName: 't',
        wave: 2,
        lane: 0,
        dependsOn: ['B', 'C'],
        timeoutMs: 1000,
        maxRetries: 1,
        budgetCeilingUsd: 0.01,
        description: '',
      },
    ];
    const edges: DAGEdgeSpec[] = [
      { id: 'e1', from: 'A', to: 'B', channel: 'c' },
      { id: 'e2', from: 'A', to: 'C', channel: 'c' },
      { id: 'e3', from: 'B', to: 'D', channel: 'c' },
      { id: 'e4', from: 'C', to: 'D', channel: 'c' },
    ];

    const waves = validateAndPartitionDAG(nodes, edges);
    expect(waves.map((w) => w.map((n) => n.id))).toEqual([['A'], ['B', 'C'], ['D']]);

    // Introducing a cycle D -> A must throw deterministically
    expect(() =>
      validateAndPartitionDAG(nodes, [
        ...edges,
        { id: 'e-cycle', from: 'D', to: 'A', channel: 'cycle' },
      ]),
    ).toThrow(/Cycle detected/i);
  });
});

describe('Deterministic Enterprise Computation Tools, Policy & Invariant Checks', () => {
  it('computes exact Cloud Incident RCA metrics and traffic conservation', () => {
    const sc = getScenario('cloud-incident');
    const analysis = analyzeCloudTelemetry(sc);
    expect(analysis.totalTrafficSharePct).toBe(100);
    expect(analysis.impactedTrafficSharePct).toBe(70);
    expect(analysis.anomalousRegions).toHaveLength(2);
    expect(analysis.suspectedDeployId).toBe('deploy-2026.12.21-r482');
    expect(analysis.suspectedCommitSha).toBe('9f4e2a8c1d7b');

    const verdict = verifyDomainInvariants(
      'cloud-incident',
      sc,
      analysis as unknown as Record<string, unknown>,
    );
    expect(verdict.status).toBe('VERIFIED');
    expect(verdict.failedCount).toBe(0);
  });

  it('computes exact FinOps double-entry conservation, duplicates, FX slippage & unauthorized vendor', () => {
    const sc = getScenario('finops-reconciliation');
    const analysis = analyzeFinOpsLedger(sc);
    expect(analysis.totalInvoicedUsd).toBe(
      analysis.settledUsd + analysis.pendingUsd + analysis.disputedUsd,
    );
    expect(analysis.totalInvoicedUsd).toBe(148920);
    expect(analysis.duplicateInvoiceIds).toEqual(['INV-9044-DUP']);
    expect(analysis.unauthorizedVendorInvoices).toHaveLength(1);
    expect(analysis.unauthorizedVendorInvoices[0]?.vendor).toBe('Apex Shadow Consulting');
    expect(analysis.fxSlippageUsd).toBe(1080);

    // Corrupted output should be immediately caught by AdversarialVerifier
    const corrupted = {
      ...analysis,
      disputedUsd: 0,
      duplicateInvoiceIds: ['INV-FAKE-9999'],
    };
    const verdict = verifyDomainInvariants('finops-reconciliation', sc, corrupted);
    expect(verdict.status).toBe('FAILED');
    expect(verdict.failedCount).toBeGreaterThanOrEqual(2);
  });

  it('detects SBOM lockfile tampering, AGPL-3.0 prohibited license & critical CVEs', () => {
    const sc = getScenario('release-compliance');
    const audit = auditSupplyChainSBOM(sc);
    expect(audit.totalPackages).toBe(8);
    expect(audit.checksumMismatches).toHaveLength(1);
    expect(audit.checksumMismatches[0]?.name).toBe('byte-frame-parser');
    expect(audit.prohibitedLicenseFindings).toHaveLength(1);
    expect(audit.prohibitedLicenseFindings[0]?.license).toBe('AGPL-3.0');
    expect(audit.criticalVulnerabilities).toHaveLength(2);
    expect(audit.releaseGateDecision).toBe('BLOCK');
  });

  it('enforces PolicyGovernor PII redaction, budget ceiling & blast-radius caps', () => {
    const sc = getScenario('finops-reconciliation');
    const safeCheck = evaluatePolicyGuardrails(
      {
        proposedSpendUsd: 21400,
        proposedBlastRadiusPct: 10,
        contact: 'finance.lead@demo-vendor.invalid',
      },
      sc.policyRules,
    );
    expect(safeCheck.decision).toBe('REDACT_AND_ALLOW');
    expect(safeCheck.redactionsApplied).toBe(1);
    expect(safeCheck.sanitizedPayload['contact']).toBe('[REDACTED_CONTACT]');

    const overCapCheck = evaluatePolicyGuardrails(
      {
        proposedSpendUsd: 64500,
        proposedBlastRadiusPct: 0,
        contact: 'finance.lead@demo-vendor.invalid',
      },
      sc.policyRules,
    );
    expect(overCapCheck.decision).toBe('ESCALATE_APPROVAL');
    expect(overCapCheck.violations).toHaveLength(1);
  });
});

describe('End-to-End Multi-Agent Workflows + Autonomous Fault Recovery', () => {
  it('runs all 3 enterprise scenarios end-to-end in Zero-Key mode with verified SHA-256 chains', async () => {
    const ids = [
      'cloud-incident',
      'finops-reconciliation',
      'release-compliance',
    ] as const;

    for (const scenarioId of ids) {
      const res = await executeVeriMeshWorkflow({
        scenarioId,
        faults: {
          toolTimeout: false,
          corruptedOutput: false,
          policyBudgetBreach: false,
        },
        stepDelayMs: 0,
      });

      expect(res.status).toBe('completed');
      expect(res.metrics.parallelWaves).toBe(4);
      expect(res.metrics.completedNodes).toBe(6);
      expect(res.receipts).toHaveLength(6);
      expect(res.verification.valid).toBe(true);
      expect(res.snapshots.length).toBeGreaterThanOrEqual(8);
      expect(res.metrics.piiRedactions).toBeGreaterThan(0);
    }
  });

  it('autonomously recovers from ALL 3 simultaneous faults (Timeout + Hallucination + Policy Breach)', async () => {
    const res = await executeVeriMeshWorkflow({
      scenarioId: 'finops-reconciliation',
      faults: {
        toolTimeout: true,
        corruptedOutput: true,
        policyBudgetBreach: true,
      },
      stepDelayMs: 0,
    });

    expect(res.status).toBe('completed');
    expect(res.verification.valid).toBe(true);
    expect(res.metrics.faultsInjected).toBe(3);
    expect(res.metrics.faultsRecovered).toBe(3);
    expect(res.metrics.policyBlocks).toBe(1);

    // Primary executor ran retry fallback AND had its tainted payload quarantined
    const primaryNode = res.nodes['exec-primary'];
    expect(primaryNode?.attempts).toBe(2);
    expect(primaryNode?.quarantinedOutput).toBeDefined();
    expect(primaryNode?.status).toBe('recovered');

    // Supervisor produced clean verified final state after quarantine + policy scope-down
    const supNode = res.nodes['supervisor-recovery'];
    expect(supNode?.recoveryEvents).toHaveLength(2);
    expect(supNode?.verificationResult?.status).toBe('RECOVERED_VERIFIED');
    expect(supNode?.policyResult?.decision).toMatch(/ALLOW|REDACT_AND_ALLOW/);

    // Final verified output restores true disputed exposure ($37,750) instead of corrupted $0
    const finalOut = supNode?.outputSnapshot?.['verifiedOutcome'] as Record<string, unknown>;
    expect(finalOut['disputedUsd']).toBe(37750);
  });

  it('gracefully falls back to deterministic local engine when BYOK key is omitted or invalid', async () => {
    const sc = getScenario('cloud-incident');
    const zeroKey = await enrichPlanWithOptionalLLM(sc);
    expect(zeroKey.telemetry.usedLiveApi).toBe(false);
    expect(zeroKey.rationale.length).toBeGreaterThan(20);

    const invalidEndpoint = await enrichPlanWithOptionalLLM(sc, {
      provider: 'openai',
      apiKey: 'demo-invalid-key',
      model: 'gpt-4o-mini',
      endpointOverride: 'http://127.0.0.1:1/unreachable',
    });
    expect(invalidEndpoint.telemetry.usedLiveApi).toBe(false);
    expect(invalidEndpoint.telemetry.fallbackReason).toMatch(/auto-fallback/i);
  });
});
