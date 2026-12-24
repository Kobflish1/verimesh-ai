import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { ByokDrawer } from './components/ByokDrawer';
import { DagCanvas } from './components/DagCanvas';
import { FaultConsole } from './components/FaultConsole';
import { ReceiptInspector } from './components/ReceiptInspector';
import { executeVeriMeshWorkflow } from './runtime/dagEngine';
import {
  formatShortHash,
  simulateReceiptTamper,
  verifyReceiptChain,
} from './runtime/receiptLedger';
import { getScenario, SCENARIO_LIST } from './runtime/scenarios';
import type {
  AttestedReceipt,
  BYOKConfig,
  ChainVerificationReport,
  EdgeRuntimeState,
  EngineEvent,
  FaultInjectionConfig,
  NodeRuntimeState,
  RunExecutionResult,
  ScenarioId,
  TimelineSnapshot,
} from './runtime/types';

export function App() {
  const [scenarioId, setScenarioId] = useState<ScenarioId>('cloud-incident');
  const [faults, setFaults] = useState<FaultInjectionConfig>({
    toolTimeout: false,
    corruptedOutput: false,
    policyBudgetBreach: false,
  });
  const [turboMode, setTurboMode] = useState<boolean>(false);
  const [byokOpen, setByokOpen] = useState<boolean>(false);
  const [byokConfig, setByokConfig] = useState<BYOKConfig>({
    provider: 'none',
    apiKey: '',
    model: 'verimesh-deterministic-v1',
  });

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [runResult, setRunResult] = useState<RunExecutionResult | null>(null);
  const [liveSnapshots, setLiveSnapshots] = useState<TimelineSnapshot[]>([]);
  const [liveReceipts, setLiveReceipts] = useState<AttestedReceipt[]>([]);
  const [eventLog, setEventLog] = useState<EngineEvent[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>('supervisor-recovery');
  const [inspectorTab, setInspectorTab] = useState<'ledger' | 'node' | 'dataset'>('ledger');

  // Time-travel replay state
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [isReplaying, setIsReplaying] = useState<boolean>(false);

  // Interactive ledger tamper simulation state
  const [tamperedReceipts, setTamperedReceipts] = useState<AttestedReceipt[] | null>(null);
  const [activeVerification, setActiveVerification] = useState<ChainVerificationReport | null>(
    null,
  );

  const runCounterRef = useRef<number>(0);
  const eventTickerRef = useRef<HTMLDivElement | null>(null);
  const scenario = useMemo(() => getScenario(scenarioId), [scenarioId]);

  const executeRun = useCallback(
    async (
      targetScenarioId: ScenarioId,
      targetFaults: FaultInjectionConfig,
      speedTurbo: boolean,
    ) => {
      const currentRunToken = ++runCounterRef.current;
      setIsRunning(true);
      setIsReplaying(false);
      setReplayIndex(null);
      setTamperedReceipts(null);
      setActiveVerification(null);
      setLiveSnapshots([]);
      setLiveReceipts([]);
      setEventLog([]);

      const result = await executeVeriMeshWorkflow({
        scenarioId: targetScenarioId,
        faults: targetFaults,
        byokConfig,
        stepDelayMs: speedTurbo ? 15 : 150,
        onEvent: (ev) => {
          if (runCounterRef.current !== currentRunToken) return;
          setEventLog((prev) => [...prev.slice(-30), ev]);
          if (ev.type === 'snapshot_captured' && ev.snapshot) {
            setLiveSnapshots((prev) => [...prev, ev.snapshot!]);
          }
          if (ev.type === 'receipt_appended' && ev.receipt) {
            setLiveReceipts((prev) => [...prev, ev.receipt!]);
          }
        },
      });

      if (runCounterRef.current !== currentRunToken) return;
      setRunResult(result);
      setLiveSnapshots(result.snapshots);
      setLiveReceipts(result.receipts);
      setActiveVerification(result.verification);
      setIsRunning(false);

      // Focus supervisor or verifier node automatically when faults were injected
      if (targetFaults.corruptedOutput || targetFaults.policyBudgetBreach) {
        setSelectedNodeId('supervisor-recovery');
      } else {
        setSelectedNodeId('exec-primary');
      }
    },
    [byokConfig],
  );

  // Auto-run initial deterministic showcase once on mount so judges see a live verified run immediately
  useEffect(() => {
    void executeRun('cloud-incident', {
      toolTimeout: false,
      corruptedOutput: false,
      policyBudgetBreach: false,
    }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-scroll runtime execution event ticker to latest entry
  useEffect(() => {
    const el = eventTickerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [eventLog.length]);

  // Time-travel playback timer
  useEffect(() => {
    if (!isReplaying) return;
    if (liveSnapshots.length <= 1) {
      setIsReplaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setReplayIndex((prev) => {
        const current = prev === null ? 0 : prev;
        if (current >= liveSnapshots.length - 1) {
          setIsReplaying(false);
          return null;
        }
        return current + 1;
      });
    }, 650);
    return () => window.clearInterval(timer);
  }, [isReplaying, liveSnapshots.length]);

  const handleScenarioSwitch = (nextId: ScenarioId) => {
    setScenarioId(nextId);
    void executeRun(nextId, faults, turboMode);
  };

  const handleToggleFault = (key: keyof FaultInjectionConfig) => {
    setFaults((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRunChaosSuite = () => {
    const allFaults: FaultInjectionConfig = {
      toolTimeout: true,
      corruptedOutput: true,
      policyBudgetBreach: true,
    };
    setFaults(allFaults);
    void executeRun(scenarioId, allFaults, turboMode);
  };

  const handleClearFaults = () => {
    const cleared: FaultInjectionConfig = {
      toolTimeout: false,
      corruptedOutput: false,
      policyBudgetBreach: false,
    };
    setFaults(cleared);
    void executeRun(scenarioId, cleared, turboMode);
  };

  const handleSimulateTamper = async () => {
    if (!runResult || runResult.receipts.length < 2) return;
    const targetIdx = Math.min(2, runResult.receipts.length - 1);
    const corrupted = simulateReceiptTamper(runResult.receipts, targetIdx);
    const report = await verifyReceiptChain(corrupted, runResult.verification.merkleRoot);
    setTamperedReceipts(corrupted);
    setActiveVerification(report);
    setInspectorTab('ledger');
  };

  const handleRestoreChain = async () => {
    if (!runResult) return;
    setTamperedReceipts(null);
    const report = await verifyReceiptChain(
      runResult.receipts,
      runResult.verification.merkleRoot,
    );
    setActiveVerification(report);
  };

  const handleExportBundle = () => {
    if (!runResult) return;
    const bundle = {
      schema: 'verimesh.attested-audit-bundle.v1',
      exportedAtIso: new Date().toISOString(),
      runId: runResult.runId,
      scenarioId: runResult.scenarioId,
      merkleRoot: activeVerification?.merkleRoot ?? runResult.verification.merkleRoot,
      chainVerified: activeVerification?.valid ?? runResult.verification.valid,
      tamperSimulationActive: tamperedReceipts !== null,
      metrics: runResult.metrics,
      receipts: tamperedReceipts ?? runResult.receipts,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `verimesh-audit-${runResult.runId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  // Resolve displayed DAG nodes/edges based on live snapshot vs time-travel replay index
  const displayedSnapshot =
    liveSnapshots.length > 0
      ? liveSnapshots[
          replayIndex !== null
            ? Math.min(replayIndex, liveSnapshots.length - 1)
            : liveSnapshots.length - 1
        ]
      : null;

  const displayedNodes: Record<string, NodeRuntimeState> =
    displayedSnapshot?.nodes ?? runResult?.nodes ?? {};
  const displayedEdges: Record<string, EdgeRuntimeState> =
    displayedSnapshot?.edges ?? runResult?.edges ?? {};

  const displayedReceipts = tamperedReceipts ?? liveReceipts;
  const selectedNode = selectedNodeId ? displayedNodes[selectedNodeId] ?? null : null;

  const handleSelectNode = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    setInspectorTab('node');
  };

  const handleToggleReplayPlay = () => {
    if (isReplaying) {
      setIsReplaying(false);
      return;
    }
    setReplayIndex(0);
    setIsReplaying(true);
  };

  return (
    <div className="app-shell">
      {/* Top Mission-Control Header */}
      <header className="top-bar">
        <div className="brand-cluster">
          <div className="brand-emblem">
            <Cpu size={17} />
          </div>
          <div className="brand-title-group">
            <div className="brand-name">
              <span>VERIMESH</span>
              <span className="brand-version">v1.0 · SHA-256 ATTESTED</span>
            </div>
            <div className="brand-sub">
              Cryptographically Verified Multi-Agent DAG Runtime
            </div>
          </div>
        </div>

        {/* 3 Concrete Enterprise Workflow Switchers */}
        <nav className="scenario-tabs" aria-label="Enterprise Workflows">
          {SCENARIO_LIST.map((sc) => (
            <button
              key={sc.id}
              type="button"
              className={`scenario-tab ${sc.id === scenarioId ? 'active' : ''}`}
              onClick={() => handleScenarioSwitch(sc.id)}
              disabled={isRunning}
            >
              <span>{sc.shortTitle}</span>
            </button>
          ))}
        </nav>

        <div className="controls-cluster">
          {/* Live Cryptographic Chain Pill */}
          {isRunning ? (
            <span className="chain-pill running">
              <Zap size={12} />
              <span>EXECUTING DAG…</span>
            </span>
          ) : activeVerification ? (
            <span
              className={`chain-pill ${activeVerification.valid ? 'valid' : 'invalid'}`}
              title={activeVerification.summary}
            >
              {activeVerification.valid ? (
                <ShieldCheck size={13} />
              ) : (
                <ShieldAlert size={13} />
              )}
              <span>
                {activeVerification.valid
                  ? `CHAIN VERIFIED · ${displayedReceipts.length}/${displayedReceipts.length}`
                  : `TAMPER @ #${activeVerification.failureIndex}`}
              </span>
            </span>
          ) : null}

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setTurboMode((v) => !v)}
            title="Toggle execution animation speed"
          >
            <span>{turboMode ? 'Speed: Turbo' : 'Speed: Live 1x'}</span>
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setByokOpen(true)}
          >
            <KeyRound size={12} color="#22d3ee" />
            <span>
              {byokConfig.provider === 'none'
                ? 'Zero-Key Mode'
                : `BYOK: ${byokConfig.provider.toUpperCase()}`}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void executeRun(scenarioId, faults, turboMode)}
            disabled={isRunning}
          >
            <Play size={13} />
            <span>{isRunning ? 'Running…' : 'Execute Workflow'}</span>
          </button>
        </div>
      </header>

      {/* Main 3-Column Instrument Grid */}
      <main className="workspace-grid">
        {/* Left Rail: Chaos Injection + Telemetry + Policy Envelope */}
        <aside>
          <FaultConsole
            scenario={scenario}
            faults={faults}
            metrics={runResult?.metrics ?? null}
            isRunning={isRunning}
            onToggleFault={handleToggleFault}
            onRunChaosSuite={handleRunChaosSuite}
            onClearFaults={handleClearFaults}
          />
        </aside>

        {/* Center Stage: Live SVG Execution DAG + Time-Travel Replay + Outcome + Event Stream */}
        <section className="rail-stack">
          <DagCanvas
            nodes={displayedNodes}
            edges={displayedEdges}
            selectedNodeId={selectedNodeId}
            onSelectNode={handleSelectNode}
            snapshots={liveSnapshots}
            replayIndex={replayIndex}
            isReplaying={isReplaying}
            onScrubReplay={(idx) => {
              setIsReplaying(false);
              setReplayIndex(idx);
            }}
            onToggleReplayPlay={handleToggleReplayPlay}
          />

          {/* Verified Execution Outcome Banner */}
          <div className="outcome-banner">
            <div className="outcome-headline">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <CheckCircle2 size={15} color="#10b981" />
                <span style={{ fontWeight: 700, fontSize: 12.5 }}>
                  {scenario.title}
                </span>
                <span className="badge badge-neutral">{scenario.category}</span>
              </div>
              {runResult && (
                <span className="mono" style={{ fontSize: 11, color: 'var(--accent-cyan)' }}>
                  ROOT {formatShortHash(runResult.verification.merkleRoot, 12, 8)}
                </span>
              )}
            </div>
            <div className="outcome-text">
              {runResult?.finalSummary ??
                'Initializing multi-agent DAG execution and cryptographic receipt sealing…'}
            </div>
          </div>

          {/* Live Runtime Event Stream */}
          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                <Terminal size={13} color="#22d3ee" />
                <span>Runtime Execution Event Stream</span>
              </div>
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {runResult?.runId ?? 'BOOTING'}
              </span>
            </div>
            <div className="panel-body" style={{ padding: '8px 11px' }}>
              <div className="event-ticker" ref={eventTickerRef}>
                {eventLog.map((ev, idx) => (
                  <div key={idx} className="event-row">
                    <span className="event-time">
                      {new Date(ev.timestampMs).toISOString().slice(11, 23)}
                    </span>
                    <span style={{ color: 'var(--accent-cyan)', flexShrink: 0 }}>
                      [{ev.type}]
                    </span>
                    <span>{ev.message}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Right Rail: Cryptographic Receipts + Node I/O Audit + Dataset */}
        <aside>
          <ReceiptInspector
            scenario={scenario}
            receipts={displayedReceipts}
            verification={activeVerification}
            isTampered={tamperedReceipts !== null}
            selectedNode={selectedNode}
            onSimulateTamper={() => void handleSimulateTamper()}
            onRestoreChain={() => void handleRestoreChain()}
            onExportBundle={handleExportBundle}
            activeTab={inspectorTab}
            onChangeTab={setInspectorTab}
          />
        </aside>
      </main>

      {/* Slide-over Optional BYOK Drawer */}
      <ByokDrawer
        open={byokOpen}
        config={byokConfig}
        lastTelemetry={runResult?.llmTelemetry ?? null}
        onChange={setByokConfig}
        onClose={() => setByokOpen(false)}
      />
    </div>
  );
}

export default App;
