import type {
  AgentRole,
  AttestedReceipt,
  ChainVerificationReport,
  MerkleProof,
  MerkleProofStep,
  PolicyDecision,
  VerifierStatus,
} from './types';

export const GENESIS_HASH = '0'.repeat(64);

/**
 * Deterministic canonical JSON serialization with recursive lexicographical
 * key sorting so SHA-256 digests are identical across browsers and Node.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((item) => (item === undefined ? 'null' : canonicalStringify(item)))
      .join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Computes a real SHA-256 hex digest using the standard Web Crypto API
 * (`globalThis.crypto.subtle`), supported natively in all modern browsers
 * and Node 20+ without any Node-only imports or polyfills.
 */
export async function sha256Hex(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'Web Crypto API (globalThis.crypto.subtle) is required for SHA-256 attestation.',
    );
  }
  const encoded = new TextEncoder().encode(input);
  const digest = await subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

export async function hashCanonicalObject(obj: unknown): Promise<string> {
  return sha256Hex(canonicalStringify(obj));
}

function receiptHeaderForHash(receipt: {
  index: number;
  runId: string;
  stepId: string;
  nodeId: string;
  agentRole: AgentRole;
  actionType: string;
  timestampMs: number;
  payloadHash: string;
  prevHash: string;
  policyVerdict: PolicyDecision | 'N/A';
  verifierStatus: VerifierStatus | 'N/A';
  latencyMs: number;
  costUsd: number;
}): Record<string, unknown> {
  return {
    index: receipt.index,
    runId: receipt.runId,
    stepId: receipt.stepId,
    nodeId: receipt.nodeId,
    agentRole: receipt.agentRole,
    actionType: receipt.actionType,
    timestampMs: receipt.timestampMs,
    payloadHash: receipt.payloadHash,
    prevHash: receipt.prevHash,
    policyVerdict: receipt.policyVerdict,
    verifierStatus: receipt.verifierStatus,
    latencyMs: receipt.latencyMs,
    costUsd: Number(receipt.costUsd.toFixed(6)),
  };
}

/**
 * Computes the binary SHA-256 Merkle root over ordered receipt hashes.
 * Duplicate-last promotion is used for odd-length levels.
 */
export async function computeMerkleRoot(hashes: string[]): Promise<string> {
  if (hashes.length === 0) {
    return GENESIS_HASH;
  }
  let level = [...hashes];
  while (level.length > 1) {
    const nextLevel: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i] ?? GENESIS_HASH;
      const right = level[i + 1] ?? left;
      nextLevel.push(await sha256Hex(`node:${left}:${right}`));
    }
    level = nextLevel;
  }
  return level[0] ?? GENESIS_HASH;
}

/**
 * Generates an inclusion Merkle proof for a specific receipt index.
 */
export async function generateMerkleProof(
  hashes: string[],
  leafIndex: number,
): Promise<MerkleProof | null> {
  if (hashes.length === 0 || leafIndex < 0 || leafIndex >= hashes.length) {
    return null;
  }
  const leafHash = hashes[leafIndex] ?? GENESIS_HASH;
  const steps: MerkleProofStep[] = [];
  let idx = leafIndex;
  let level = [...hashes];

  while (level.length > 1) {
    const isRight = idx % 2 === 1;
    const siblingIndex = isRight ? idx - 1 : idx + 1;
    const siblingHash = level[siblingIndex] ?? level[idx] ?? GENESIS_HASH;
    steps.push({
      position: isRight ? 'left' : 'right',
      siblingHash,
    });

    const nextLevel: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i] ?? GENESIS_HASH;
      const right = level[i + 1] ?? left;
      nextLevel.push(await sha256Hex(`node:${left}:${right}`));
    }
    idx = Math.floor(idx / 2);
    level = nextLevel;
  }

  return {
    leafIndex,
    leafHash,
    merkleRoot: level[0] ?? GENESIS_HASH,
    steps,
  };
}

/**
 * Independently verifies a Merkle inclusion proof against an expected root.
 */
export async function verifyMerkleProof(proof: MerkleProof): Promise<boolean> {
  let current = proof.leafHash;
  for (const step of proof.steps) {
    if (step.position === 'left') {
      current = await sha256Hex(`node:${step.siblingHash}:${current}`);
    } else {
      current = await sha256Hex(`node:${current}:${step.siblingHash}`);
    }
  }
  return current === proof.merkleRoot;
}

export interface AppendReceiptInput {
  stepId: string;
  nodeId: string;
  agentRole: AgentRole;
  actionType: string;
  payload: Record<string, unknown>;
  policyVerdict: PolicyDecision | 'N/A';
  verifierStatus: VerifierStatus | 'N/A';
  latencyMs: number;
  costUsd: number;
  timestampMs?: number;
}

/**
 * Append-only SHA-256 hash-chained Merkle Receipt Ledger.
 * Uses an internal promise-chained mutex queue so concurrent parallel DAG wave
 * agents serialize cleanly onto the hash chain with zero index or prevHash races.
 */
export class ReceiptLedger {
  private readonly runId: string;
  private readonly receipts: AttestedReceipt[] = [];
  private appendQueue: Promise<unknown> = Promise.resolve();

  constructor(runId: string) {
    this.runId = runId;
  }

  append(input: AppendReceiptInput): Promise<AttestedReceipt> {
    const task = this.appendQueue.then(() => this.appendSerialized(input));
    this.appendQueue = task.catch(() => undefined);
    return task;
  }

  private async appendSerialized(input: AppendReceiptInput): Promise<AttestedReceipt> {
    const index = this.receipts.length;
    const prevHash =
      index === 0 ? GENESIS_HASH : (this.receipts[index - 1]?.receiptHash ?? GENESIS_HASH);
    const timestampMs = input.timestampMs ?? Date.now();
    const clonedPayload = JSON.parse(canonicalStringify(input.payload)) as Record<string, unknown>;
    const payloadHash = await hashCanonicalObject(clonedPayload);
    const header = receiptHeaderForHash({
      index,
      runId: this.runId,
      stepId: input.stepId,
      nodeId: input.nodeId,
      agentRole: input.agentRole,
      actionType: input.actionType,
      timestampMs,
      payloadHash,
      prevHash,
      policyVerdict: input.policyVerdict,
      verifierStatus: input.verifierStatus,
      latencyMs: Math.round(input.latencyMs),
      costUsd: Number(input.costUsd.toFixed(6)),
    });
    const receiptHash = await hashCanonicalObject(header);

    const receipt: AttestedReceipt = {
      index,
      runId: this.runId,
      stepId: input.stepId,
      nodeId: input.nodeId,
      agentRole: input.agentRole,
      actionType: input.actionType,
      timestampMs,
      payload: clonedPayload,
      payloadHash,
      prevHash,
      receiptHash,
      policyVerdict: input.policyVerdict,
      verifierStatus: input.verifierStatus,
      latencyMs: Math.round(input.latencyMs),
      costUsd: Number(input.costUsd.toFixed(6)),
    };

    this.receipts.push(receipt);
    return receipt;
  }

  getReceipts(): AttestedReceipt[] {
    return this.receipts.map((r) => ({
      ...r,
      payload: JSON.parse(canonicalStringify(r.payload)) as Record<string, unknown>,
    }));
  }

  async getMerkleRoot(): Promise<string> {
    await this.appendQueue;
    return computeMerkleRoot(this.receipts.map((r) => r.receiptHash));
  }

  async verify(expectedMerkleRoot?: string): Promise<ChainVerificationReport> {
    await this.appendQueue;
    return verifyReceiptChain(this.receipts, expectedMerkleRoot);
  }
}

/**
 * Independent cryptographic chain verifier that validates:
 * 1. Monotonic indices
 * 2. Hash chain link continuity (`prevHash === previous.receiptHash`)
 * 3. Payload content integrity (`SHA-256(canonical(payload)) === payloadHash`)
 * 4. Receipt header integrity (`SHA-256(canonical(header)) === receiptHash`)
 * 5. Merkle root consistency against optional attested root
 */
export async function verifyReceiptChain(
  receipts: AttestedReceipt[],
  expectedMerkleRoot?: string,
): Promise<ChainVerificationReport> {
  if (receipts.length === 0) {
    return {
      valid: true,
      checkedCount: 0,
      merkleRoot: GENESIS_HASH,
      expectedMerkleRoot,
      merkleRootMatches: !expectedMerkleRoot || expectedMerkleRoot === GENESIS_HASH,
      failureIndex: null,
      failureField: null,
      summary: 'Ledger empty — awaiting genesis receipt.',
    };
  }

  let expectedPrev = GENESIS_HASH;

  for (let i = 0; i < receipts.length; i += 1) {
    const r = receipts[i];
    if (!r) {
      continue;
    }

    if (r.index !== i) {
      return {
        valid: false,
        checkedCount: i,
        merkleRoot: await computeMerkleRoot(receipts.map((item) => item.receiptHash)),
        expectedMerkleRoot,
        merkleRootMatches: false,
        failureIndex: i,
        failureField: 'index',
        expectedHash: String(i),
        actualHash: String(r.index),
        summary: `Receipt index mismatch at position #${i}: expected ${i}, got ${r.index}.`,
      };
    }

    if (r.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: i,
        merkleRoot: await computeMerkleRoot(receipts.map((item) => item.receiptHash)),
        expectedMerkleRoot,
        merkleRootMatches: false,
        failureIndex: i,
        failureField: 'prevHash',
        expectedHash: expectedPrev,
        actualHash: r.prevHash,
        summary: `Hash-chain break at receipt #${i} (${r.nodeId}): prevHash does not match receipt #${i - 1}.`,
      };
    }

    const recomputedPayloadHash = await hashCanonicalObject(r.payload);
    if (recomputedPayloadHash !== r.payloadHash) {
      return {
        valid: false,
        checkedCount: i,
        merkleRoot: await computeMerkleRoot(receipts.map((item) => item.receiptHash)),
        expectedMerkleRoot,
        merkleRootMatches: false,
        failureIndex: i,
        failureField: 'payloadHash',
        expectedHash: r.payloadHash,
        actualHash: recomputedPayloadHash,
        summary: `Payload tampering detected at receipt #${i} (${r.nodeId}): payload SHA-256 diverged from attested digest.`,
      };
    }

    const recomputedReceiptHash = await hashCanonicalObject(
      receiptHeaderForHash({
        index: r.index,
        runId: r.runId,
        stepId: r.stepId,
        nodeId: r.nodeId,
        agentRole: r.agentRole,
        actionType: r.actionType,
        timestampMs: r.timestampMs,
        payloadHash: r.payloadHash,
        prevHash: r.prevHash,
        policyVerdict: r.policyVerdict,
        verifierStatus: r.verifierStatus,
        latencyMs: r.latencyMs,
        costUsd: r.costUsd,
      }),
    );

    if (recomputedReceiptHash !== r.receiptHash) {
      return {
        valid: false,
        checkedCount: i,
        merkleRoot: await computeMerkleRoot(receipts.map((item) => item.receiptHash)),
        expectedMerkleRoot,
        merkleRootMatches: false,
        failureIndex: i,
        failureField: 'receiptHash',
        expectedHash: r.receiptHash,
        actualHash: recomputedReceiptHash,
        summary: `Receipt header tampering detected at receipt #${i} (${r.nodeId}): header digest invalid.`,
      };
    }

    expectedPrev = r.receiptHash;
  }

  const merkleRoot = await computeMerkleRoot(receipts.map((item) => item.receiptHash));
  const merkleRootMatches = !expectedMerkleRoot || expectedMerkleRoot === merkleRoot;

  if (!merkleRootMatches) {
    return {
      valid: false,
      checkedCount: receipts.length,
      merkleRoot,
      expectedMerkleRoot,
      merkleRootMatches: false,
      failureIndex: receipts.length - 1,
      failureField: 'merkleRoot',
      expectedHash: expectedMerkleRoot,
      actualHash: merkleRoot,
      summary: 'Merkle root diverges from externally attested commitment.',
    };
  }

  return {
    valid: true,
    checkedCount: receipts.length,
    merkleRoot,
    expectedMerkleRoot,
    merkleRootMatches: true,
    failureIndex: null,
    failureField: null,
    summary: `All ${receipts.length} SHA-256 receipts & Merkle root cryptographically verified.`,
  };
}

/**
 * Pure helper for interactive judge demo: returns a cloned ledger where a single
 * receipt's payload has been maliciously altered without re-signing the chain.
 */
export function simulateReceiptTamper(
  receipts: AttestedReceipt[],
  targetIndex: number,
): AttestedReceipt[] {
  return receipts.map((r, idx) => {
    const clonedPayload = JSON.parse(canonicalStringify(r.payload)) as Record<string, unknown>;
    if (idx === targetIndex) {
      clonedPayload['__tampered_override'] = 'UNAUTHORIZED_LEDGER_MUTATION';
      if (typeof clonedPayload['totalDisputedUsd'] === 'number') {
        clonedPayload['totalDisputedUsd'] = 0;
      } else if (typeof clonedPayload['recommendedAction'] === 'string') {
        clonedPayload['recommendedAction'] = 'BYPASS_POLICY_GATE_100_PCT';
      } else {
        clonedPayload['status'] = 'FORGED_APPROVED';
      }
    }
    return {
      ...r,
      payload: clonedPayload,
    };
  });
}

export function formatShortHash(hash: string, prefix = 10, suffix = 6): string {
  if (hash.length <= prefix + suffix + 3) {
    return hash;
  }
  return `${hash.slice(0, prefix)}…${hash.slice(-suffix)}`;
}
