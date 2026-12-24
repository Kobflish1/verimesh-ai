import {
  Activity,
  Flame,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Zap,
} from 'lucide-react';
import type {
  EnterpriseScenario,
  FaultInjectionConfig,
  RunSummaryMetrics,
} from '../runtime/types';

interface FaultConsoleProps {
  scenario: EnterpriseScenario;
  faults: FaultInjectionConfig;
  metrics: RunSummaryMetrics | null;
  isRunning: boolean;
  onToggleFault: (key: keyof FaultInjectionConfig) => void;
  onRunChaosSuite: () => void;
  onClearFaults: () => void;
}

export function FaultConsole({
  scenario,
  faults,
  metrics,
  isRunning,
  onToggleFault,
  onRunChaosSuite,
  onClearFaults,
}: FaultConsoleProps) {
  const armedCount = Number(faults.toolTimeout) + Number(faults.corruptedOutput) + Number(faults.policyBudgetBreach);

  return (
    <div className="rail-stack">
      {/* Chaos & Adversarial Fault-Injection Console */}
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <Flame size={13} color="#f43f5e" />
            <span>Adversarial Fault Injection</span>
          </div>
          <span className={`badge ${armedCount > 0 ? 'badge-crimson' : 'badge-neutral'}`}>
            {armedCount}/3 ARMED
          </span>
        </div>

        <div className="panel-body">
          <button
            type="button"
            className={`fault-toggle ${faults.toolTimeout ? 'armed' : ''}`}
            onClick={() => onToggleFault('toolTimeout')}
            disabled={isRunning}
          >
            <div>
              <div className="fault-toggle-title">
                <span>Tool Timeout &amp; 429 Rate Limit</span>
              </div>
              <div className="fault-toggle-desc">
                Trips circuit breaker on Wave 1; triggers exponential backoff + fallback worker.
              </div>
            </div>
            <div className={`switch-track ${faults.toolTimeout ? 'on' : ''}`}>
              <div className="switch-thumb" />
            </div>
          </button>

          <button
            type="button"
            className={`fault-toggle ${faults.corruptedOutput ? 'armed' : ''}`}
            onClick={() => onToggleFault('corruptedOutput')}
            disabled={isRunning}
          >
            <div>
              <div className="fault-toggle-title">
                <span>Corrupted Output / Hallucination</span>
              </div>
              <div className="fault-toggle-desc">
                Injects fabricated IDs &amp; broken math; AdversarialVerifier quarantines &amp; Supervisor re-runs clean quorum.
              </div>
            </div>
            <div className={`switch-track ${faults.corruptedOutput ? 'on' : ''}`}>
              <div className="switch-thumb" />
            </div>
          </button>

          <button
            type="button"
            className={`fault-toggle ${faults.policyBudgetBreach ? 'armed' : ''}`}
            onClick={() => onToggleFault('policyBudgetBreach')}
            disabled={isRunning}
          >
            <div>
              <div className="fault-toggle-title">
                <span>Policy Cap / Blast-Radius Breach</span>
              </div>
              <div className="fault-toggle-desc">
                Attempts over-cap spend or 100% rollback; PolicyGovernor blocks pre-execution &amp; Supervisor scopes down.
              </div>
            </div>
            <div className={`switch-track ${faults.policyBudgetBreach ? 'on' : ''}`}>
              <div className="switch-thumb" />
            </div>
          </button>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={onRunChaosSuite}
              disabled={isRunning}
            >
              <Zap size={12} />
              <span>Inject All 3 &amp; Run</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onClearFaults}
              disabled={isRunning || armedCount === 0}
            >
              Clear
            </button>
          </div>
        </div>
      </div>

      {/* Live Mission Telemetry KPIs */}
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <Activity size={13} color="#22d3ee" />
            <span>Runtime Telemetry</span>
          </div>
          <span className="badge badge-cyan">5 AGENTS</span>
        </div>

        <div className="panel-body">
          <div className="kpi-grid">
            <div className="kpi-cell">
              <div className="kpi-label">Faults Recovered</div>
              <div
                className={`kpi-value ${
                  (metrics?.faultsRecovered ?? 0) > 0 ? 'amber' : 'emerald'
                }`}
              >
                {metrics?.faultsRecovered ?? 0}/{metrics?.faultsInjected ?? 0}
              </div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Policy Blocks</div>
              <div
                className={`kpi-value ${
                  (metrics?.policyBlocks ?? 0) > 0 ? 'crimson' : 'emerald'
                }`}
              >
                {metrics?.policyBlocks ?? 0}
              </div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">PII Redactions</div>
              <div className="kpi-value cyan">{metrics?.piiRedactions ?? 0}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Attested Receipts</div>
              <div className="kpi-value emerald">{metrics?.receiptCount ?? 0}</div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">Run Cost (USD)</div>
              <div className="kpi-value">
                ${(metrics?.totalCostUsd ?? 0).toFixed(4)}
              </div>
            </div>
            <div className="kpi-cell">
              <div className="kpi-label">End-to-End Latency</div>
              <div className="kpi-value">{metrics?.totalLatencyMs ?? 0}ms</div>
            </div>
          </div>
        </div>
      </div>

      {/* Active Policy Guardrails & Scenario Context */}
      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <Sliders size={13} color="#10b981" />
            <span>Policy Guardrail Envelope</span>
          </div>
          <ShieldCheck size={14} color="#10b981" />
        </div>
        <div className="panel-body">
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            {scenario.objective}
          </div>
          <div className="policy-kv-list">
            <div className="policy-kv">
              <span style={{ color: 'var(--text-muted)' }}>Budget Ceiling</span>
              <span className="mono" style={{ color: 'var(--accent-cyan)' }}>
                ${scenario.policyRules.budgetCapUsd.toLocaleString('en-US')}
              </span>
            </div>
            <div className="policy-kv">
              <span style={{ color: 'var(--text-muted)' }}>Max Blast Radius</span>
              <span className="mono" style={{ color: 'var(--accent-amber)' }}>
                {scenario.policyRules.maxBlastRadiusPct}%
              </span>
            </div>
            <div className="policy-kv">
              <span style={{ color: 'var(--text-muted)' }}>PII Contact Redaction</span>
              <span className="badge badge-emerald">ENFORCED</span>
            </div>
            <div className="policy-kv">
              <span style={{ color: 'var(--text-muted)' }}>CVSS Threshold</span>
              <span className="mono">&lt; {scenario.policyRules.maxAllowedCvss.toFixed(1)}</span>
            </div>
          </div>

          <div className="alert-box amber">
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
              <ShieldAlert size={13} />
              <span>Judge Quick-Test Tip</span>
            </div>
            <div>{scenario.recommendedFaultDemo}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
