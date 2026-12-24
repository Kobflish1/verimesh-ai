import { Cpu, KeyRound, Lock, X } from 'lucide-react';
import { DEFAULT_MODELS } from '../runtime/llmAdapter';
import type { BYOKConfig, LLMCallTelemetry, LLMProvider } from '../runtime/types';

interface ByokDrawerProps {
  open: boolean;
  config: BYOKConfig;
  lastTelemetry: LLMCallTelemetry | null;
  onChange: (next: BYOKConfig) => void;
  onClose: () => void;
}

export function ByokDrawer({
  open,
  config,
  lastTelemetry,
  onChange,
  onClose,
}: ByokDrawerProps) {
  if (!open) return null;

  const handleProviderChange = (provider: LLMProvider) => {
    if (provider === 'none') {
      onChange({ provider: 'none', apiKey: '', model: 'verimesh-deterministic-v1' });
      return;
    }
    onChange({
      ...config,
      provider,
      model: DEFAULT_MODELS[provider],
    });
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <div className="panel-title">
            <KeyRound size={14} color="#22d3ee" />
            <span>BYOK Live LLM Adapter</span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="Close BYOK drawer"
          >
            <X size={13} />
          </button>
        </div>

        <div className="panel-body" style={{ flex: 1, overflowY: 'auto' }}>
          <div className="alert-box valid">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <Lock size={13} />
              <span>Zero-Persistence Memory-Only Security</span>
            </div>
            <div>
              API keys remain strictly in React component RAM and are never written to{' '}
              <span className="mono">localStorage</span>, cookies, or disk. VeriMesh runs 100%
              deterministically with zero keys configured.
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="byok-provider">
              Reasoning Engine Mode
            </label>
            <select
              id="byok-provider"
              className="field-select"
              value={config.provider}
              onChange={(e) => handleProviderChange(e.target.value as LLMProvider)}
            >
              <option value="none">Zero-Key Deterministic Engine (Recommended)</option>
              <option value="openai">OpenAI Compatible REST API</option>
              <option value="anthropic">Anthropic Messages API</option>
              <option value="gemini">Google Gemini REST API</option>
            </select>
          </div>

          {config.provider !== 'none' && (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="byok-model">
                  Model Identifier
                </label>
                <input
                  id="byok-model"
                  className="field-input"
                  type="text"
                  value={config.model}
                  onChange={(e) => onChange({ ...config, model: e.target.value })}
                  placeholder="Model ID"
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="byok-key">
                  API Key (In-Memory Only)
                </label>
                <input
                  id="byok-key"
                  className="field-input"
                  type="password"
                  autoComplete="off"
                  value={config.apiKey}
                  onChange={(e) => onChange({ ...config, apiKey: e.target.value })}
                  placeholder="Enter key (never persisted)..."
                />
              </div>
            </>
          )}

          {lastTelemetry && (
            <div className="invariant-item">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 4,
                }}
              >
                <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Cpu size={12} color="#22d3ee" />
                  Last Planner Telemetry
                </span>
                <span
                  className={`badge ${
                    lastTelemetry.usedLiveApi ? 'badge-cyan' : 'badge-emerald'
                  }`}
                >
                  {lastTelemetry.usedLiveApi ? 'LIVE API' : 'DETERMINISTIC'}
                </span>
              </div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                <div>Provider: {lastTelemetry.provider}</div>
                <div>Model: {lastTelemetry.model}</div>
                <div>
                  Latency: {lastTelemetry.latencyMs}ms · Tokens: {lastTelemetry.tokensUsed}
                </div>
                {lastTelemetry.fallbackReason && (
                  <div style={{ color: 'var(--accent-amber)', marginTop: 4 }}>
                    Fallback: {lastTelemetry.fallbackReason}
                  </div>
                )}
              </div>
            </div>
          )}

          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Note: Regardless of LLM mode, every numerical ledger calculation, policy guardrail,
            invariant check, and SHA-256 Merkle receipt is verified deterministically in the
            local TypeScript runtime so hallucinations can never bypass verification.
          </div>
        </div>

        <div
          style={{
            padding: '10px 13px',
            borderTop: '1px solid var(--border-hairline)',
            display: 'flex',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => handleProviderChange('none')}
          >
            Reset to Zero-Key
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
            Apply &amp; Close
          </button>
        </div>
      </div>
    </div>
  );
}
