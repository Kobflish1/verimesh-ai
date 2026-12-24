export type AgentRole =
  | 'planner'
  | 'executor'
  | 'policy'
  | 'verifier'
  | 'supervisor';

export type NodeStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'blocked'
  | 'failed'
  | 'recovered'
  | 'quarantined'
  | 'awaiting_approval';

export type EdgeStatus = 'idle' | 'active' | 'completed' | 'blocked' | 'recovered';

export type PolicyDecision =
  | 'ALLOW'
  | 'REDACT_AND_ALLOW'
  | 'BLOCK'
  | 'ESCALATE_APPROVAL';

export type VerifierStatus = 'PENDING' | 'VERIFIED' | 'FAILED' | 'RECOVERED_VERIFIED';

export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export type ScenarioId =
  | 'cloud-incident'
  | 'finops-reconciliation'
  | 'release-compliance';

export interface FaultInjectionConfig {
  toolTimeout: boolean;
  corruptedOutput: boolean;
  policyBudgetBreach: boolean;
}

export interface PolicyRuleSet {
  budgetCapUsd: number;
  maxBlastRadiusPct: number;
  piiRedactionEnabled: boolean;
  requireDualApprovalAboveUsd: number;
  prohibitedLicenses: string[];
  maxAllowedCvss: number;
  approvedVendors?: string[];
}

export interface DAGNodeSpec {
  id: string;
  label: string;
  role: AgentRole;
  toolName: string;
  wave: number;
  lane: number;
  dependsOn: string[];
  timeoutMs: number;
  maxRetries: number;
  budgetCeilingUsd: number;
  description: string;
}

export interface DAGEdgeSpec {
  id: string;
  from: string;
  to: string;
  channel: string;
}

export interface ExecutionPlan {
  planId: string;
  scenarioId: ScenarioId;
  objective: string;
  nodes: DAGNodeSpec[];
  edges: DAGEdgeSpec[];
  totalBudgetCeilingUsd: number;
  createdAtMs: number;
  rationale: string;
}

export interface PolicyViolation {
  ruleId: string;
  severity: 'WARNING' | 'CRITICAL';
  message: string;
  observedValue: string | number;
  thresholdValue: string | number;
}

export interface PolicyEvaluationResult {
  decision: PolicyDecision;
  violations: PolicyViolation[];
  redactionsApplied: number;
  redactedFields: string[];
  ruleMatches: string[];
  evaluatedAtMs: number;
  sanitizedPayload: Record<string, unknown>;
}

export interface InvariantCheck {
  id: string;
  name: string;
  formula: string;
  passed: boolean;
  expected: string;
  actual: string;
  severity: 'INFO' | 'CRITICAL';
}

export interface VerificationResult {
  status: VerifierStatus;
  checks: InvariantCheck[];
  failedCount: number;
  counterexamples: string[];
  verifiedAtMs: number;
}

export interface RecoveryEvent {
  strategy:
    | 'EXPONENTIAL_BACKOFF_FALLBACK'
    | 'QUARANTINE_AND_QUORUM_REEXEC'
    | 'POLICY_SCOPE_DOWN'
    | 'HUMAN_DUAL_APPROVAL_GATE';
  triggerReason: string;
  targetNodeId: string;
  attemptsUsed: number;
  resolved: boolean;
  details: string;
  timestampMs: number;
}

export interface NodeRuntimeState {
  spec: DAGNodeSpec;
  status: NodeStatus;
  attempts: number;
  startedAtMs?: number;
  completedAtMs?: number;
  latencyMs: number;
  costUsd: number;
  tokensUsed: number;
  inputSnapshot?: Record<string, unknown>;
  outputSnapshot?: Record<string, unknown>;
  quarantinedOutput?: Record<string, unknown>;
  policyResult?: PolicyEvaluationResult;
  verificationResult?: VerificationResult;
  recoveryEvents: RecoveryEvent[];
  errorMessage?: string;
  fallbackUsed?: boolean;
  circuitState: CircuitBreakerState;
  llmAssisted?: boolean;
}

export interface EdgeRuntimeState {
  spec: DAGEdgeSpec;
  status: EdgeStatus;
  latencyMs: number;
  bytesTransferred: number;
}

export interface AttestedReceipt {
  index: number;
  runId: string;
  stepId: string;
  nodeId: string;
  agentRole: AgentRole;
  actionType: string;
  timestampMs: number;
  payload: Record<string, unknown>;
  payloadHash: string;
  prevHash: string;
  receiptHash: string;
  policyVerdict: PolicyDecision | 'N/A';
  verifierStatus: VerifierStatus | 'N/A';
  latencyMs: number;
  costUsd: number;
}

export interface MerkleProofStep {
  position: 'left' | 'right';
  siblingHash: string;
}

export interface MerkleProof {
  leafIndex: number;
  leafHash: string;
  merkleRoot: string;
  steps: MerkleProofStep[];
}

export interface ChainVerificationReport {
  valid: boolean;
  checkedCount: number;
  merkleRoot: string;
  expectedMerkleRoot?: string;
  merkleRootMatches: boolean;
  failureIndex: number | null;
  failureField:
    | 'prevHash'
    | 'payloadHash'
    | 'receiptHash'
    | 'merkleRoot'
    | 'index'
    | null;
  expectedHash?: string;
  actualHash?: string;
  summary: string;
}

export interface TimelineSnapshot {
  snapshotIndex: number;
  timestampMs: number;
  label: string;
  activeNodeIds: string[];
  nodes: Record<string, NodeRuntimeState>;
  edges: Record<string, EdgeRuntimeState>;
  receiptCount: number;
  merkleRoot: string;
  totalCostUsd: number;
  totalLatencyMs: number;
  faultsInjected: number;
  faultsRecovered: number;
  policyBlocks: number;
  piiRedactions: number;
}

export type LLMProvider = 'none' | 'openai' | 'anthropic' | 'gemini';

export interface BYOKConfig {
  provider: LLMProvider;
  apiKey: string;
  model: string;
  endpointOverride?: string;
}

export interface LLMCallTelemetry {
  provider: LLMProvider;
  model: string;
  usedLiveApi: boolean;
  fallbackReason?: string;
  latencyMs: number;
  tokensUsed: number;
}

export interface RunSummaryMetrics {
  totalNodes: number;
  completedNodes: number;
  recoveredNodes: number;
  parallelWaves: number;
  totalCostUsd: number;
  totalLatencyMs: number;
  totalTokens: number;
  faultsInjected: number;
  faultsRecovered: number;
  policyBlocks: number;
  piiRedactions: number;
  receiptCount: number;
  merkleRoot: string;
  chainVerified: boolean;
}

export interface RunExecutionResult {
  runId: string;
  scenarioId: ScenarioId;
  status: 'completed' | 'failed' | 'awaiting_approval';
  plan: ExecutionPlan;
  nodes: Record<string, NodeRuntimeState>;
  edges: Record<string, EdgeRuntimeState>;
  receipts: AttestedReceipt[];
  verification: ChainVerificationReport;
  snapshots: TimelineSnapshot[];
  metrics: RunSummaryMetrics;
  llmTelemetry: LLMCallTelemetry | null;
  finalSummary: string;
}

export interface EngineEvent {
  type:
    | 'run_started'
    | 'plan_created'
    | 'wave_started'
    | 'node_started'
    | 'node_updated'
    | 'receipt_appended'
    | 'recovery_triggered'
    | 'snapshot_captured'
    | 'run_completed';
  timestampMs: number;
  message: string;
  nodeId?: string;
  snapshot?: TimelineSnapshot;
  receipt?: AttestedReceipt;
}

export interface InvoiceRecord {
  id: string;
  vendor: string;
  amountUsd: number;
  currency: 'USD' | 'EUR' | 'GBP';
  fxRate: number;
  expectedSettlementUsd: number;
  bankSettledUsd: number;
  status: 'SETTLED' | 'PENDING' | 'DISPUTED';
  purchaseOrderId: string;
  invoiceDate: string;
  contactEmail: string;
  paymentRef: string;
}

export interface TelemetryMetricPoint {
  service: string;
  region: string;
  window: string;
  baselineP99Ms: number;
  observedP99Ms: number;
  baselineErrPct: number;
  observedErrPct: number;
  trafficSharePct: number;
  rps: number;
}

export interface DeploymentEvent {
  deployId: string;
  service: string;
  commitSha: string;
  authorContact: string;
  regions: string[];
  minutesBeforeSpike: number;
  previousStableRelease: string;
  canaryRollbackReady: boolean;
}

export interface SBOMPackage {
  name: string;
  version: string;
  depth: 'direct' | 'transitive';
  license: string;
  manifestSha256: string;
  observedSha256: string;
  cvssScore: number;
  cveId: string | null;
  epssScore: number;
  provenanceSigned: boolean;
}

export interface ScenarioDataset {
  finops?: {
    period: string;
    costCenter: string;
    invoices: InvoiceRecord[];
    authorizedVendors: string[];
  };
  cloud?: {
    incidentId: string;
    severity: 'SEV-1' | 'SEV-2';
    metrics: TelemetryMetricPoint[];
    deployments: DeploymentEvent[];
    sampleLogEntries: string[];
  };
  supplyChain?: {
    releaseTag: string;
    repository: string;
    commitSha: string;
    packages: SBOMPackage[];
    maintainerContact: string;
  };
}

export interface EnterpriseScenario {
  id: ScenarioId;
  title: string;
  shortTitle: string;
  category: string;
  objective: string;
  enterprisePainPoint: string;
  policyRules: PolicyRuleSet;
  dataset: ScenarioDataset;
  expectedInvariants: string[];
  recommendedFaultDemo: string;
}
