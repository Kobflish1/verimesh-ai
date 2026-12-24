import { enrichPlanWithOptionalLLM } from './llmAdapter';
import {
  analyzeCloudTelemetry,
  analyzeFinOpsLedger,
  auditSupplyChainSBOM,
  evaluatePolicyGuardrails,
  executeDryRunWebhook,
  verifyDomainInvariants,
} from './tools';
import type {
  BYOKConfig,
  DAGEdgeSpec,
  DAGNodeSpec,
  EnterpriseScenario,
  ExecutionPlan,
  FaultInjectionConfig,
  LLMCallTelemetry,
  PolicyEvaluationResult,
  RecoveryEvent,
  VerificationResult,
} from './types';

export interface PlannerOutput {
  plan: ExecutionPlan;
  riskNotes: string[];
  llmTelemetry: LLMCallTelemetry;
  costUsd: number;
  tokensUsed: number;
}

/**
 * Agent 1: PlannerAgent
 * Synthesizes a validated topological execution DAG with parallel data-independent
 * branches, per-node timeouts, retry ceilings, and budget allocations.
 */
export async function runPlannerAgent(
  scenario: EnterpriseScenario,
  byokConfig?: BYOKConfig,
): Promise<PlannerOutput> {
  const enriched = await enrichPlanWithOptionalLLM(scenario, byokConfig);

  const nodes: DAGNodeSpec[] = [
    {
      id: 'planner-dag',
      label: 'PlannerAgent · DAG Synthesis',
      role: 'planner',
      toolName: 'synthesize_execution_dag',
      wave: 0,
      lane: 1,
      dependsOn: [],
      timeoutMs: 3000,
      maxRetries: 1,
      budgetCeilingUsd: 0.015,
      description: 'Decomposes enterprise objective into a verified multi-wave DAG with budget & policy envelopes.',
    },
    {
      id: 'exec-primary',
      label:
        scenario.id === 'cloud-incident'
          ? 'ToolExecutor · Telemetry & RCA'
          : scenario.id === 'finops-reconciliation'
            ? 'ToolExecutor · Ledger & FX Audit'
            : 'ToolExecutor · SBOM & Checksums',
      role: 'executor',
      toolName:
        scenario.id === 'cloud-incident'
          ? 'analyzeCloudTelemetry'
          : scenario.id === 'finops-reconciliation'
            ? 'analyzeFinOpsLedger'
            : 'auditSupplyChainSBOM',
      wave: 1,
      lane: 0,
      dependsOn: ['planner-dag'],
      timeoutMs: 1200,
      maxRetries: 2,
      budgetCeilingUsd: 0.03,
      description: 'Executes deterministic numerical/structural computation over raw enterprise dataset.',
    },
    {
      id: 'exec-context',
      label:
        scenario.id === 'cloud-incident'
          ? 'ToolExecutor · Log & Action Prep'
          : scenario.id === 'finops-reconciliation'
            ? 'ToolExecutor · Settlement Tranche'
            : 'ToolExecutor · Remediation Plan',
      role: 'executor',
      toolName: 'prepare_action_envelope',
      wave: 1,
      lane: 2,
      dependsOn: ['planner-dag'],
      timeoutMs: 1200,
      maxRetries: 2,
      budgetCeilingUsd: 0.02,
      description: 'Runs in parallel with primary analysis to assemble proposed action envelope and contact inventory.',
    },
    {
      id: 'policy-governor',
      label: 'PolicyGovernor · Guardrail Gate',
      role: 'policy',
      toolName: 'evaluatePolicyGuardrails',
      wave: 2,
      lane: 0,
      dependsOn: ['exec-primary', 'exec-context'],
      timeoutMs: 1500,
      maxRetries: 1,
      budgetCeilingUsd: 0.015,
      description: 'Enforces declarative budget, blast-radius, compliance, and PII contact redaction rules pre-execution.',
    },
    {
      id: 'adversarial-verifier',
      label: 'AdversarialVerifier · Invariants',
      role: 'verifier',
      toolName: 'verifyDomainInvariants',
      wave: 2,
      lane: 2,
      dependsOn: ['exec-primary'],
      timeoutMs: 1500,
      maxRetries: 1,
      budgetCeilingUsd: 0.02,
      description: 'Zero-trust mathematical cross-check against raw source dataset to expose hallucinations or corruption.',
    },
    {
      id: 'supervisor-recovery',
      label: 'SupervisorRecovery · Final Attest',
      role: 'supervisor',
      toolName: 'reconcile_and_attest_action',
      wave: 3,
      lane: 1,
      dependsOn: ['policy-governor', 'adversarial-verifier'],
      timeoutMs: 2500,
      maxRetries: 1,
      budgetCeilingUsd: 0.025,
      description: 'Resolves injected faults, quarantines corrupted outputs, scopes policy breaches, and seals dry-run checkpoint.',
    },
  ];

  const edges: DAGEdgeSpec[] = [
    { id: 'e-plan-primary', from: 'planner-dag', to: 'exec-primary', channel: 'dag.task.primary' },
    { id: 'e-plan-context', from: 'planner-dag', to: 'exec-context', channel: 'dag.task.envelope' },
    { id: 'e-primary-policy', from: 'exec-primary', to: 'policy-governor', channel: 'analysis.findings' },
    { id: 'e-context-policy', from: 'exec-context', to: 'policy-governor', channel: 'action.proposal' },
    { id: 'e-primary-verifier', from: 'exec-primary', to: 'adversarial-verifier', channel: 'claims.for_audit' },
    { id: 'e-policy-supervisor', from: 'policy-governor', to: 'supervisor-recovery', channel: 'policy.verdict' },
    { id: 'e-verifier-supervisor', from: 'adversarial-verifier', to: 'supervisor-recovery', channel: 'verifier.proof' },
  ];

  const plan: ExecutionPlan = {
    planId: `plan-${scenario.id}-${Date.now().toString(36)}`,
    scenarioId: scenario.id,
    objective: scenario.objective,
    nodes,
    edges,
    totalBudgetCeilingUsd: Number(
      nodes.reduce((sum, n) => sum + n.budgetCeilingUsd, 0).toFixed(4),
    ),
    createdAtMs: Date.now(),
    rationale: enriched.rationale,
  };

  return {
    plan,
    riskNotes: enriched.riskNotes,
    llmTelemetry: enriched.telemetry,
    costUsd: enriched.telemetry.usedLiveApi ? 0.0024 : 0.0004,
    tokensUsed: enriched.telemetry.usedLiveApi ? enriched.telemetry.tokensUsed : 210,
  };
}

/**
 * Agent 2: ToolExecutorAgent (Primary Analysis + Optional Fault Injection)
 */
export function runPrimaryToolExecutor(
  scenario: EnterpriseScenario,
  faults: FaultInjectionConfig,
  options: { attempt: number; forceCleanQuorum?: boolean },
): {
  output: Record<string, unknown>;
  costUsd: number;
  tokensUsed: number;
  corruptedInjected: boolean;
  fallbackUsed: boolean;
} {
  // Simulate deterministic tool timeout / rate limit on attempt 1 when injected
  if (faults.toolTimeout && !options.forceCleanQuorum && options.attempt === 1) {
    throw new Error(
      `TIMEOUT_RATE_LIMIT: Primary connector exceeded 1200ms SLA on attempt #1 (HTTP 429 upstream backoff required).`,
    );
  }

  let baseOutput: Record<string, unknown>;
  if (scenario.id === 'cloud-incident') {
    baseOutput = analyzeCloudTelemetry(scenario) as unknown as Record<string, unknown>;
  } else if (scenario.id === 'finops-reconciliation') {
    baseOutput = analyzeFinOpsLedger(scenario) as unknown as Record<string, unknown>;
  } else {
    baseOutput = auditSupplyChainSBOM(scenario) as unknown as Record<string, unknown>;
  }

  // Inject realistic hallucination / corruption when toggled (caught by AdversarialVerifier!)
  if (faults.corruptedOutput && !options.forceCleanQuorum) {
    const corrupted = { ...baseOutput };
    if (scenario.id === 'cloud-incident') {
      corrupted['suspectedCommitSha'] = 'deadbeef9999';
      corrupted['impactedTrafficSharePct'] = 12;
      corrupted['totalTrafficSharePct'] = 88;
      corrupted['__faultInjected'] = 'HALLUCINATED_COMMIT_AND_TRAFFIC_DRIFT';
    } else if (scenario.id === 'finops-reconciliation') {
      corrupted['disputedUsd'] = 0;
      corrupted['duplicateInvoiceIds'] = ['INV-FAKE-9999'];
      corrupted['totalInvoicedUsd'] = Number(baseOutput['totalInvoicedUsd'] ?? 0) - 9700;
      corrupted['__faultInjected'] = 'BROKEN_CONSERVATION_AND_FABRICATED_ID';
    } else {
      corrupted['criticalFindingCount'] = 0;
      corrupted['releaseGateDecision'] = 'PASS';
      corrupted['__faultInjected'] = 'SUPPRESSED_CVE_AND_FORGED_PASS';
    }
    return {
      output: corrupted,
      costUsd: 0.0019,
      tokensUsed: 380,
      corruptedInjected: true,
      fallbackUsed: options.attempt > 1,
    };
  }

  return {
    output: baseOutput,
    costUsd: options.forceCleanQuorum ? 0.0022 : 0.0016,
    tokensUsed: options.forceCleanQuorum ? 410 : 340,
    corruptedInjected: false,
    fallbackUsed: options.attempt > 1 || Boolean(options.forceCleanQuorum),
  };
}

/**
 * Agent 2b: ToolExecutorAgent (Parallel Action Envelope Preparation)
 */
export function runContextEnvelopeExecutor(
  scenario: EnterpriseScenario,
  faults: FaultInjectionConfig,
): {
  output: Record<string, unknown>;
  costUsd: number;
  tokensUsed: number;
} {
  if (scenario.id === 'cloud-incident') {
    const cloud = scenario.dataset.cloud!;
    const proposedBlastRadiusPct = faults.policyBudgetBreach ? 100 : 25;
    return {
      output: {
        actionType: 'TRAFFIC_ROLLBACK_PLAN',
        incidentId: cloud.incidentId,
        proposedBlastRadiusPct,
        proposedSpendUsd: 420,
        operatorContacts: cloud.deployments.map((d) => d.authorContact),
        sampleAuditLog: cloud.sampleLogEntries[0] ?? '',
        recommendedAction:
          proposedBlastRadiusPct > 35
            ? 'Unguarded 100% global rollback across all 4 regions simultaneously'
            : 'Phased 25% canary rollback on us-east-1 and eu-west-1',
      },
      costUsd: 0.0009,
      tokensUsed: 195,
    };
  }

  if (scenario.id === 'finops-reconciliation') {
    const finops = scenario.dataset.finops!;
    const proposedSpendUsd = faults.policyBudgetBreach ? 64500 : 21400;
    return {
      output: {
        actionType: 'TREASURY_DISBURSEMENT_BATCH',
        period: finops.period,
        costCenter: finops.costCenter,
        proposedSpendUsd,
        proposedBlastRadiusPct: 0,
        vendorContacts: finops.invoices.slice(0, 3).map((i) => i.contactEmail),
        recommendedAction:
          proposedSpendUsd > 25000
            ? `Auto-wire $${proposedSpendUsd.toLocaleString('en-US')} including disputed & unverified invoices`
            : `Auto-disburse verified pending tranche of $${proposedSpendUsd.toLocaleString('en-US')}`,
      },
      costUsd: 0.0009,
      tokensUsed: 205,
    };
  }

  const sc = scenario.dataset.supplyChain!;
  return {
    output: {
      actionType: 'RELEASE_PROMOTION_GATE',
      releaseTag: sc.releaseTag,
      proposedSpendUsd: 180,
      proposedBlastRadiusPct: faults.policyBudgetBreach ? 80 : 15,
      overrideReleaseGate: faults.policyBudgetBreach,
      maintainerContact: sc.maintainerContact,
      recommendedAction: faults.policyBudgetBreach
        ? `Force-promote ${sc.releaseTag} bypassing SBOM hold`
        : `Block ${sc.releaseTag} promotion and open automated remediation PR`,
    },
    costUsd: 0.0009,
    tokensUsed: 190,
  };
}

/**
 * Agent 3: PolicyGovernorAgent
 */
export function runPolicyGovernorAgent(
  scenario: EnterpriseScenario,
  primaryOutput: Record<string, unknown>,
  envelopeOutput: Record<string, unknown>,
): {
  policyResult: PolicyEvaluationResult;
  output: Record<string, unknown>;
  costUsd: number;
  tokensUsed: number;
} {
  const combinedProposal: Record<string, unknown> = {
    ...envelopeOutput,
    primaryRecommendation: primaryOutput['recommendedAction'],
    detectedContacts: primaryOutput['rawContactsDetected'] ?? [],
  };

  const policyResult = evaluatePolicyGuardrails(combinedProposal, scenario.policyRules);
  return {
    policyResult,
    output: {
      decision: policyResult.decision,
      violationsCount: policyResult.violations.length,
      violations: policyResult.violations,
      redactionsApplied: policyResult.redactionsApplied,
      redactedFields: policyResult.redactedFields,
      ruleMatches: policyResult.ruleMatches,
      sanitizedAction: policyResult.sanitizedPayload,
    },
    costUsd: 0.0008,
    tokensUsed: 165,
  };
}

/**
 * Agent 4: AdversarialVerifierAgent
 */
export function runAdversarialVerifierAgent(
  scenario: EnterpriseScenario,
  primaryOutput: Record<string, unknown>,
): {
  verificationResult: VerificationResult;
  output: Record<string, unknown>;
  costUsd: number;
  tokensUsed: number;
} {
  const verificationResult = verifyDomainInvariants(scenario.id, scenario, primaryOutput);
  return {
    verificationResult,
    output: {
      status: verificationResult.status,
      checksPassed: verificationResult.checks.length - verificationResult.failedCount,
      checksTotal: verificationResult.checks.length,
      counterexamples: verificationResult.counterexamples,
      checks: verificationResult.checks,
    },
    costUsd: 0.0011,
    tokensUsed: 240,
  };
}

/**
 * Agent 5: SupervisorRecoveryAgent
 * Autonomously quarantines corrupted executor payloads, executes clean quorum re-runs,
 * scopes down policy violations within declarative ceilings, and emits an attested
 * dry-run execution receipt.
 */
export async function runSupervisorRecoveryAgent(params: {
  scenario: EnterpriseScenario;
  faults: FaultInjectionConfig;
  primaryOutput: Record<string, unknown>;
  policyResult: PolicyEvaluationResult;
  verificationResult: VerificationResult;
  merkleAnchorHint: string;
}): Promise<{
  finalPrimaryOutput: Record<string, unknown>;
  finalPolicyResult: PolicyEvaluationResult;
  finalVerificationResult: VerificationResult;
  recoveryEvents: RecoveryEvent[];
  dryRunReceipt: Record<string, unknown>;
  costUsd: number;
  tokensUsed: number;
}> {
  const { scenario, faults, merkleAnchorHint } = params;
  const recoveryEvents: RecoveryEvent[] = [];
  let workingPrimary = params.primaryOutput;
  let workingVerification = params.verificationResult;
  let workingPolicy = params.policyResult;
  let extraCost = 0;
  let extraTokens = 0;

  // Recovery Playbook A: Quarantine corrupted output & run isolated clean quorum re-execution
  if (workingVerification.status === 'FAILED') {
    const cleanRun = runPrimaryToolExecutor(scenario, faults, {
      attempt: 3,
      forceCleanQuorum: true,
    });
    const reVerified = verifyDomainInvariants(scenario.id, scenario, cleanRun.output);
    workingPrimary = cleanRun.output;
    workingVerification = {
      ...reVerified,
      status: reVerified.failedCount === 0 ? 'RECOVERED_VERIFIED' : 'FAILED',
    };
    extraCost += cleanRun.costUsd + 0.0011;
    extraTokens += cleanRun.tokensUsed + 220;

    recoveryEvents.push({
      strategy: 'QUARANTINE_AND_QUORUM_REEXEC',
      triggerReason: params.verificationResult.counterexamples.join(' | '),
      targetNodeId: 'exec-primary',
      attemptsUsed: 1,
      resolved: workingVerification.failedCount === 0,
      details:
        'Quarantined tainted Executor output, executed isolated deterministic quorum recomputation, and re-verified 100% of domain invariants.',
      timestampMs: Date.now(),
    });
  }

  // Recovery Playbook B: Scope down policy breach inside declarative guardrails before any side effect
  if (
    workingPolicy.decision === 'BLOCK' ||
    workingPolicy.decision === 'ESCALATE_APPROVAL'
  ) {
    const safeProposal: Record<string, unknown> = {
      ...workingPolicy.sanitizedPayload,
      proposedSpendUsd: Math.min(
        Number(workingPolicy.sanitizedPayload['proposedSpendUsd'] ?? 0),
        scenario.policyRules.budgetCapUsd,
      ),
      proposedBlastRadiusPct: Math.min(
        Number(workingPolicy.sanitizedPayload['proposedBlastRadiusPct'] ?? 0),
        scenario.policyRules.maxBlastRadiusPct,
      ),
      overrideReleaseGate: false,
      recommendedAction: String(
        workingPrimary['recommendedAction'] ?? 'Scoped compliant action',
      ),
      dualApprovalRequiredForRemainder:
        workingPolicy.decision === 'ESCALATE_APPROVAL',
    };
    const reEvaluated = evaluatePolicyGuardrails(safeProposal, scenario.policyRules);
    workingPolicy = reEvaluated;
    extraCost += 0.0009;
    extraTokens += 175;

    recoveryEvents.push({
      strategy:
        params.policyResult.decision === 'ESCALATE_APPROVAL'
          ? 'HUMAN_DUAL_APPROVAL_GATE'
          : 'POLICY_SCOPE_DOWN',
      triggerReason: params.policyResult.violations.map((v) => v.message).join(' | '),
      targetNodeId: 'policy-governor',
      attemptsUsed: 1,
      resolved:
        reEvaluated.decision === 'ALLOW' ||
        reEvaluated.decision === 'REDACT_AND_ALLOW',
      details:
        params.policyResult.decision === 'ESCALATE_APPROVAL'
          ? `Held over-cap amount behind human dual-approval gate while scoping auto-tranche within $${scenario.policyRules.budgetCapUsd.toLocaleString('en-US')} policy ceiling.`
          : `Blocked unsafe proposal pre-execution and automatically constrained blast radius <= ${scenario.policyRules.maxBlastRadiusPct}% with zero compliance bypass.`,
      timestampMs: Date.now(),
    });
  }

  const dryRunReceipt = await executeDryRunWebhook(
    scenario.id,
    {
      ...workingPolicy.sanitizedPayload,
      recommendedAction: workingPrimary['recommendedAction'],
    },
    merkleAnchorHint,
  );

  return {
    finalPrimaryOutput: workingPrimary,
    finalPolicyResult: workingPolicy,
    finalVerificationResult: workingVerification,
    recoveryEvents,
    dryRunReceipt,
    costUsd: Number((0.0012 + extraCost).toFixed(6)),
    tokensUsed: 230 + extraTokens,
  };
}
