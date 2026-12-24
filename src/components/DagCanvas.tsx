import {
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type {
  EdgeRuntimeState,
  NodeRuntimeState,
  TimelineSnapshot,
} from '../runtime/types';
import { formatShortHash } from '../runtime/receiptLedger';

interface DagCanvasProps {
  nodes: Record<string, NodeRuntimeState>;
  edges: Record<string, EdgeRuntimeState>;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  snapshots: TimelineSnapshot[];
  replayIndex: number | null;
  isReplaying: boolean;
  onScrubReplay: (index: number | null) => void;
  onToggleReplayPlay: () => void;
}

const WAVE_X: Record<number, number> = {
  0: 36,
  1: 248,
  2: 468,
  3: 688,
};

const LANE_Y: Record<number, number> = {
  0: 76,
  1: 174,
  2: 272,
};

const NODE_W = 166;
const NODE_H = 82;

const WAVE_HEADERS = [
  { wave: 0, label: 'W0 · PLANNER' },
  { wave: 1, label: 'W1 · PARALLEL EXEC' },
  { wave: 2, label: 'W2 · GUARD + AUDIT' },
  { wave: 3, label: 'W3 · ATTEST / RECOVER' },
];

function statusColor(status: NodeRuntimeState['status']): string {
  switch (status) {
    case 'running':
      return '#22d3ee';
    case 'completed':
      return '#10b981';
    case 'recovered':
      return '#f59e0b';
    case 'blocked':
    case 'quarantined':
    case 'failed':
      return '#f43f5e';
    case 'awaiting_approval':
      return '#f59e0b';
    default:
      return '#475569';
  }
}

function edgeColor(status: EdgeRuntimeState['status']): string {
  switch (status) {
    case 'active':
      return '#22d3ee';
    case 'completed':
      return '#10b981';
    case 'recovered':
      return '#f59e0b';
    case 'blocked':
      return '#f43f5e';
    default:
      return '#293b56';
  }
}

function roleTag(role: NodeRuntimeState['spec']['role']): string {
  switch (role) {
    case 'planner':
      return 'PLAN';
    case 'executor':
      return 'EXEC';
    case 'policy':
      return 'GOV';
    case 'verifier':
      return 'VRFY';
    case 'supervisor':
      return 'SUPV';
  }
}

export function DagCanvas({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  snapshots,
  replayIndex,
  isReplaying,
  onScrubReplay,
  onToggleReplayPlay,
}: DagCanvasProps) {
  const nodeList = Object.values(nodes);
  const edgeList = Object.values(edges);

  const activeSnapIndex =
    replayIndex !== null
      ? replayIndex
      : Math.max(0, snapshots.length - 1);
  const activeSnap = snapshots[activeSnapIndex];
  const isTimeTraveling =
    replayIndex !== null && replayIndex < snapshots.length - 1;

  return (
    <div className="panel">
      <div className="panel-header">
        <div className="panel-title">
          <span>Live Multi-Agent Execution DAG</span>
          {isTimeTraveling && (
            <span className="badge badge-amber">TIME-TRAVEL REPLAY</span>
          )}
        </div>
        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          Click any node to inspect I/O, policy &amp; invariants
        </div>
      </div>

      <div className="dag-stage">
        <svg
          className="dag-svg"
          viewBox="0 0 886 382"
          role="img"
          aria-label="VeriMesh Multi-Agent Execution DAG"
        >
          <defs>
            <marker
              id="arrow-idle"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#334a6b" />
            </marker>
            <marker
              id="arrow-emerald"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981" />
            </marker>
            <marker
              id="arrow-cyan"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#22d3ee" />
            </marker>
            <marker
              id="arrow-amber"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
            </marker>
            <marker
              id="arrow-crimson"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f43f5e" />
            </marker>
          </defs>

          {/* Wave column guide rails */}
          {WAVE_HEADERS.map((wh) => {
            const x = WAVE_X[wh.wave] ?? 0;
            return (
              <g key={wh.wave}>
                <line
                  x1={x + NODE_W / 2}
                  y1={36}
                  x2={x + NODE_W / 2}
                  y2={366}
                  stroke="#162235"
                  strokeWidth="1"
                  strokeDasharray="3 5"
                />
                <rect
                  x={x}
                  y={12}
                  width={NODE_W}
                  height={22}
                  rx={4}
                  fill="#0e1624"
                  stroke="#1e2d44"
                />
                <text
                  x={x + NODE_W / 2}
                  y={26}
                  textAnchor="middle"
                  fill="#7b93b3"
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {wh.label}
                </text>
              </g>
            );
          })}

          {/* Parallel execution bracket for Wave 1 & Wave 2 */}
          <rect
            x={(WAVE_X[1] ?? 0) - 8}
            y={64}
            width={NODE_W + 16}
            height={300}
            rx={8}
            fill="rgba(34, 211, 238, 0.025)"
            stroke="rgba(34, 211, 238, 0.14)"
            strokeDasharray="4 4"
          />
          <rect
            x={(WAVE_X[2] ?? 0) - 8}
            y={64}
            width={NODE_W + 16}
            height={300}
            rx={8}
            fill="rgba(16, 185, 129, 0.02)"
            stroke="rgba(16, 185, 129, 0.13)"
            strokeDasharray="4 4"
          />

          {/* Directed Edges */}
          {edgeList.map((edge) => {
            const fromNode = nodes[edge.spec.from];
            const toNode = nodes[edge.spec.to];
            if (!fromNode || !toNode) return null;

            const x1 = (WAVE_X[fromNode.spec.wave] ?? 0) + NODE_W;
            const y1 = (LANE_Y[fromNode.spec.lane] ?? 174) + NODE_H / 2;
            const x2 = WAVE_X[toNode.spec.wave] ?? 0;
            const y2 = (LANE_Y[toNode.spec.lane] ?? 174) + NODE_H / 2;
            const midX = (x1 + x2) / 2;
            const pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
            const stroke = edgeColor(edge.status);
            const markerId =
              edge.status === 'active'
                ? 'url(#arrow-cyan)'
                : edge.status === 'completed'
                  ? 'url(#arrow-emerald)'
                  : edge.status === 'recovered'
                    ? 'url(#arrow-amber)'
                    : edge.status === 'blocked'
                      ? 'url(#arrow-crimson)'
                      : 'url(#arrow-idle)';

            return (
              <g key={edge.spec.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={edge.status === 'idle' ? 1.5 : 2.1}
                  markerEnd={markerId}
                  className={edge.status === 'active' ? 'edge-animated' : undefined}
                />
                {edge.latencyMs > 0 && (
                  <g transform={`translate(${midX}, ${(y1 + y2) / 2 - 8})`}>
                    <rect
                      x={-26}
                      y={-8}
                      width={52}
                      height={15}
                      rx={3}
                      fill="#0b111c"
                      stroke="#22324a"
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fill="#91a8c7"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {edge.latencyMs}ms
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* DAG Agent Nodes */}
          {nodeList.map((node) => {
            const x = WAVE_X[node.spec.wave] ?? 0;
            const y = LANE_Y[node.spec.lane] ?? 174;
            const color = statusColor(node.status);
            const isSelected = selectedNodeId === node.spec.id;
            const shortName = node.spec.label.split('·')[1]?.trim() ?? node.spec.label;

            return (
              <g
                key={node.spec.id}
                className="dag-node-card"
                onClick={() => onSelectNode(node.spec.id)}
              >
                {isSelected && (
                  <rect
                    x={x - 3}
                    y={y - 3}
                    width={NODE_W + 6}
                    height={NODE_H + 6}
                    rx={9}
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth="1.6"
                  />
                )}
                <rect
                  x={x}
                  y={y}
                  width={NODE_W}
                  height={NODE_H}
                  rx={6}
                  fill="#101827"
                  stroke={color}
                  strokeWidth={isSelected ? 1.8 : 1.25}
                />
                {/* Left role accent strip */}
                <rect x={x} y={y} width={4} height={NODE_H} rx={2} fill={color} />

                {/* Top row: Role tag + LED + status */}
                <rect
                  x={x + 11}
                  y={y + 9}
                  width={36}
                  height={16}
                  rx={3}
                  fill="rgba(34, 211, 238, 0.1)"
                  stroke="rgba(34, 211, 238, 0.3)"
                />
                <text
                  x={x + 29}
                  y={y + 20}
                  textAnchor="middle"
                  fill="#67e8f9"
                  fontSize="8.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {roleTag(node.spec.role)}
                </text>

                <circle cx={x + NODE_W - 14} cy={y + 17} r={4} fill={color} />
                <text
                  x={x + NODE_W - 23}
                  y={y + 20}
                  textAnchor="end"
                  fill={color}
                  fontSize="8.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {node.status.toUpperCase()}
                </text>

                {/* Node Title */}
                <text
                  x={x + 11}
                  y={y + 44}
                  fill="#e6eef8"
                  fontSize="11.5"
                  fontWeight="600"
                  fontFamily="IBM Plex Sans, sans-serif"
                >
                  {shortName.length > 20 ? `${shortName.slice(0, 19)}…` : shortName}
                </text>

                {/* Telemetry footer */}
                <text
                  x={x + 11}
                  y={y + 66}
                  fill="#7f96b5"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {node.latencyMs > 0 ? `${node.latencyMs}ms` : '—'} · $
                  {node.costUsd.toFixed(4)}
                </text>

                {node.attempts > 1 && (
                  <g transform={`translate(${x + NODE_W - 44}, ${y + 55})`}>
                    <rect
                      x={0}
                      y={0}
                      width={36}
                      height={15}
                      rx={3}
                      fill="rgba(245, 158, 11, 0.2)"
                      stroke="#f59e0b"
                    />
                    <text
                      x={18}
                      y={10.5}
                      textAnchor="middle"
                      fill="#fcd34d"
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      x{node.attempts}
                    </text>
                  </g>
                )}

                {node.quarantinedOutput && (
                  <g transform={`translate(${x + 10}, ${y - 10})`}>
                    <rect
                      x={0}
                      y={0}
                      width={118}
                      height={16}
                      rx={3}
                      fill="#4c0519"
                      stroke="#f43f5e"
                    />
                    <text
                      x={59}
                      y={11}
                      textAnchor="middle"
                      fill="#fda4af"
                      fontSize="8"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      TAINT QUARANTINED
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Deterministic Time-Travel Replay Scrubber */}
      <div className="replay-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onScrubReplay(0)}
            disabled={snapshots.length === 0}
            title="Rewind to Genesis Snapshot"
          >
            <RotateCcw size={12} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onScrubReplay(Math.max(0, activeSnapIndex - 1))}
            disabled={snapshots.length === 0 || activeSnapIndex <= 0}
            title="Step Back"
          >
            <SkipBack size={12} />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={onToggleReplayPlay}
            disabled={snapshots.length <= 1}
            title="Play / Pause Time-Travel Replay"
          >
            {isReplaying ? <Pause size={12} /> : <Play size={12} />}
            <span>{isReplaying ? 'Pause' : 'Replay'}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              onScrubReplay(Math.min(snapshots.length - 1, activeSnapIndex + 1))
            }
            disabled={
              snapshots.length === 0 || activeSnapIndex >= snapshots.length - 1
            }
            title="Step Forward"
          >
            <SkipForward size={12} />
          </button>
          {isTimeTraveling && (
            <button
              type="button"
              className="btn btn-sm btn-amber"
              onClick={() => onScrubReplay(null)}
              title="Jump back to Live Head"
            >
              <FastForward size={12} />
              Live
            </button>
          )}
        </div>

        <input
          type="range"
          className="replay-slider"
          min={0}
          max={Math.max(0, snapshots.length - 1)}
          value={activeSnapIndex}
          onChange={(e) => {
            const val = Number(e.target.value);
            onScrubReplay(val >= snapshots.length - 1 ? null : val);
          }}
          aria-label="Time-travel state snapshot scrubber"
        />

        <div className="replay-label">
          SNAP {activeSnapIndex + 1}/{Math.max(1, snapshots.length)} ·{' '}
          <span style={{ color: 'var(--accent-cyan)' }}>
            {activeSnap ? formatShortHash(activeSnap.merkleRoot, 8, 4) : '—'}
          </span>
        </div>
      </div>

      {activeSnap && (
        <div
          style={{
            padding: '7px 13px',
            borderTop: '1px solid var(--border-hairline)',
            background: '#0b111c',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 11,
            color: 'var(--text-secondary)',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <span className="mono">{activeSnap.label}</span>
          <span className="mono" style={{ color: 'var(--text-muted)' }}>
            Receipts at snapshot: {activeSnap.receiptCount} · Cost: $
            {activeSnap.totalCostUsd.toFixed(4)}
          </span>
        </div>
      )}
    </div>
  );
}
