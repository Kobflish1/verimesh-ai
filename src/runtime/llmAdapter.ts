import type { BYOKConfig, EnterpriseScenario, LLMCallTelemetry } from './types';

export interface PlannerEnrichmentResult {
  rationale: string;
  riskNotes: string[];
  telemetry: LLMCallTelemetry;
}

export const DEFAULT_MODELS: Record<Exclude<BYOKConfig['provider'], 'none'>, string> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-sonnet-latest',
  gemini: 'gemini-2.0-flash',
};

function buildDeterministicBrief(scenario: EnterpriseScenario): {
  rationale: string;
  riskNotes: string[];
} {
  if (scenario.id === 'cloud-incident') {
    return {
      rationale:
        'Parallel telemetry z-score anomaly detection, deployment correlation, and log sanitization converge before Policy Governor blast-radius checks and Adversarial Verifier traffic-conservation attestation.',
      riskNotes: [
        'Require blast-radius ceiling enforcement prior to traffic shift.',
        'Verify offending deployment commit SHA exists in release telemetry before rollback.',
      ],
    };
  }
  if (scenario.id === 'finops-reconciliation') {
    return {
      rationale:
        'Parallel invoice ledger accounting, FX slippage detection, and contact redaction feed Policy Governor settlement caps and Adversarial Verifier double-entry conservation checks.',
      riskNotes: [
        'Enforce conservation invariant: totalInvoiced === settled + pending + disputed.',
        'Quarantine duplicate billing references and unauthorized vendor disbursements.',
      ],
    };
  }
  return {
    rationale:
      'Parallel SBOM lockfile checksum attestation, SPDX license compliance scanning, and CVE/EPSS risk scoring converge at Policy Governor release gating and Adversarial Verifier cross-audit.',
    riskNotes: [
      'Block release promotion on any SHA-256 lockfile mismatch or prohibited copyleft license.',
      'Cross-verify CVSS >= 7.0 findings directly against raw SBOM manifest.',
    ],
  };
}

function parseStrictJsonObject(rawText: string): { rationale: string; riskNotes: string[] } | null {
  const trimmed = rawText.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
    if (typeof parsed['rationale'] !== 'string' || parsed['rationale'].trim().length < 10) {
      return null;
    }
    const rawNotes = parsed['riskNotes'];
    const riskNotes = Array.isArray(rawNotes)
      ? rawNotes.filter((item): item is string => typeof item === 'string').slice(0, 4)
      : [];
    return {
      rationale: parsed['rationale'].trim(),
      riskNotes,
    };
  } catch {
    return null;
  }
}

async function callOpenAI(
  config: BYOKConfig,
  prompt: string,
  signal: AbortSignal,
): Promise<{ text: string; tokensUsed: number }> {
  const url = config.endpointOverride || 'https://api.openai.com/v1/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model || DEFAULT_MODELS.openai,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are VeriMesh PlannerAgent. Return strict JSON with keys "rationale" (string) and "riskNotes" (string[] of 2 concise strings).',
        },
        { role: 'user', content: prompt },
      ],
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`OpenAI HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { total_tokens?: number };
  };
  return {
    text: data.choices?.[0]?.message?.content ?? '',
    tokensUsed: data.usage?.total_tokens ?? 180,
  };
}

async function callAnthropic(
  config: BYOKConfig,
  prompt: string,
  signal: AbortSignal,
): Promise<{ text: string; tokensUsed: number }> {
  const url = config.endpointOverride || 'https://api.anthropic.com/v1/messages';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: config.model || DEFAULT_MODELS.anthropic,
      max_tokens: 260,
      temperature: 0.1,
      system:
        'You are VeriMesh PlannerAgent. Respond ONLY with valid JSON: {"rationale": "...", "riskNotes": ["...", "..."]}.',
      messages: [{ role: 'user', content: prompt }],
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Anthropic HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    content?: Array<{ text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const inputTok = data.usage?.input_tokens ?? 120;
  const outputTok = data.usage?.output_tokens ?? 90;
  return {
    text: data.content?.[0]?.text ?? '',
    tokensUsed: inputTok + outputTok,
  };
}

async function callGemini(
  config: BYOKConfig,
  prompt: string,
  signal: AbortSignal,
): Promise<{ text: string; tokensUsed: number }> {
  const model = config.model || DEFAULT_MODELS.gemini;
  const baseUrl =
    config.endpointOverride ||
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const separator = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${separator}key=${encodeURIComponent(config.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text:
                'Return ONLY valid JSON with keys "rationale" (string) and "riskNotes" (string[] of 2 items).\n\n' +
                prompt,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { totalTokenCount?: number };
  };
  return {
    text: data.candidates?.[0]?.content?.parts?.[0]?.text ?? '',
    tokensUsed: data.usageMetadata?.totalTokenCount ?? 175,
  };
}

/**
 * Optional BYOK LLM adapter for PlannerAgent mission enrichment.
 * Keys remain strictly in-memory and never touch storage.
 * Falls back cleanly and deterministically whenever no key is configured or
 * an upstream provider fails or returns invalid JSON.
 */
export async function enrichPlanWithOptionalLLM(
  scenario: EnterpriseScenario,
  config?: BYOKConfig,
): Promise<PlannerEnrichmentResult> {
  const fallback = buildDeterministicBrief(scenario);

  if (!config || config.provider === 'none' || !config.apiKey.trim()) {
    return {
      rationale: fallback.rationale,
      riskNotes: fallback.riskNotes,
      telemetry: {
        provider: 'none',
        model: 'verimesh-deterministic-v1',
        usedLiveApi: false,
        latencyMs: 4,
        tokensUsed: 0,
      },
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  const prompt = `Scenario: ${scenario.title}\nObjective: ${scenario.objective}\nPolicy Cap USD: ${scenario.policyRules.budgetCapUsd}\nMax Blast Radius %: ${scenario.policyRules.maxBlastRadiusPct}\nExpected Invariants: ${scenario.expectedInvariants.join('; ')}`;

  try {
    let response: { text: string; tokensUsed: number };
    if (config.provider === 'openai') {
      response = await callOpenAI(config, prompt, controller.signal);
    } else if (config.provider === 'anthropic') {
      response = await callAnthropic(config, prompt, controller.signal);
    } else {
      response = await callGemini(config, prompt, controller.signal);
    }

    const parsed = parseStrictJsonObject(response.text);
    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (!parsed) {
      return {
        rationale: fallback.rationale,
        riskNotes: fallback.riskNotes,
        telemetry: {
          provider: config.provider,
          model: config.model || DEFAULT_MODELS[config.provider],
          usedLiveApi: false,
          fallbackReason: 'Schema validation rejected malformed LLM JSON — deterministic engine engaged.',
          latencyMs,
          tokensUsed: response.tokensUsed,
        },
      };
    }

    return {
      rationale: parsed.rationale,
      riskNotes: parsed.riskNotes.length > 0 ? parsed.riskNotes : fallback.riskNotes,
      telemetry: {
        provider: config.provider,
        model: config.model || DEFAULT_MODELS[config.provider],
        usedLiveApi: true,
        latencyMs,
        tokensUsed: response.tokensUsed,
      },
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const reason = err instanceof Error ? err.message : 'Network error';
    return {
      rationale: fallback.rationale,
      riskNotes: fallback.riskNotes,
      telemetry: {
        provider: config.provider,
        model: config.model || DEFAULT_MODELS[config.provider],
        usedLiveApi: false,
        fallbackReason: `BYOK API unavailable (${reason}) — auto-fallback to zero-key deterministic runtime.`,
        latencyMs,
        tokensUsed: 0,
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}
