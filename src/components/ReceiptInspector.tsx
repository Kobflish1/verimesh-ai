import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  Fingerprint,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  formatShortHash,
  generateMerkleProof,
  verifyMerkleProof,
} from '../runtime/receiptLedger';
import type {
  AttestedReceipt,
  ChainVerificationReport,
  EnterpriseScenario,
  MerkleProof,
  NodeRuntimeState,
} from '../runtime/types';

type InspectorTab = 'ledger' | 'node' | 'dataset';

interface ReceiptInspectorProps {
  scenario: EnterpriseScenario;
  receipts: AttestedReceipt[];
  verification: ChainVerificationReport | null;
  isTampered: boolean;
  selectedNode: NodeRuntimeState | null;
  onSimulateTamper: () => void;
  onRestoreChain: () => void;
  onExportBundle: () => void;
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
}

export function ReceiptInspector({
  scenario,
  receipts,
  verification,
  isTampered,
  selectedNode,
  onSimulateTamper,
  onRestoreChain,
  onExportBundle,
  activeTab,
  onChangeTab,
}: ReceiptInspectorProps) {
  const [selectedReceiptIdx, setSelectedReceiptIdx] = useState<number>(0);
  const [merkleProof, setMerkleProof] = useState<MerkleProof | null>(null);
  const [proofVerified, setProofVerified] = useState<boolean>(false);

  useEffect(() => {
    if (receipts.length === 0) {
      setMerkleProof(null);
      setProofVerified(false);
      return;
    }
    const clampedIdx = Math.min(selectedReceiptIdx, receipts.length - 1);
    let cancelled = false;
    const hashes = receipts.map((r) => r.receiptHash);
    void generateMerkleProof(hashes, clampedIdx).then(async (proof) => {
      if (cancelled || !proof) return;
      const ok = await verifyMerkleProof(proof);
      if (!cancelled) {
        setMerkleProof(proof);
        setProofVerified(ok);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [receipts, selectedReceiptIdx]);

  const selectedReceipt =
    receipts[Math.min(selectedReceiptIdx, Math.max(0, receipts.length - 1))] ?? null;

  return (
    <div className="panel">
      <div className="tab-bar">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'ledger' ? 'active' : ''}`}
          onClick={() => onChangeTab('ledger')}
        >
          <Fingerprint size={13} />
          <span>Receipts ({receipts.length})</span>
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'node' ? 'active' : ''}`}
          onClick={() => onChangeTab('node')}
        >
          <FileCode2 size={13} />
          <span>Node Audit</span>
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'dataset' ? 'active' : ''}`}
          onClick={() => onChangeTab('dataset')}
        >
          <Database size={13} />
          <span>Dataset</span>
        </button>
      </div>

      {activeTab === 'ledger' && (
        <div className="panel-body">
          {/* Live Cryptographic Integrity Banner */}
          {verification && (
            <div className={`alert-box ${verification.valid ? 'valid' : 'invalid'}`}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  fontWeight: 700,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {verification.valid ? (
                    <ShieldCheck size={14} />
                  ) : (
                    <ShieldAlert size={14} />
                  )}
                  {verification.valid
                    ? 'SHA-256 HASH CHAIN + MERKLE ROOT VERIFIED'
                    : `TAMPER DETECTED AT RECEIPT #${verification.failureIndex}`}
                </span>
              </div>
              <div>{verification.summary}</div>
              <div className="mono" style={{ fontSize: 10.5, opacity: 0.9 }}>
                MERKLE: {formatShortHash(verification.merkleRoot, 16, 10)}
              </div>
              {!verification.valid && verification.expectedHash && (
                <div className="mono" style={{ fontSize: 10, marginTop: 2 }}>
                  <div>ATTESTED: {formatShortHash(verification.expectedHash, 14, 10)}</div>
                  <div>COMPUTED: {formatShortHash(verification.actualHash ?? '', 14, 10)}</div>
                </div>
              )}
            </div>
          )}

          {/* Tamper Demo & Export Buttons */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {!isTampered ? (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={onSimulateTamper}
                disabled={receipts.length < 2}
                style={{ flex: 1, justifyContent: 'center' }}
              >
                <AlertTriangle size={12} />
                <span>Tamper Step #2 (Test Verifier)</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-amber btn-sm"
                onClick={onRestoreChain}
                style={{ flex: 1, justifyContent: 'center' }}
              >
                <RotateCcw size={12} />
                <span>Restore Attested Chain</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={onExportBundle}
              disabled={receipts.length === 0}
              title="Download signed JSON audit bundle"
            >
              <Download size={12} />
              <span>Export JSON</span>
            </button>
          </div>

          {/* Hash-Chained Receipt List */}
          <div className="receipt-list">
            {receipts.map((r) => {
              const isSelected = selectedReceipt?.index === r.index;
              const isCorrupt =
                verification !== null &&
                !verification.valid &&
                verification.failureIndex === r.index;

              return (
                <div
                  key={`${r.runId}-${r.index}`}
                  className={`receipt-card ${isSelected ? 'selected' : ''} ${
                    isCorrupt ? 'tampered' : ''
                  }`}
                  onClick={() => setSelectedReceiptIdx(r.index)}
                >
                  <div className="receipt-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        #{r.index}
                      </span>
                      <span className="badge badge-cyan">{r.agentRole}</span>
                      <span style={{ fontSize: 11, fontWeight: 600 }}>{r.nodeId}</span>
                    </div>
                    <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                      {r.latencyMs}ms
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 4,
                      marginBottom: 4,
                      fontSize: 10.5,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span
                      className="mono"
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        minWidth: 0,
                      }}
                      title={r.actionType}
                    >
                      {r.actionType}
                    </span>
                    <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                      {r.policyVerdict !== 'N/A' && (
                        <span
                          className={`badge ${
                            r.policyVerdict === 'BLOCK' ||
                            r.policyVerdict === 'ESCALATE_APPROVAL'
                              ? 'badge-crimson'
                              : 'badge-emerald'
                          }`}
                        >
                          {r.policyVerdict === 'ESCALATE_APPROVAL' ? 'ESCALATE' : r.policyVerdict}
                        </span>
                      )}
                      {r.verifierStatus !== 'N/A' && (
                        <span
                          className={`badge ${
                            r.verifierStatus === 'FAILED'
                              ? 'badge-crimson'
                              : r.verifierStatus === 'RECOVERED_VERIFIED'
                                ? 'badge-amber'
                                : 'badge-emerald'
                          }`}
                        >
                          {r.verifierStatus === 'RECOVERED_VERIFIED'
                            ? 'RECOVERED'
                            : r.verifierStatus}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="hash-line">
                    <span>PREV: {formatShortHash(r.prevHash, 8, 5)}</span>
                    <span className="hash-val">
                      HASH: {formatShortHash(r.receiptHash, 8, 5)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected Receipt Merkle Inclusion Proof */}
          {merkleProof && selectedReceipt && (
            <div className="invariant-item">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 4,
                }}
              >
                <span
                  className="mono"
                  style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' }}
                >
                  MERKLE INCLUSION PROOF · LEAF #{selectedReceipt.index}
                </span>
                <span
                  className={`badge ${
                    proofVerified && verification?.valid
                      ? 'badge-emerald'
                      : 'badge-crimson'
                  }`}
                >
                  {proofVerified && verification?.valid ? 'PROOF VALID' : 'CHAIN INVALID'}
                </span>
              </div>
              <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                <div>Payload SHA-256: {formatShortHash(selectedReceipt.payloadHash, 14, 10)}</div>
                <div>Receipt SHA-256: {formatShortHash(selectedReceipt.receiptHash, 14, 10)}</div>
                <div>Path Depth: {merkleProof.steps.length} sibling hashes</div>
                {merkleProof.steps.map((st, idx) => (
                  <div key={idx} style={{ color: 'var(--text-muted)' }}>
                    [{idx}] {st.position.toUpperCase().padEnd(5, ' ')} ⊕{' '}
                    {formatShortHash(st.siblingHash, 12, 8)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'node' && (
        <div className="panel-body">
          {!selectedNode ? (
            <div style={{ color: 'var(--text-muted)', padding: 12 }}>
              Select a node in the DAG canvas to inspect inputs, outputs, invariant checks, and recovery playbooks.
            </div>
          ) : (
            <>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 8,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {selectedNode.spec.label}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {selectedNode.spec.description}
                  </div>
                </div>
                <span
                  className={`badge ${
                    selectedNode.status === 'completed'
                      ? 'badge-emerald'
                      : selectedNode.status === 'recovered'
                        ? 'badge-amber'
                        : selectedNode.status === 'blocked' ||
                            selectedNode.status === 'quarantined'
                          ? 'badge-crimson'
                          : 'badge-cyan'
                  }`}
                >
                  {selectedNode.status}
                </span>
              </div>

              <div className="kpi-grid">
                <div className="kpi-cell">
                  <div className="kpi-label">Attempts / Circuit</div>
                  <div className="kpi-value" style={{ fontSize: 12.5 }}>
                    {selectedNode.attempts} · {selectedNode.circuitState}
                  </div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">Latency / Cost</div>
                  <div className="kpi-value" style={{ fontSize: 12.5 }}>
                    {selectedNode.latencyMs}ms · ${selectedNode.costUsd.toFixed(4)}
                  </div>
                </div>
              </div>

              {/* Adversarial Verifier Invariant Checks */}
              {selectedNode.verificationResult && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="field-label">Adversarial Invariant Checks</div>
                  {selectedNode.verificationResult.checks.map((chk) => (
                    <div key={chk.id} className="invariant-item">
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span style={{ fontWeight: 600, fontSize: 11.5 }}>
                          {chk.id} · {chk.name}
                        </span>
                        <span
                          className={`badge ${
                            chk.passed ? 'badge-emerald' : 'badge-crimson'
                          }`}
                        >
                          {chk.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--accent-cyan)' }}>
                        {chk.formula}
                      </div>
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        Expected: {chk.expected} | Actual: {chk.actual}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Policy Violations & PII Redactions */}
              {selectedNode.policyResult && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="field-label">Policy Governor Verdict</div>
                  <div
                    className={`alert-box ${
                      selectedNode.policyResult.violations.length > 0 ? 'invalid' : 'valid'
                    }`}
                  >
                    <div style={{ fontWeight: 700 }}>
                      Decision: {selectedNode.policyResult.decision} · PII Redactions:{' '}
                      {selectedNode.policyResult.redactionsApplied}
                    </div>
                    {selectedNode.policyResult.violations.map((v) => (
                      <div key={v.ruleId}>
                        [{v.ruleId}] {v.message}
                      </div>
                    ))}
                    {selectedNode.policyResult.redactedFields.length > 0 && (
                      <div className="mono" style={{ fontSize: 10.5 }}>
                        Redacted: {selectedNode.policyResult.redactedFields.slice(0, 4).join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Supervisor / Circuit Recovery Events */}
              {selectedNode.recoveryEvents.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="field-label">Autonomous Recovery Playbooks</div>
                  {selectedNode.recoveryEvents.map((ev, i) => (
                    <div key={i} className="alert-box amber">
                      <div style={{ fontWeight: 700 }} className="mono">
                        {ev.strategy}
                      </div>
                      <div>{ev.details}</div>
                      <div style={{ fontSize: 10.5, opacity: 0.85 }}>
                        Trigger: {ev.triggerReason}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Quarantined Tainted Output Warning */}
              {selectedNode.quarantinedOutput && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div className="field-label" style={{ color: '#fda4af' }}>
                    Quarantined Tainted Output (Caught by Verifier)
                  </div>
                  <pre className="json-block" style={{ borderColor: 'rgba(244,63,94,0.5)' }}>
                    {JSON.stringify(selectedNode.quarantinedOutput, null, 2)}
                  </pre>
                </div>
              )}

              {/* Clean / Active Output Payload */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div className="field-label">Attested Output Payload</div>
                <pre className="json-block">
                  {JSON.stringify(selectedNode.outputSnapshot ?? {}, null, 2)}
                </pre>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'dataset' && (
        <div className="panel-body">
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            Real structured enterprise dataset computed deterministically by VeriMesh tools (zero mocked text):
          </div>

          {scenario.dataset.cloud && (
            <div className="data-table-wrap">
              <table className="data-table mono">
                <thead>
                  <tr>
                    <th>Region</th>
                    <th>Base p99</th>
                    <th>Obs p99</th>
                    <th>5xx %</th>
                    <th>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {scenario.dataset.cloud.metrics.map((m) => (
                    <tr
                      key={m.region}
                      className={m.observedErrPct > 1 ? 'row-alert' : undefined}
                    >
                      <td>{m.region}</td>
                      <td>{m.baselineP99Ms}ms</td>
                      <td>{m.observedP99Ms}ms</td>
                      <td>{m.observedErrPct}%</td>
                      <td>{m.trafficSharePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {scenario.dataset.finops && (
            <div className="data-table-wrap">
              <table className="data-table mono">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Vendor</th>
                    <th>Amt USD</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {scenario.dataset.finops.invoices.map((inv) => (
                    <tr
                      key={inv.id}
                      className={inv.status === 'DISPUTED' ? 'row-alert' : undefined}
                    >
                      <td>{inv.id}</td>
                      <td>{inv.vendor.split(' ')[0]}</td>
                      <td>${inv.amountUsd.toLocaleString('en-US')}</td>
                      <td>{inv.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {scenario.dataset.supplyChain && (
            <div className="data-table-wrap">
              <table className="data-table mono">
                <thead>
                  <tr>
                    <th>Package</th>
                    <th>License</th>
                    <th>CVSS</th>
                    <th>SHA Match</th>
                  </tr>
                </thead>
                <tbody>
                  {scenario.dataset.supplyChain.packages.map((pkg) => {
                    const hashOk = pkg.manifestSha256 === pkg.observedSha256;
                    const alert =
                      !hashOk ||
                      pkg.cvssScore >= 7 ||
                      scenario.policyRules.prohibitedLicenses.includes(pkg.license);
                    return (
                      <tr key={pkg.name} className={alert ? 'row-alert' : undefined}>
                        <td>{pkg.name}</td>
                        <td>{pkg.license}</td>
                        <td>{pkg.cvssScore.toFixed(1)}</td>
                        <td>{hashOk ? 'OK' : 'TAMPER'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="field-label">Enforced Mathematical Invariants</div>
            {scenario.expectedInvariants.map((inv, idx) => (
              <div
                key={idx}
                className="invariant-item"
                style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}
              >
                <CheckCircle2 size={13} color="#10b981" style={{ flexShrink: 0 }} />
                <span style={{ fontSize: 11.5 }}>{inv}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
