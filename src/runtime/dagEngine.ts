import {
  runAdversarialVerifierAgent,
  runContextEnvelopeExecutor,
  runPlannerAgent,
  runPolicyGovernorAgent,
  runPrimaryToolExecutor,
  runSupervisorRecoveryAgent,
} from './agents';
import { ReceiptLedger } from './receiptLedger';
import { getScenario } from './scenarios';
import type {
  BYOKConfig,
  DAGEdgeSpec,
  DAGNodeSpec,
  EdgeRuntimeState,
  EngineEvent,
  FaultInjectionConfig,
  LLMCallTelemetry,
  NodeRuntimeState,
  PolicyEvaluationResult,
  RecoveryEvent,
  RunExecutionResult,
  ScenarioId,
  TimelineSnapshot,
  VerificationResult,
} from './types';

export interface RunOptions {
  scenarioId: ScenarioId;
  faults: FaultInjectionConfig;
  byokConfig?: BYOKConfig;
  stepDelayMs?: number;
  onEvent?: (event: EngineEvent) => void;
}

/**
 * Validates DAG acyclicity via Kahn's topological sort algorithm and returns
 * ordered parallel execution waves. Throws if a cycle or dangling edge exists.
 */
export function validateAndPartitionDAG(
  nodes: DAGNodeSpec[],
  edges: DAGEdgeSpec[],
): DAGNodeSpec[][] {
  const nodeMap = new Map<string, DAGNodeSpec>();
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const node of nodes) {
    if (nodeMap.has(node.id)) {
      throw new Error(`Duplicate DAG node ID: ${node.id}`);
    }
    nodeMap.set(node.id, node);
    inDegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) {
      throw new Error(`Invalid DAG edge ${edge.from} -> ${edge.to}`);
    }
    adjacency.get(edge.from)?.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const waves: DAGNodeSpec[][] = [];
  let remaining = nodes.length;
  let frontier = nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0);

  while (frontier.length > 0) {
    waves.push(frontier);
    remaining -= frontier.length;
    const nextFrontier: DAGNodeSpec[] = [];

    for (const node of frontier) {
      const neighbors = adjacency.get(node.id) ?? [];
      for (const nextId of neighbors) {
        const deg = (inDegree.get(nextId) ?? 0) - 1;
        inDegree.set(nextId, deg);
        if (deg === 0) {
          const target = nodeMap.get(nextId);
          if (target) {
            nextFrontier.push(target);
          }
        }
      }
    }
    frontier = nextFrontier;
  }

  if (remaining !== 0) {
    throw new Error('Cycle detected in execution DAG — refusing to schedule.');
  }

  return waves;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cloneRecord<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function estimatePayloadBytes(obj: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(obj)).length;
  } catch {
    return 0;
  }
}

/**
 * VeriMesh Asynchronous Multi-Agent DAG Runtime Engine.
 * Executes topological waves with genuine parallel Promise.all concurrency,
 * exponential backoff retries, circuit breaker telemetry, SHA-256 Merkle receipts,
 * and immutable Time-Travel Replay snapshots.
 */
export async function executeVeriMeshWorkflow(
  options: RunOptions,
): Promise<RunExecutionResult> {
  const { scenarioId, faults, byokConfig, stepDelayMs = 0, onEvent } = options;
  const scenario = getScenario(scenarioId);
  const runId = `vm-${scenarioId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const ledger = new ReceiptLedger(runId);
  const runStartedAt = Date.now();

  let faultsInjected = 0;
  let faultsRecovered = 0;
  let policyBlocks = 0;
  let piiRedactions = 0;

  const emit = (event: EngineEvent) => {
    onEvent?.(event);
  };

  emit({
    type: 'run_started',
    timestampMs: Date.now(),
    message: `Initialized VeriMesh runtime ${runId} for scenario "${scenario.title}".`,
  });

  // Phase 0: PlannerAgent synthesizes DAG
  const plannerStart = Date.now();
  const plannerOutput = await runPlannerAgent(scenario, byokConfig);
  const plan = plannerOutput.plan;
  const llmTelemetry: LLMCallTelemetry = plannerOutput.llmTelemetry;

  // Validate acyclicity and compute parallel topological waves
  const waves = validateAndPartitionDAG(plan.nodes, plan.edges);

  const nodes: Record<string, NodeRuntimeState> = {};
  for (const spec of plan.nodes) {
    nodes[spec.id] = {
      spec,
      status: 'pending',
      attempts: 0,
      latencyMs: 0,
      costUsd: 0,
      tokensUsed: 0,
      recoveryEvents: [],
      circuitState: 'CLOSED',
    };
  }

  const edges: Record<string, EdgeRuntimeState> = {};
  for (const spec of plan.edges) {
    edges[spec.id] = {
      spec,
      status: 'idle',
      latencyMs: 0,
      bytesTransferred: 0,
    };
  }

  const snapshots: TimelineSnapshot[] = [];

  const captureSnapshot = async (label: string, activeNodeIds: string[]) => {
    const merkleRoot = await ledger.getMerkleRoot();
    const totalCostUsd = Number(
      Object.values(nodes)
        .reduce((acc, n) => acc + n.costUsd, 0)
        .toFixed(6),
    );
    const snap: TimelineSnapshot = {
      snapshotIndex: snapshots.length,
      timestampMs: Date.now(),
      label,
      activeNodeIds: [...activeNodeIds],
      nodes: cloneRecord(nodes),
      edges: cloneRecord(edges),
      receiptCount: ledger.getReceipts().length,
      merkleRoot,
      totalCostUsd,
      totalLatencyMs: Math.max(1, Date.now() - runStartedAt),
      faultsInjected,
      faultsRecovered,
      policyBlocks,
      piiRedactions,
    };
    snapshots.push(snap);
    emit({
      type: 'snapshot_captured',
      timestampMs: snap.timestampMs,
      message: label,
      snapshot: snap,
    });
  };

  await captureSnapshot('DAG Plan Synthesized (Ready)', []);

  // Memory bus between DAG nodes
  const nodeOutputs = new Map<string, Record<string, unknown>>();
  let latestPolicyResult: PolicyEvaluationResult | null = null;
  let latestVerificationResult: VerificationResult | null = null;

  const markOutgoingEdges = (
    fromNodeId: string,
    status: EdgeRuntimeState['status'],
    payload: unknown,
    latencyMs: number,
  ) => {
    const bytes = estimatePayloadBytes(payload);
    for (const edge of Object.values(edges)) {
      if (edge.spec.from === fromNodeId) {
        edge.status = status;
        edge.latencyMs = Math.max(1, Math.round(latencyMs * 0.15));
        edge.bytesTransferred = bytes;
      }
    }
  };

  // Execute topological waves sequentially, with nodes INSIDE each wave executing in parallel!
  for (let waveIndex = 0; waveIndex < waves.length; waveIndex += 1) {
    const waveNodes = waves[waveIndex] ?? [];
    const waveIds = waveNodes.map((n) => n.id);

    emit({
      type: 'wave_started',
      timestampMs: Date.now(),
      message: `Executing topological wave #${waveIndex} (${waveIds.join(', ')}) in parallel.`,
    });

    for (const spec of waveNodes) {
      const st = nodes[spec.id];
      if (st) {
        st.status = 'running';
        st.startedAtMs = Date.now();
        st.attempts = 1;
      }
      for (const edge of Object.values(edges)) {
        if (edge.spec.to === spec.id && edge.status === 'idle') {
          edge.status = 'active';
        }
      }
    }

    await captureSnapshot(
      `Wave ${waveIndex}: Executing ${waveIds.join(' + ')}`,
      waveIds,
    );
    await sleep(stepDelayMs);

    await Promise.all(
      waveNodes.map(async (spec) => {
        const state = nodes[spec.id];
        if (!state) {
          return;
        }
        const nodeStart = spec.id === 'planner-dag' ? plannerStart : Date.now();

        emit({
          type: 'node_started',
          timestampMs: Date.now(),
          nodeId: spec.id,
          message: `${spec.label} started.`,
        });

        if (spec.id === 'planner-dag') {
          const outPayload: Record<string, unknown> = {
            planId: plan.planId,
            waveCount: waves.length,
            nodeCount: plan.nodes.length,
            edgeCount: plan.edges.length,
            budgetCeilingUsd: plan.totalBudgetCeilingUsd,
            rationale: plan.rationale,
            riskNotes: plannerOutput.riskNotes,
            llmMode: llmTelemetry.usedLiveApi
              ? `${llmTelemetry.provider}:${llmTelemetry.model}`
              : 'zero-key-deterministic',
          };
          const latencyMs = Math.max(4, Date.now() - nodeStart);
          state.inputSnapshot = {
            scenarioId: scenario.id,
            objective: scenario.objective,
            policyRules: scenario.policyRules,
          };
          state.outputSnapshot = outPayload;
          state.latencyMs = latencyMs;
          state.costUsd = plannerOutput.costUsd;
          state.tokensUsed = plannerOutput.tokensUsed;
          state.llmAssisted = llmTelemetry.usedLiveApi;
          state.completedAtMs = Date.now();
          state.status = 'completed';
          nodeOutputs.set(spec.id, outPayload);
          markOutgoingEdges(spec.id, 'completed', outPayload, latencyMs);

          const receipt = await ledger.append({
            stepId: `step-${spec.id}`,
            nodeId: spec.id,
            agentRole: 'planner',
            actionType: 'SYNTHESIZE_DAG',
            payload: outPayload,
            policyVerdict: 'N/A',
            verifierStatus: 'N/A',
            latencyMs,
            costUsd: state.costUsd,
          });
          emit({
            type: 'receipt_appended',
            timestampMs: receipt.timestampMs,
            nodeId: spec.id,
            receipt,
            message: `Sealed SHA-256 receipt #${receipt.index} for ${spec.id}.`,
          });
          return;
        }

        if (spec.id === 'exec-primary') {
          state.inputSnapshot = {
            scenarioId: scenario.id,
            tool: spec.toolName,
            faultsEnabled: faults,
          };
          let attempt = 0;
          let succeeded = false;
          let execResult: ReturnType<typeof runPrimaryToolExecutor> | null = null;

          while (attempt <= spec.maxRetries && !succeeded) {
            attempt += 1;
            state.attempts = attempt;
            try {
              execResult = runPrimaryToolExecutor(scenario, faults, { attempt });
              succeeded = true;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              state.errorMessage = msg;
              state.circuitState = 'OPEN';
              faultsInjected += 1;

              const backoffMs = Math.min(250, 40 * Math.pow(2, attempt - 1));
              const recEvent: RecoveryEvent = {
                strategy: 'EXPONENTIAL_BACKOFF_FALLBACK',
                triggerReason: msg,
                targetNodeId: spec.id,
                attemptsUsed: attempt,
                resolved: true,
                details: `Circuit breaker opened on primary connector; waited ${backoffMs}ms exponential backoff and routed attempt #${attempt + 1} to deterministic local fallback worker.`,
                timestampMs: Date.now(),
              };
              state.recoveryEvents.push(recEvent);
              emit({
                type: 'recovery_triggered',
                timestampMs: recEvent.timestampMs,
                nodeId: spec.id,
                message: `Timeout/429 caught on ${spec.id} — engaging backoff + fallback worker.`,
              });
              await sleep(stepDelayMs > 0 ? backoffMs : 0);
              state.circuitState = 'HALF_OPEN';
            }
          }

          if (!execResult) {
            state.status = 'failed';
            throw new Error(`Node ${spec.id} exhausted retries.`);
          }

          if (execResult.corruptedInjected) {
            faultsInjected += 1;
          }
          if (execResult.fallbackUsed) {
            faultsRecovered += 1;
            state.circuitState = 'CLOSED';
            state.fallbackUsed = true;
          }

          const latencyMs = Math.max(8, Date.now() - nodeStart);
          state.outputSnapshot = execResult.output;
          state.latencyMs = latencyMs;
          state.costUsd = execResult.costUsd;
          state.tokensUsed = execResult.tokensUsed;
          state.completedAtMs = Date.now();
          state.status = execResult.fallbackUsed ? 'recovered' : 'completed';
          nodeOutputs.set(spec.id, execResult.output);
          markOutgoingEdges(
            spec.id,
            execResult.fallbackUsed ? 'recovered' : 'completed',
            execResult.output,
            latencyMs,
          );

          const receipt = await ledger.append({
            stepId: `step-${spec.id}`,
            nodeId: spec.id,
            agentRole: 'executor',
            actionType: execResult.fallbackUsed
              ? 'EXECUTE_TOOL_FALLBACK'
              : 'EXECUTE_TOOL',
            payload: execResult.output,
            policyVerdict: 'N/A',
            verifierStatus: 'PENDING',
            latencyMs,
            costUsd: state.costUsd,
          });
          emit({
            type: 'receipt_appended',
            timestampMs: receipt.timestampMs,
            nodeId: spec.id,
            receipt,
            message: `Sealed SHA-256 receipt #${receipt.index} for ${spec.id}.`,
          });
          return;
        }

        if (spec.id === 'exec-context') {
          state.inputSnapshot = {
            scenarioId: scenario.id,
            policyBudgetBreachFault: faults.policyBudgetBreach,
          };
          const envRes = runContextEnvelopeExecutor(scenario, faults);
          if (faults.policyBudgetBreach) {
            faultsInjected += 1;
          }
          const latencyMs = Math.max(6, Date.now() - nodeStart);
          state.outputSnapshot = envRes.output;
          state.latencyMs = latencyMs;
          state.costUsd = envRes.costUsd;
          state.tokensUsed = envRes.tokensUsed;
          state.completedAtMs = Date.now();
          state.status = 'completed';
          nodeOutputs.set(spec.id, envRes.output);
          markOutgoingEdges(spec.id, 'completed', envRes.output, latencyMs);

          const receipt = await ledger.append({
            stepId: `step-${spec.id}`,
            nodeId: spec.id,
            agentRole: 'executor',
            actionType: 'PREPARE_ACTION_ENVELOPE',
            payload: envRes.output,
            policyVerdict: 'N/A',
            verifierStatus: 'N/A',
            latencyMs,
            costUsd: state.costUsd,
          });
          emit({
            type: 'receipt_appended',
            timestampMs: receipt.timestampMs,
            nodeId: spec.id,
            receipt,
            message: `Sealed SHA-256 receipt #${receipt.index} for ${spec.id}.`,
          });
          return;
        }

        if (spec.id === 'policy-governor') {
          const primaryOut = nodeOutputs.get('exec-primary') ?? {};
          const envelopeOut = nodeOutputs.get('exec-context') ?? {};
          state.inputSnapshot = {
            policyRules: scenario.policyRules,
            proposedAction: envelopeOut,
          };
          const polRes = runPolicyGovernorAgent(scenario, primaryOut, envelopeOut);
          latestPolicyResult = polRes.policyResult;
          piiRedactions += polRes.policyResult.redactionsApplied;
          const isBlocked =
            polRes.policyResult.decision === 'BLOCK' ||
            polRes.policyResult.decision === 'ESCALATE_APPROVAL';
          if (isBlocked) {
            policyBlocks += 1;
          }

          const latencyMs = Math.max(5, Date.now() - nodeStart);
          state.policyResult = polRes.policyResult;
          state.outputSnapshot = polRes.output;
          state.latencyMs = latencyMs;
          state.costUsd = polRes.costUsd;
          state.tokensUsed = polRes.tokensUsed;
          state.completedAtMs = Date.now();
          state.status = isBlocked ? 'blocked' : 'completed';
          nodeOutputs.set(spec.id, polRes.output);
          markOutgoingEdges(
            spec.id,
            isBlocked ? 'blocked' : 'completed',
            polRes.output,
            latencyMs,
          );

          const receipt = await ledger.append({
            stepId: `step-${spec.id}`,
            nodeId: spec.id,
            agentRole: 'policy',
            actionType: 'EVALUATE_POLICY_GUARDRAILS',
            payload: polRes.output,
            policyVerdict: polRes.policyResult.decision,
            verifierStatus: 'N/A',
            latencyMs,
            costUsd: state.costUsd,
          });
          emit({
            type: 'receipt_appended',
            timestampMs: receipt.timestampMs,
            nodeId: spec.id,
            receipt,
            message: `PolicyGovernor verdict: ${polRes.policyResult.decision} (redactions=${polRes.policyResult.redactionsApplied}).`,
          });
          return;
        }

        if (spec.id === 'adversarial-verifier') {
          const primaryOut = nodeOutputs.get('exec-primary') ?? {};
          state.inputSnapshot = {
            claimedOutput: primaryOut,
            expectedInvariants: scenario.expectedInvariants,
          };
          const verRes = runAdversarialVerifierAgent(scenario, primaryOut);
          latestVerificationResult = verRes.verificationResult;

          const latencyMs = Math.max(7, Date.now() - nodeStart);
          state.verificationResult = verRes.verificationResult;
          state.outputSnapshot = verRes.output;
          state.latencyMs = latencyMs;
          state.costUsd = verRes.costUsd;
          state.tokensUsed = verRes.tokensUsed;
          state.completedAtMs = Date.now();
          state.status =
            verRes.verificationResult.status === 'FAILED' ? 'quarantined' : 'completed';

          // Mark primary executor output as quarantined when verifier catches corruption!
          if (verRes.verificationResult.status === 'FAILED' && nodes['exec-primary']) {
            nodes['exec-primary'].quarantinedOutput = cloneRecord(primaryOut);
            nodes['exec-primary'].status = 'quarantined';
          }

          nodeOutputs.set(spec.id, verRes.output);
          markOutgoingEdges(
            spec.id,
            verRes.verificationResult.status === 'FAILED' ? 'blocked' : 'completed',
            verRes.output,
            latencyMs,
          );

          const receipt = await ledger.append({
            stepId: `step-${spec.id}`,
            nodeId: spec.id,
            agentRole: 'verifier',
            actionType: 'ADVERSARIAL_INVARIANT_AUDIT',
            payload: verRes.output,
            policyVerdict: 'N/A',
            verifierStatus: verRes.verificationResult.status,
            latencyMs,
            costUsd: state.costUsd,
          });
          emit({
            type: 'receipt_appended',
            timestampMs: receipt.timestampMs,
            nodeId: spec.id,
            receipt,
            message: `AdversarialVerifier status: ${verRes.verificationResult.status}.`,
          });
          return;
        }

        if (spec.id === 'supervisor-recovery') {
          const primaryOut = nodeOutputs.get('exec-primary') ?? {};
          const merkleAnchorHint = await ledger.getMerkleRoot();
          state.inputSnapshot = {
            initialPolicyDecision: latestPolicyResult?.decision ?? 'ALLOW',
            initialVerifierStatus: latestVerificationResult?.status ?? 'VERIFIED',
            merkleAnchorHint,
          };

          const supRes = await runSupervisorRecoveryAgent({
            scenario,
            faults,
            primaryOutput: primaryOut,
            policyResult:
              latestPolicyResult ?? {
                decision: 'ALLOW',
                violations: [],
                redactionsApplied: 0,
                redactedFields: [],
                ruleMatches: [],
                evaluatedAtMs: Date.now(),
                sanitizedPayload: {},
              },
            verificationResult:
              latestVerificationResult ?? {
                status: 'VERIFIED',
                checks: [],
                failedCount: 0,
                counterexamples: [],
                verifiedAtMs: Date.now(),
              },
            merkleAnchorHint,
          });

          const recoveredAny = supRes.recoveryEvents.length > 0;
          if (recoveredAny) {
            faultsRecovered += supRes.recoveryEvents.filter((e) => e.resolved).length;
            if (
              supRes.recoveryEvents.some(
                (e) => e.strategy === 'QUARANTINE_AND_QUORUM_REEXEC',
              )
            ) {
              if (nodes['exec-primary']) {
                nodes['exec-primary'].outputSnapshot = supRes.finalPrimaryOutput;
                nodes['exec-primary'].status = 'recovered';
              }
              if (nodes['adversarial-verifier']) {
                nodes['adversarial-verifier'].verificationResult =
                  supRes.finalVerificationResult;
                nodes['adversarial-verifier'].status = 'recovered';
              }
            }
            if (
              supRes.recoveryEvents.some(
                (e) =>
                  e.strategy === 'POLICY_SCOPE_DOWN' ||
                  e.strategy === 'HUMAN_DUAL_APPROVAL_GATE',
              ) &&
              nodes['policy-governor']
            ) {
              nodes['policy-governor'].status = 'recovered';
              nodes['policy-governor'].policyResult = supRes.finalPolicyResult;
            }
          }

          const supOutput: Record<string, unknown> = {
            recoveryActionsCount: supRes.recoveryEvents.length,
            recoveryEvents: supRes.recoveryEvents,
            finalPolicyDecision: supRes.finalPolicyResult.decision,
            finalVerifierStatus: supRes.finalVerificationResult.status,
            dryRunAttestation: supRes.dryRunReceipt,
            verifiedOutcome: supRes.finalPrimaryOutput,
          };

          const latencyMs = Math.max(8, Date.now() - nodeStart);
          state.recoveryEvents.push(...supRes.recoveryEvents);
          state.policyResult = supRes.finalPolicyResult;
          state.verificationResult = supRes.finalVerificationResult;
          state.outputSnapshot = supOutput;
          state.latencyMs = latencyMs;
          state.costUsd = supRes.costUsd;
          state.tokensUsed = supRes.tokensUsed;
          state.completedAtMs = Date.now();
          state.status = recoveredAny ? 'recovered' : 'completed';
          nodeOutputs.set(spec.id, supOutput);

          const receipt = await ledger.append({
            stepId: `step-${spec.id}`,
            nodeId: spec.id,
            agentRole: 'supervisor',
            actionType: recoveredAny
              ? 'AUTONOMOUS_FAULT_RECOVERY_AND_ATTEST'
              : 'SEAL_FINAL_ATTESTATION',
            payload: supOutput,
            policyVerdict: supRes.finalPolicyResult.decision,
            verifierStatus: supRes.finalVerificationResult.status,
            latencyMs,
            costUsd: state.costUsd,
          });
          emit({
            type: 'receipt_appended',
            timestampMs: receipt.timestampMs,
            nodeId: spec.id,
            receipt,
            message: `Supervisor sealed final receipt #${receipt.index}.`,
          });
        }
      }),
    );

    await captureSnapshot(
      `Wave ${waveIndex} Complete (${waveIds.join(', ')})`,
      [],
    );
  }

  const receipts = ledger.getReceipts();
  const verification = await ledger.verify();
  const totalCostUsd = Number(
    Object.values(nodes)
      .reduce((acc, n) => acc + n.costUsd, 0)
      .toFixed(6),
  );
  const totalTokens = Object.values(nodes).reduce((acc, n) => acc + n.tokensUsed, 0);
  const totalLatencyMs = Math.max(1, Date.now() - runStartedAt);
  const completedNodes = Object.values(nodes).filter(
    (n) => n.status === 'completed' || n.status === 'recovered',
  ).length;
  const recoveredNodes = Object.values(nodes).filter(
    (n) => n.status === 'recovered',
  ).length;

  const supervisorOut = nodeOutputs.get('supervisor-recovery') ?? {};
  const verifiedOutcome = (supervisorOut['verifiedOutcome'] ?? {}) as Record<
    string,
    unknown
  >;
  const finalSummary = String(
    verifiedOutcome['recommendedAction'] ??
      `Completed ${scenario.title} with ${receipts.length} attested SHA-256 receipts.`,
  );

  emit({
    type: 'run_completed',
    timestampMs: Date.now(),
    message: `Run ${runId} verified: ${receipts.length} receipts sealed (Merkle ${verification.merkleRoot.slice(0, 12)}…).`,
  });

  return {
    runId,
    scenarioId,
    status: 'completed',
    plan,
    nodes,
    edges,
    receipts,
    verification,
    snapshots,
    metrics: {
      totalNodes: plan.nodes.length,
      completedNodes,
      recoveredNodes,
      parallelWaves: waves.length,
      totalCostUsd,
      totalLatencyMs,
      totalTokens,
      faultsInjected,
      faultsRecovered,
      policyBlocks,
      piiRedactions,
      receiptCount: receipts.length,
      merkleRoot: verification.merkleRoot,
      chainVerified: verification.valid,
    },
    llmTelemetry,
    finalSummary,
  };
}
