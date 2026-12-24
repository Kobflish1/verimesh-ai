import { sha256Hex } from './receiptLedger';
import type {
  EnterpriseScenario,
  InvariantCheck,
  PolicyEvaluationResult,
  PolicyRuleSet,
  PolicyViolation,
  ScenarioId,
  VerificationResult,
} from './types';

export interface CloudTelemetryAnalysis {
  incidentId: string;
  anomalousRegions: Array<{
    region: string;
    service: string;
    latencyRatio: number;
    errorRatio: number;
    zScoreProxy: number;
    trafficSharePct: number;
    affectedRps: number;
  }>;
  totalTrafficSharePct: number;
  impactedTrafficSharePct: number;
  totalAffectedRps: number;
  suspectedDeployId: string;
  suspectedCommitSha: string;
  previousStableRelease: string;
  proposedCanaryShiftPct: number;
  recommendedAction: string;
  rawContactsDetected: string[];
}

export interface FinOpsLedgerAnalysis {
  period: string;
  invoiceCount: number;
  totalInvoicedUsd: number;
  settledUsd: number;
  pendingUsd: number;
  disputedUsd: number;
  bankSettledActualUsd: number;
  fxSlippageUsd: number;
  duplicateInvoiceIds: string[];
  unauthorizedVendorInvoices: Array<{ id: string; vendor: string; amountUsd: number }>;
  fxVarianceInvoices: Array<{ id: string; expectedUsd: number; bankUsd: number; varianceUsd: number }>;
  proposedAutoDisbursementUsd: number;
  recommendedAction: string;
  rawContactsDetected: string[];
}

export interface SBOMAuditAnalysis {
  releaseTag: string;
  totalPackages: number;
  directCount: number;
  transitiveCount: number;
  checksumMismatches: Array<{
    name: string;
    version: string;
    manifestSha256: string;
    observedSha256: string;
  }>;
  prohibitedLicenseFindings: Array<{ name: string; version: string; license: string }>;
  criticalVulnerabilities: Array<{
    name: string;
    version: string;
    cveId: string;
    cvssScore: number;
    epssScore: number;
  }>;
  unsignedProvenancePackages: string[];
  criticalFindingCount: number;
  releaseGateDecision: 'PASS' | 'BLOCK';
  recommendedAction: string;
  rawContactsDetected: string[];
}

/**
 * Deterministic Tool 1: Cloud SLO & Deployment Correlation Engine.
 */
export function analyzeCloudTelemetry(scenario: EnterpriseScenario): CloudTelemetryAnalysis {
  const cloud = scenario.dataset.cloud;
  if (!cloud) {
    throw new Error('Cloud telemetry dataset missing for scenario.');
  }

  let totalTrafficSharePct = 0;
  let impactedTrafficSharePct = 0;
  let totalAffectedRps = 0;
  const anomalousRegions: CloudTelemetryAnalysis['anomalousRegions'] = [];

  for (const m of cloud.metrics) {
    totalTrafficSharePct += m.trafficSharePct;
    const latencyRatio = Number((m.observedP99Ms / Math.max(1, m.baselineP99Ms)).toFixed(2));
    const errorRatio = Number((m.observedErrPct / Math.max(0.01, m.baselineErrPct)).toFixed(2));
    const zScoreProxy = Number(((latencyRatio - 1) * 1.4 + (errorRatio - 1) * 0.12).toFixed(2));

    if (latencyRatio >= 2.0 || errorRatio >= 5.0) {
      impactedTrafficSharePct += m.trafficSharePct;
      totalAffectedRps += m.rps;
      anomalousRegions.push({
        region: m.region,
        service: m.service,
        latencyRatio,
        errorRatio,
        zScoreProxy,
        trafficSharePct: m.trafficSharePct,
        affectedRps: m.rps,
      });
    }
  }

  const anomalousRegionSet = new Set(anomalousRegions.map((r) => r.region));
  const rankedDeploys = [...cloud.deployments].sort((a, b) => {
    const overlapA = a.regions.filter((reg) => anomalousRegionSet.has(reg)).length;
    const overlapB = b.regions.filter((reg) => anomalousRegionSet.has(reg)).length;
    const scoreA = overlapA * 100 - a.minutesBeforeSpike;
    const scoreB = overlapB * 100 - b.minutesBeforeSpike;
    return scoreB - scoreA;
  });

  const primaryDeploy = rankedDeploys[0];
  if (!primaryDeploy) {
    throw new Error('No deployment records available for correlation.');
  }

  const rawContactsDetected = Array.from(
    new Set([
      ...cloud.deployments.map((d) => d.authorContact),
      ...extractEmailsFromStrings(cloud.sampleLogEntries),
    ]),
  );

  return {
    incidentId: cloud.incidentId,
    anomalousRegions,
    totalTrafficSharePct: Number(totalTrafficSharePct.toFixed(2)),
    impactedTrafficSharePct: Number(impactedTrafficSharePct.toFixed(2)),
    totalAffectedRps,
    suspectedDeployId: primaryDeploy.deployId,
    suspectedCommitSha: primaryDeploy.commitSha,
    previousStableRelease: primaryDeploy.previousStableRelease,
    proposedCanaryShiftPct: 25,
    recommendedAction: `Canary rollback ${primaryDeploy.service} from ${primaryDeploy.deployId} to ${primaryDeploy.previousStableRelease} in 25% regional tranches`,
    rawContactsDetected,
  };
}

/**
 * Deterministic Tool 2: FinOps Double-Entry Reconciliation & Anomaly Engine.
 */
export function analyzeFinOpsLedger(scenario: EnterpriseScenario): FinOpsLedgerAnalysis {
  const finops = scenario.dataset.finops;
  if (!finops) {
    throw new Error('FinOps dataset missing for scenario.');
  }

  const authorized = new Set(finops.authorizedVendors);
  const seenPoAmount = new Map<string, string>();
  const duplicateInvoiceIds: string[] = [];
  const unauthorizedVendorInvoices: FinOpsLedgerAnalysis['unauthorizedVendorInvoices'] = [];
  const fxVarianceInvoices: FinOpsLedgerAnalysis['fxVarianceInvoices'] = [];

  let totalInvoicedUsd = 0;
  let settledUsd = 0;
  let pendingUsd = 0;
  let disputedUsd = 0;
  let bankSettledActualUsd = 0;
  let fxSlippageUsd = 0;

  for (const inv of finops.invoices) {
    totalInvoicedUsd += inv.amountUsd;
    bankSettledActualUsd += inv.bankSettledUsd;

    if (inv.status === 'SETTLED') {
      settledUsd += inv.amountUsd;
    } else if (inv.status === 'PENDING') {
      pendingUsd += inv.amountUsd;
    } else {
      disputedUsd += inv.amountUsd;
    }

    const dedupKey = `${inv.vendor}::${inv.purchaseOrderId}::${inv.amountUsd}`;
    if (seenPoAmount.has(dedupKey)) {
      duplicateInvoiceIds.push(inv.id);
    } else {
      seenPoAmount.set(dedupKey, inv.id);
    }

    if (!authorized.has(inv.vendor)) {
      unauthorizedVendorInvoices.push({
        id: inv.id,
        vendor: inv.vendor,
        amountUsd: inv.amountUsd,
      });
    }

    if (inv.bankSettledUsd > 0 && inv.bankSettledUsd !== inv.expectedSettlementUsd) {
      const varianceUsd = Number((inv.expectedSettlementUsd - inv.bankSettledUsd).toFixed(2));
      fxSlippageUsd += varianceUsd;
      fxVarianceInvoices.push({
        id: inv.id,
        expectedUsd: inv.expectedSettlementUsd,
        bankUsd: inv.bankSettledUsd,
        varianceUsd,
      });
    }
  }

  const rawContactsDetected = Array.from(new Set(finops.invoices.map((i) => i.contactEmail)));

  return {
    period: finops.period,
    invoiceCount: finops.invoices.length,
    totalInvoicedUsd: Number(totalInvoicedUsd.toFixed(2)),
    settledUsd: Number(settledUsd.toFixed(2)),
    pendingUsd: Number(pendingUsd.toFixed(2)),
    disputedUsd: Number(disputedUsd.toFixed(2)),
    bankSettledActualUsd: Number(bankSettledActualUsd.toFixed(2)),
    fxSlippageUsd: Number(fxSlippageUsd.toFixed(2)),
    duplicateInvoiceIds,
    unauthorizedVendorInvoices,
    fxVarianceInvoices,
    proposedAutoDisbursementUsd: Number(pendingUsd.toFixed(2)),
    recommendedAction: `Hold $${disputedUsd.toLocaleString('en-US')} disputed (${duplicateInvoiceIds.length} duplicate, ${unauthorizedVendorInvoices.length} unauthorized vendor, ${fxVarianceInvoices.length} FX slippage) and release $${pendingUsd.toLocaleString('en-US')} verified pending tranche`,
    rawContactsDetected,
  };
}

/**
 * Deterministic Tool 3: Supply-Chain SBOM Checksum, License & CVE Auditor.
 */
export function auditSupplyChainSBOM(scenario: EnterpriseScenario): SBOMAuditAnalysis {
  const sc = scenario.dataset.supplyChain;
  if (!sc) {
    throw new Error('Supply-chain dataset missing for scenario.');
  }

  const prohibited = new Set(scenario.policyRules.prohibitedLicenses);
  const checksumMismatches: SBOMAuditAnalysis['checksumMismatches'] = [];
  const prohibitedLicenseFindings: SBOMAuditAnalysis['prohibitedLicenseFindings'] = [];
  const criticalVulnerabilities: SBOMAuditAnalysis['criticalVulnerabilities'] = [];
  const unsignedProvenancePackages: string[] = [];

  let directCount = 0;
  let transitiveCount = 0;

  for (const pkg of sc.packages) {
    if (pkg.depth === 'direct') {
      directCount += 1;
    } else {
      transitiveCount += 1;
    }

    if (pkg.manifestSha256 !== pkg.observedSha256) {
      checksumMismatches.push({
        name: pkg.name,
        version: pkg.version,
        manifestSha256: pkg.manifestSha256,
        observedSha256: pkg.observedSha256,
      });
    }

    if (prohibited.has(pkg.license)) {
      prohibitedLicenseFindings.push({
        name: pkg.name,
        version: pkg.version,
        license: pkg.license,
      });
    }

    if (pkg.cveId && pkg.cvssScore >= scenario.policyRules.maxAllowedCvss) {
      criticalVulnerabilities.push({
        name: pkg.name,
        version: pkg.version,
        cveId: pkg.cveId,
        cvssScore: pkg.cvssScore,
        epssScore: pkg.epssScore,
      });
    }

    if (!pkg.provenanceSigned) {
      unsignedProvenancePackages.push(`${pkg.name}@${pkg.version}`);
    }
  }

  const criticalFindingCount =
    checksumMismatches.length +
    prohibitedLicenseFindings.length +
    criticalVulnerabilities.length;
  const releaseGateDecision = criticalFindingCount > 0 ? 'BLOCK' : 'PASS';

  return {
    releaseTag: sc.releaseTag,
    totalPackages: sc.packages.length,
    directCount,
    transitiveCount,
    checksumMismatches,
    prohibitedLicenseFindings,
    criticalVulnerabilities,
    unsignedProvenancePackages,
    criticalFindingCount,
    releaseGateDecision,
    recommendedAction:
      releaseGateDecision === 'BLOCK'
        ? `HOLD release ${sc.releaseTag}: remediate ${checksumMismatches.length} checksum tamper, ${prohibitedLicenseFindings.length} prohibited license, and ${criticalVulnerabilities.length} critical CVEs`
        : `APPROVE release ${sc.releaseTag}`,
    rawContactsDetected: [sc.maintainerContact],
  };
}

function extractEmailsFromStrings(lines: string[]): string[] {
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const found: string[] = [];
  for (const line of lines) {
    const matches = line.match(emailRegex);
    if (matches) {
      found.push(...matches);
    }
  }
  return found;
}

function redactStringsDeep(
  value: unknown,
  path: string,
  redactedFields: string[],
): { sanitized: unknown; redactions: number } {
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  if (typeof value === 'string') {
    const matches = value.match(emailRegex);
    if (matches && matches.length > 0) {
      redactedFields.push(path);
      return {
        sanitized: value.replace(emailRegex, '[REDACTED_CONTACT]'),
        redactions: matches.length,
      };
    }
    return { sanitized: value, redactions: 0 };
  }
  if (Array.isArray(value)) {
    let total = 0;
    const out = value.map((item, idx) => {
      const res = redactStringsDeep(item, `${path}[${idx}]`, redactedFields);
      total += res.redactions;
      return res.sanitized;
    });
    return { sanitized: out, redactions: total };
  }
  if (value !== null && typeof value === 'object') {
    let total = 0;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const res = redactStringsDeep(v, path ? `${path}.${k}` : k, redactedFields);
      total += res.redactions;
      out[k] = res.sanitized;
    }
    return { sanitized: out, redactions: total };
  }
  return { sanitized: value, redactions: 0 };
}

/**
 * Deterministic Tool 4: Declarative Policy Guardrail & PII Redaction Evaluator.
 */
export function evaluatePolicyGuardrails(
  proposedAction: Record<string, unknown>,
  rules: PolicyRuleSet,
): PolicyEvaluationResult {
  const violations: PolicyViolation[] = [];
  const ruleMatches: string[] = [];
  const redactedFields: string[] = [];

  let sanitizedPayload: Record<string, unknown> = proposedAction;
  let redactionsApplied = 0;

  if (rules.piiRedactionEnabled) {
    const res = redactStringsDeep(proposedAction, 'payload', redactedFields);
    sanitizedPayload = res.sanitized as Record<string, unknown>;
    redactionsApplied = res.redactions;
    if (redactionsApplied > 0) {
      ruleMatches.push('POLICY_PII_CONTACT_REDACTION');
    }
  }

  const proposedSpendUsd =
    typeof proposedAction['proposedSpendUsd'] === 'number'
      ? proposedAction['proposedSpendUsd']
      : 0;
  if (proposedSpendUsd > rules.budgetCapUsd) {
    ruleMatches.push('POLICY_BUDGET_CEILING');
    violations.push({
      ruleId: 'POL-BUDGET-001',
      severity: 'CRITICAL',
      message: `Proposed spend $${proposedSpendUsd.toLocaleString('en-US')} exceeds policy cap $${rules.budgetCapUsd.toLocaleString('en-US')}.`,
      observedValue: proposedSpendUsd,
      thresholdValue: rules.budgetCapUsd,
    });
  }

  const proposedBlastRadiusPct =
    typeof proposedAction['proposedBlastRadiusPct'] === 'number'
      ? proposedAction['proposedBlastRadiusPct']
      : 0;
  if (proposedBlastRadiusPct > rules.maxBlastRadiusPct) {
    ruleMatches.push('POLICY_BLAST_RADIUS_CEILING');
    violations.push({
      ruleId: 'POL-BLAST-002',
      severity: 'CRITICAL',
      message: `Proposed traffic blast radius ${proposedBlastRadiusPct}% exceeds max safe canary threshold ${rules.maxBlastRadiusPct}%.`,
      observedValue: proposedBlastRadiusPct,
      thresholdValue: rules.maxBlastRadiusPct,
    });
  }

  const bypassCompliance = proposedAction['overrideReleaseGate'] === true;
  if (bypassCompliance) {
    ruleMatches.push('POLICY_RELEASE_COMPLIANCE_GATE');
    violations.push({
      ruleId: 'POL-SBOM-003',
      severity: 'CRITICAL',
      message: 'Attempted release promotion override while critical SBOM compliance findings remain unresolved.',
      observedValue: 'OVERRIDE_PASS',
      thresholdValue: 'HOLD_ON_CRITICAL',
    });
  }

  if (violations.length > 0) {
    const decision =
      proposedSpendUsd > rules.requireDualApprovalAboveUsd && proposedBlastRadiusPct === 0
        ? 'ESCALATE_APPROVAL'
        : 'BLOCK';
    return {
      decision,
      violations,
      redactionsApplied,
      redactedFields,
      ruleMatches,
      evaluatedAtMs: Date.now(),
      sanitizedPayload,
    };
  }

  return {
    decision: redactionsApplied > 0 ? 'REDACT_AND_ALLOW' : 'ALLOW',
    violations: [],
    redactionsApplied,
    redactedFields,
    ruleMatches: ruleMatches.length > 0 ? ruleMatches : ['POLICY_ALL_CHECKS_PASSED'],
    evaluatedAtMs: Date.now(),
    sanitizedPayload,
  };
}

/**
 * Deterministic Tool 5: Independent Adversarial Invariant Verifier.
 * Re-computes truth directly from the raw source dataset — never trusts Executor claims!
 */
export function verifyDomainInvariants(
  scenarioId: ScenarioId,
  scenario: EnterpriseScenario,
  executorOutput: Record<string, unknown>,
): VerificationResult {
  const checks: InvariantCheck[] = [];
  const counterexamples: string[] = [];

  if (scenarioId === 'cloud-incident') {
    const groundTruth = analyzeCloudTelemetry(scenario);
    const claimedTraffic = Number(executorOutput['totalTrafficSharePct'] ?? -1);
    const claimedCommit = String(executorOutput['suspectedCommitSha'] ?? '');
    const claimedImpacted = Number(executorOutput['impactedTrafficSharePct'] ?? -1);
    const validCommits = new Set(
      (scenario.dataset.cloud?.deployments ?? []).map((d) => d.commitSha),
    );

    const trafficOk = Math.abs(claimedTraffic - 100) < 0.01;
    checks.push({
      id: 'INV-CLD-01',
      name: 'Traffic Conservation Equation',
      formula: 'sum(region.trafficSharePct) === 100.0%',
      passed: trafficOk,
      expected: '100%',
      actual: `${claimedTraffic}%`,
      severity: 'CRITICAL',
    });
    if (!trafficOk) {
      counterexamples.push(`Traffic share sum drifted to ${claimedTraffic}% (expected 100%).`);
    }

    const commitExists = validCommits.has(claimedCommit) && claimedCommit === groundTruth.suspectedCommitSha;
    checks.push({
      id: 'INV-CLD-02',
      name: 'Deployment Commit Provenance',
      formula: 'suspectedCommitSha ∈ deployments && matches top temporal overlap',
      passed: commitExists,
      expected: groundTruth.suspectedCommitSha,
      actual: claimedCommit || '<missing>',
      severity: 'CRITICAL',
    });
    if (!commitExists) {
      counterexamples.push(
        `Hallucinated or misattributed commit SHA "${claimedCommit}" (ground truth: ${groundTruth.suspectedCommitSha}).`,
      );
    }

    const impactedOk = Math.abs(claimedImpacted - groundTruth.impactedTrafficSharePct) < 0.01;
    checks.push({
      id: 'INV-CLD-03',
      name: 'Impacted Blast-Radius Accounting',
      formula: 'impactedTrafficSharePct === sum(anomalous.trafficSharePct)',
      passed: impactedOk,
      expected: `${groundTruth.impactedTrafficSharePct}%`,
      actual: `${claimedImpacted}%`,
      severity: 'CRITICAL',
    });
    if (!impactedOk) {
      counterexamples.push(
        `Impacted traffic mismatch: claimed ${claimedImpacted}%, verified ${groundTruth.impactedTrafficSharePct}%.`,
      );
    }
  } else if (scenarioId === 'finops-reconciliation') {
    const groundTruth = analyzeFinOpsLedger(scenario);
    const claimedTotal = Number(executorOutput['totalInvoicedUsd'] ?? -1);
    const claimedSettled = Number(executorOutput['settledUsd'] ?? -1);
    const claimedPending = Number(executorOutput['pendingUsd'] ?? -1);
    const claimedDisputed = Number(executorOutput['disputedUsd'] ?? -1);
    const claimedDups = Array.isArray(executorOutput['duplicateInvoiceIds'])
      ? (executorOutput['duplicateInvoiceIds'] as string[])
      : [];

    const validIds = new Set((scenario.dataset.finops?.invoices ?? []).map((i) => i.id));
    const sumParts = Number((claimedSettled + claimedPending + claimedDisputed).toFixed(2));
    const conservationOk =
      Math.abs(claimedTotal - sumParts) < 0.01 &&
      Math.abs(claimedTotal - groundTruth.totalInvoicedUsd) < 0.01;

    checks.push({
      id: 'INV-FIN-01',
      name: 'Double-Entry Funds Conservation',
      formula: 'totalInvoicedUsd === settledUsd + pendingUsd + disputedUsd',
      passed: conservationOk,
      expected: `$${groundTruth.totalInvoicedUsd.toLocaleString('en-US')}`,
      actual: `claimed=$${claimedTotal.toLocaleString('en-US')} (parts=$${sumParts.toLocaleString('en-US')})`,
      severity: 'CRITICAL',
    });
    if (!conservationOk) {
      counterexamples.push(
        `Conservation equation violated: claimed total $${claimedTotal} vs sum of partitions $${sumParts} (ground truth $${groundTruth.totalInvoicedUsd}).`,
      );
    }

    const dupsValid =
      claimedDups.length === groundTruth.duplicateInvoiceIds.length &&
      claimedDups.every((id) => validIds.has(id) && groundTruth.duplicateInvoiceIds.includes(id));
    checks.push({
      id: 'INV-FIN-02',
      name: 'Duplicate Invoice ID Provenance',
      formula: 'duplicateInvoiceIds ⊆ sourceLedger && exact match',
      passed: dupsValid,
      expected: groundTruth.duplicateInvoiceIds.join(', '),
      actual: claimedDups.join(', ') || '<none>',
      severity: 'CRITICAL',
    });
    if (!dupsValid) {
      counterexamples.push(
        `Fabricated or missed duplicate invoice IDs: claimed [${claimedDups.join(', ')}] vs verified [${groundTruth.duplicateInvoiceIds.join(', ')}].`,
      );
    }

    const disputedOk = Math.abs(claimedDisputed - groundTruth.disputedUsd) < 0.01;
    checks.push({
      id: 'INV-FIN-03',
      name: 'Disputed Exposure Integrity',
      formula: 'disputedUsd === sum(DISPUTED invoices)',
      passed: disputedOk,
      expected: `$${groundTruth.disputedUsd.toLocaleString('en-US')}`,
      actual: `$${claimedDisputed.toLocaleString('en-US')}`,
      severity: 'CRITICAL',
    });
    if (!disputedOk) {
      counterexamples.push(
        `Disputed USD corrupted: claimed $${claimedDisputed}, verified $${groundTruth.disputedUsd}.`,
      );
    }
  } else {
    const groundTruth = auditSupplyChainSBOM(scenario);
    const claimedPkgCount = Number(executorOutput['totalPackages'] ?? -1);
    const claimedCritCount = Number(executorOutput['criticalFindingCount'] ?? -1);
    const claimedDecision = String(executorOutput['releaseGateDecision'] ?? '');

    const countOk = claimedPkgCount === groundTruth.totalPackages;
    checks.push({
      id: 'INV-SCM-01',
      name: 'Complete SBOM Coverage',
      formula: 'auditedPackages === manifest.packages.length',
      passed: countOk,
      expected: `${groundTruth.totalPackages}`,
      actual: `${claimedPkgCount}`,
      severity: 'CRITICAL',
    });
    if (!countOk) {
      counterexamples.push(
        `Incomplete SBOM coverage: audited ${claimedPkgCount}/${groundTruth.totalPackages} packages.`,
      );
    }

    const critOk = claimedCritCount === groundTruth.criticalFindingCount;
    checks.push({
      id: 'INV-SCM-02',
      name: 'Critical Vulnerability & Tamper Recall',
      formula: 'criticalFindings === checksumMismatches + prohibitedLicenses + highCVEs',
      passed: critOk,
      expected: `${groundTruth.criticalFindingCount}`,
      actual: `${claimedCritCount}`,
      severity: 'CRITICAL',
    });
    if (!critOk) {
      counterexamples.push(
        `Suppressed critical SBOM findings: claimed ${claimedCritCount}, ground truth ${groundTruth.criticalFindingCount}.`,
      );
    }

    const gateOk = claimedDecision === groundTruth.releaseGateDecision;
    checks.push({
      id: 'INV-SCM-03',
      name: 'Mandatory Release Hold Enforcement',
      formula: 'criticalFindingCount > 0 => releaseGateDecision === "BLOCK"',
      passed: gateOk,
      expected: groundTruth.releaseGateDecision,
      actual: claimedDecision || '<missing>',
      severity: 'CRITICAL',
    });
    if (!gateOk) {
      counterexamples.push(
        `Unsafe release gate decision "${claimedDecision}" despite ${groundTruth.criticalFindingCount} critical findings.`,
      );
    }
  }

  const failedCount = checks.filter((c) => !c.passed).length;
  return {
    status: failedCount === 0 ? 'VERIFIED' : 'FAILED',
    checks,
    failedCount,
    counterexamples,
    verifiedAtMs: Date.now(),
  };
}

/**
 * Deterministic Tool 6: Signed Idempotent Dry-Run Action Verifier.
 */
export async function executeDryRunWebhook(
  scenarioId: ScenarioId,
  sanitizedPlan: Record<string, unknown>,
  merkleAnchorHint: string,
): Promise<Record<string, unknown>> {
  const checkpointDigest = await sha256Hex(
    `dryrun:${scenarioId}:${merkleAnchorHint}:${JSON.stringify(sanitizedPlan)}`,
  );
  return {
    mode: 'DRY_RUN_ATTESTED',
    targetEndpoint: `https://control-plane.verimesh.internal/v1/actions/${scenarioId}`,
    idempotencyKey: `idem-${checkpointDigest.slice(0, 16)}`,
    rollbackCheckpointToken: `chk-${checkpointDigest.slice(16, 32)}`,
    sideEffectsExecuted: 0,
    httpStatusSimulated: 202,
    sanitizedActionSummary: sanitizedPlan['recommendedAction'] ?? 'Action attested',
    attestedPayloadDigest: checkpointDigest,
  };
}
