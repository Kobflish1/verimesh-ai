#!/usr/bin/env python3
"""
VeriMesh Broadcast-Quality Narrated HD Walkthrough Video Generator.

Synthesizes synchronized neural voiceover chapters (edge-tts with macOS `say`
fallback), measures exact per-chapter audio durations with ffprobe, choreographs
smooth 1440x900 live UI interactions in headless Chrome via Playwright, and
muxes a crisp 24fps H.264 + 48kHz AAC MP4 to docs/verimesh_demo.mp4.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from playwright.sync_api import Locator, Page, sync_playwright

URL = os.environ.get("VERIMESH_URL", "http://127.0.0.1:4173/")
ROOT = Path("/Users/elias/Documents/ambition/projects/verimesh-ai")
BUILD_DIR = ROOT / "docs" / "_tmp_demo_build"
OUT_MP4 = ROOT / "docs" / "verimesh_demo.mp4"

FFMPEG = os.environ.get("FFMPEG_BIN", "/opt/homebrew/bin/ffmpeg")
FFPROBE = os.environ.get("FFPROBE_BIN", "/opt/homebrew/bin/ffprobe")
EDGE_TTS_CANDIDATES = [
    os.environ.get("EDGE_TTS_BIN", ""),
    "/Users/elias/Documents/ambition/.venv_craft_audio/bin/edge-tts",
    shutil.which("edge-tts") or "",
]
CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
VOICE_CANDIDATES = [
    "en-US-ChristopherNeural",
    "en-US-GuyNeural",
    "en-US-AndrewNeural",
]

CURSOR_INIT_SCRIPT = """
(() => {
  const setup = () => {
    if (document.getElementById('vm-demo-cursor')) return;
    const style = document.createElement('style');
    style.textContent = `
      #vm-demo-cursor {
        position: fixed;
        top: -40px;
        left: -40px;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        border: 2px solid #22d3ee;
        background: rgba(34, 211, 238, 0.22);
        box-shadow: 0 0 12px rgba(34, 211, 238, 0.75);
        pointer-events: none;
        z-index: 999999;
        transform: translate(-50%, -50%);
        transition: width 120ms ease, height 120ms ease, background 120ms ease;
      }
      #vm-demo-cursor.clicking {
        width: 28px;
        height: 28px;
        background: rgba(34, 211, 238, 0.45);
        border-color: #67e8f9;
      }
      .vm-click-ripple {
        position: fixed;
        width: 12px;
        height: 12px;
        border-radius: 50%;
        border: 2px solid #22d3ee;
        pointer-events: none;
        z-index: 999998;
        transform: translate(-50%, -50%);
        animation: vmRipple 420ms ease-out forwards;
      }
      @keyframes vmRipple {
        from { width: 12px; height: 12px; opacity: 0.95; }
        to { width: 46px; height: 46px; opacity: 0; }
      }
    `;
    document.head.appendChild(style);
    const cursor = document.createElement('div');
    cursor.id = 'vm-demo-cursor';
    document.body.appendChild(cursor);

    window.addEventListener('mousemove', (e) => {
      cursor.style.left = e.clientX + 'px';
      cursor.style.top = e.clientY + 'px';
    }, true);

    window.addEventListener('mousedown', (e) => {
      cursor.classList.add('clicking');
      const r = document.createElement('div');
      r.className = 'vm-click-ripple';
      r.style.left = e.clientX + 'px';
      r.style.top = e.clientY + 'px';
      document.body.appendChild(r);
      setTimeout(() => r.remove(), 450);
    }, true);

    window.addEventListener('mouseup', () => {
      cursor.classList.remove('clicking');
    }, true);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }
})();
"""


@dataclass
class ChapterSpec:
    id: str
    title: str
    narration: str
    pad_tail_sec: float


CHAPTERS: list[ChapterSpec] = [
    ChapterSpec(
        id="ch1_intro",
        title="Intro & 5-Agent DAG Execution",
        narration=(
            "Production multi-agent systems fail silently on rate limits, hallucinations, and "
            "policy breaches. VeriMesh runs a five-agent topological DAG with Web Crypto SHA-256 "
            "Merkle receipts. Clicking Execute Workflow runs Cloud Incident Triage live."
        ),
        pad_tail_sec=0.40,
    ),
    ChapterSpec(
        id="ch2_chaos",
        title="Live Chaos Fault Injection & Recovery",
        narration=(
            "Now click Inject All Three and Run. A Wave One four-twenty-nine timeout trips the "
            "circuit breaker; Adversarial Verifier quarantines a hallucinated commit SHA; and "
            "Policy Governor scopes a full rollback down to a twenty-five-percent canary, "
            "recovering three of three faults."
        ),
        pad_tail_sec=0.40,
    ),
    ChapterSpec(
        id="ch3_tamper_audit",
        title="Cryptographic Tamper Detection & Node Audit",
        narration=(
            "Clicking Tamper Step Two mutates a receipt without re-signing, instantly exposing "
            "the exact SHA-256 and Merkle mismatch. Restoring verifies the chain. Node Audit and "
            "Dataset inspect quarantined taint diffs and invariant proofs."
        ),
        pad_tail_sec=0.40,
    ),
    ChapterSpec(
        id="ch4_enterprise",
        title="Multi-Domain Enterprise Utility",
        narration=(
            "VeriMesh spans enterprise domains. In FinOps Reconciliation, Inject All Three audits "
            "eight invoices, holding thirty-seven thousand seven hundred fifty dollars disputed "
            "and releasing twenty-one thousand four hundred under the twenty-five-thousand-dollar "
            "cap. Release Gate catches lockfile tampering, AGPL licensing, and CVEs."
        ),
        pad_tail_sec=0.40,
    ),
    ChapterSpec(
        id="ch5_replay_byok",
        title="Time-Travel Replay & Zero-Key / BYOK",
        narration=(
            "Scrubbing Time-Travel Replay rewinds DAG waves, receipts, and Merkle roots "
            "deterministically. Opening Zero-Key Mode reveals optional RAM-only BYOK support "
            "for OpenAI, Anthropic, and Gemini with zero server key storage."
        ),
        pad_tail_sec=0.40,
    ),
    ChapterSpec(
        id="ch6_outro",
        title="Production Verification & Audit Export",
        narration=(
            "VeriMesh brings cryptographic accountability, adversarial verification, and "
            "autonomous chaos recovery to production multi-agent AI."
        ),
        pad_tail_sec=0.80,
    ),
]


def find_edge_tts() -> str | None:
    for cand in EDGE_TTS_CANDIDATES:
        if cand and Path(cand).is_file():
            return cand
    return None


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            FFPROBE,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    ).strip()
    return float(out)


def synthesize_audio_chapters(audio_dir: Path) -> tuple[Path, dict[str, float], str]:
    audio_dir.mkdir(parents=True, exist_ok=True)
    edge_bin = find_edge_tts()
    selected_voice: str | None = None
    wav_paths: list[Path] = []
    durations: dict[str, float] = {}

    for idx, ch in enumerate(CHAPTERS, start=1):
        raw_path = audio_dir / f"{idx:02d}_{ch.id}.mp3"
        wav_path = audio_dir / f"{idx:02d}_{ch.id}.wav"
        synthesized = False

        if edge_bin:
            voices_to_try = [selected_voice] if selected_voice else list(VOICE_CANDIDATES)
            if selected_voice:
                voices_to_try += [v for v in VOICE_CANDIDATES if v != selected_voice]

            for voice in voices_to_try:
                for attempt in range(2):
                    cmd = [
                        edge_bin,
                        "--voice",
                        voice,
                        "--rate=+10%",
                        "--text",
                        ch.narration,
                        "--write-media",
                        str(raw_path),
                    ]
                    res = subprocess.run(cmd, capture_output=True, text=True)
                    if res.returncode == 0 and raw_path.exists() and raw_path.stat().st_size > 2048:
                        selected_voice = voice
                        synthesized = True
                        break
                    time.sleep(0.5)
                if synthesized:
                    break

        if not synthesized:
            # Network fallback to macOS `say` ONLY if edge-tts is unavailable
            aiff_path = audio_dir / f"{idx:02d}_{ch.id}.aiff"
            subprocess.run(
                ["say", "-v", "Samantha", "-r", "185", "-o", str(aiff_path), ch.narration],
                check=True,
            )
            raw_path = aiff_path
            selected_voice = selected_voice or "macos-say:Samantha"

        # Normalize to 48kHz stereo WAV with clean inter-chapter pause
        subprocess.run(
            [
                FFMPEG,
                "-y",
                "-i",
                str(raw_path),
                "-af",
                f"aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur={ch.pad_tail_sec:.2f}",
                "-c:a",
                "pcm_s16le",
                str(wav_path),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        dur = probe_duration(wav_path)
        durations[ch.id] = dur
        wav_paths.append(wav_path)
        print(f"  [TTS] {ch.id}: {dur:.2f}s ({selected_voice})")

    # Concatenate chapter WAVs and broadcast-normalize loudness (-16 LUFS)
    concat_list = audio_dir / "audio_concat.txt"
    concat_list.write_text(
        "\n".join(f"file '{p.resolve()}'" for p in wav_paths) + "\n",
        encoding="utf-8",
    )
    master_raw = audio_dir / "master_raw.wav"
    master_wav = audio_dir / "master_audio.wav"
    subprocess.run(
        [
            FFMPEG,
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_list),
            "-c:a",
            "pcm_s16le",
            str(master_raw),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    subprocess.run(
        [
            FFMPEG,
            "-y",
            "-i",
            str(master_raw),
            "-af",
            "loudnorm=I=-16:TP=-1.5:LRA=11",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-c:a",
            "pcm_s16le",
            str(master_wav),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return master_wav, durations, selected_voice or "unknown"


class ChapterRecorder:
    """Captures live frames during a chapter and fits exact durations to D_ch."""

    def __init__(self, page: Page, frames_dir: Path, chapter_id: str, target_duration: float, start_seq: int):
        self.page = page
        self.frames_dir = frames_dir
        self.chapter_id = chapter_id
        self.target_duration = target_duration
        self.seq = start_seq
        self.t0 = time.monotonic()
        self.entries: list[tuple[Path, float]] = []
        self.mouse_x = 720.0
        self.mouse_y = 280.0

    def elapsed(self) -> float:
        return time.monotonic() - self.t0

    def snap(self) -> Path:
        self.seq += 1
        out = self.frames_dir / f"f_{self.seq:05d}.png"
        ts = self.elapsed()
        self.page.screenshot(path=str(out))
        self.entries.append((out, ts))
        return out

    def burst(self, duration_sec: float, step_ms: int = 50) -> None:
        end_t = time.monotonic() + duration_sec
        while time.monotonic() < end_t:
            self.snap()
            rem_ms = int((end_t - time.monotonic()) * 1000)
            if rem_ms > 0:
                self.page.wait_for_timeout(min(step_ms, rem_ms))

    def wait_until(self, target_sec: float, poll_ms: int = 160) -> None:
        while self.elapsed() < target_sec:
            self.snap()
            rem_ms = int((target_sec - self.elapsed()) * 1000)
            if rem_ms > 0:
                self.page.wait_for_timeout(min(poll_ms, rem_ms))

    def wait_run_complete(self, max_sec: float = 3.5) -> None:
        deadline = time.monotonic() + max_sec
        while time.monotonic() < deadline:
            self.snap()
            running = self.page.locator("span.chain-pill.running").count() > 0
            if not running:
                # Capture 3 extra settled frames after completion
                for _ in range(3):
                    self.page.wait_for_timeout(55)
                    self.snap()
                return
            self.page.wait_for_timeout(45)

    def move_to(self, x: float, y: float, steps: int = 6) -> None:
        sx, sy = self.mouse_x, self.mouse_y
        for i in range(1, steps + 1):
            frac = i / steps
            nx = sx + (x - sx) * frac
            ny = sy + (y - sy) * frac
            self.page.mouse.move(nx, ny)
            if i % 2 == 0 or i == steps:
                self.snap()
            self.page.wait_for_timeout(20)
        self.mouse_x, self.mouse_y = x, y

    def glide_and_click(self, locator: Locator, wait_after_ms: int = 120) -> None:
        locator.scroll_into_view_if_needed()
        box = locator.bounding_box()
        if box:
            cx = box["x"] + box["width"] / 2.0
            cy = box["y"] + box["height"] / 2.0
            self.move_to(cx, cy, steps=6)
        locator.click()
        self.snap()
        if wait_after_ms > 0:
            self.page.wait_for_timeout(wait_after_ms)
            self.snap()

    def hover_locator(self, locator: Locator) -> None:
        box = locator.bounding_box()
        if box:
            self.move_to(box["x"] + box["width"] / 2.0, box["y"] + box["height"] / 2.0, steps=6)

    def finalize_concat_lines(self) -> tuple[list[str], int]:
        if not self.entries:
            self.snap()
        # Ensure we cover the full chapter duration cleanly
        now_e = self.elapsed()
        if now_e < self.target_duration - 0.08:
            self.snap()

        timestamps = [ts for _, ts in self.entries]
        paths = [p for p, _ in self.entries]
        n = len(paths)
        if n == 1:
            return [f"file '{paths[0].resolve()}'", f"duration {self.target_duration:.6f}"], self.seq

        raw_durs: list[float] = []
        for i in range(n - 1):
            dt = max(0.030, timestamps[i + 1] - timestamps[i])
            raw_durs.append(dt)

        elapsed_before_last = sum(raw_durs)
        if elapsed_before_last < self.target_duration - 0.04:
            # Hold final frame smoothly until exact chapter audio end
            raw_durs.append(self.target_duration - elapsed_before_last)
        else:
            # Proportionally fit chapter frames to exact audio duration
            raw_durs.append(0.08)
            scale = self.target_duration / sum(raw_durs)
            raw_durs = [d * scale for d in raw_durs]

        lines: list[str] = []
        for p, d in zip(paths, raw_durs):
            lines.append(f"file '{p.resolve()}'")
            lines.append(f"duration {d:.6f}")
        return lines, self.seq


def run_ch1(page: Page, rec: ChapterRecorder, dur: float) -> None:
    rec.snap()
    rec.move_to(540, 230, steps=4)
    rec.wait_until(dur * 0.44)
    rec.glide_and_click(page.locator("button:has-text('Execute Workflow')").first, wait_after_ms=60)
    rec.wait_run_complete(max_sec=3.0)
    rec.wait_until(dur * 0.94)


def run_ch2(page: Page, rec: ChapterRecorder, dur: float) -> None:
    rec.snap()
    rec.wait_until(dur * 0.07)
    rec.glide_and_click(page.locator("button:has-text('Inject All 3')").first, wait_after_ms=60)
    rec.wait_run_complete(max_sec=3.5)
    # Highlight recovered telemetry & quarantined node visually with gentle pointer movement
    rec.wait_until(dur * 0.42)
    taint_node = page.locator("g.dag-node-card", has_text="Telemetry").first
    if taint_node.count() > 0:
        rec.hover_locator(taint_node)
    rec.wait_until(dur * 0.68)
    kpi_box = page.locator(".kpi-grid").first
    if kpi_box.count() > 0:
        rec.hover_locator(kpi_box)
    rec.wait_until(dur * 0.94)


def run_ch3(page: Page, rec: ChapterRecorder, dur: float) -> None:
    rec.snap()
    rec.wait_until(dur * 0.08)
    rec.glide_and_click(page.locator("button:has-text('Tamper Step #2')").first, wait_after_ms=160)
    # Click receipt #2 card so Merkle inclusion proof highlights Leaf #2
    rec.wait_until(dur * 0.24)
    cards = page.locator(".receipt-card")
    if cards.count() >= 3:
        rec.glide_and_click(cards.nth(2), wait_after_ms=150)
    rec.wait_until(dur * 0.42)
    rec.glide_and_click(page.locator("button:has-text('Restore Attested Chain')").first, wait_after_ms=150)

    # Show Node Audit -> Invariant checks & Recovery playbooks on Supervisor, then Quarantined Diff on Executor
    rec.wait_until(dur * 0.56)
    rec.glide_and_click(page.locator("button:has-text('Node Audit')").first, wait_after_ms=160)
    rec.wait_until(dur * 0.70)
    exec_node = page.locator("g.dag-node-card", has_text="Telemetry").first
    if exec_node.count() > 0:
        rec.glide_and_click(exec_node, wait_after_ms=160)
    rec.wait_until(dur * 0.83)
    rec.glide_and_click(page.locator("button:has-text('Dataset')").first, wait_after_ms=160)
    rec.wait_until(dur * 0.95)


def run_ch4(page: Page, rec: ChapterRecorder, dur: float) -> None:
    rec.snap()
    rec.glide_and_click(page.locator("button:has-text('Receipts')").first, wait_after_ms=80)
    rec.wait_until(dur * 0.07)

    # Switch to FinOps Reconciliation & run Inject All 3 & Run
    rec.glide_and_click(page.locator("button:has-text('FinOps Reconciliation')").first, wait_after_ms=80)
    rec.wait_run_complete(max_sec=3.0)
    rec.wait_until(dur * 0.22)
    rec.glide_and_click(page.locator("button:has-text('Inject All 3')").first, wait_after_ms=60)
    rec.wait_run_complete(max_sec=3.2)
    rec.wait_until(dur * 0.56)

    # Switch to Release Gate & SBOM and run clean deterministic compliance audit
    rec.glide_and_click(page.locator("button:has-text('Release Gate & SBOM')").first, wait_after_ms=80)
    rec.wait_run_complete(max_sec=3.0)
    clear_btn = page.locator("button:has-text('Clear')").first
    if clear_btn.count() > 0 and clear_btn.is_enabled():
        rec.glide_and_click(clear_btn, wait_after_ms=60)
        rec.wait_run_complete(max_sec=3.0)
    # Show SBOM dataset table highlighting TAMPER, AGPL-3.0, and CVSS 9.1
    rec.wait_until(dur * 0.78)
    rec.glide_and_click(page.locator("button:has-text('Dataset')").first, wait_after_ms=150)
    rec.wait_until(dur * 0.95)


def run_ch5(page: Page, rec: ChapterRecorder, dur: float) -> None:
    rec.snap()
    rec.glide_and_click(page.locator("button:has-text('Receipts')").first, wait_after_ms=80)

    # Scrub Time-Travel Replay slider smoothly across waves
    slider = page.locator("input.replay-slider").first
    sbox = slider.bounding_box()
    max_val = int(slider.get_attribute("max") or "8")
    scrub_steps = [0, 2, 4, 6, max_val]
    step_span = (dur * 0.40) / max(1, len(scrub_steps))
    for i, val in enumerate(scrub_steps):
        target_t = dur * 0.08 + i * step_span
        rec.wait_until(target_t)
        if sbox and max_val > 0:
            sx = sbox["x"] + (val / max_val) * sbox["width"]
            sy = sbox["y"] + sbox["height"] / 2.0
            rec.move_to(sx, sy, steps=4)
        slider.fill(str(val))
        rec.snap()
        rec.burst(0.28, step_ms=70)

    # Open Zero-Key / BYOK Drawer, preview OpenAI in-memory config, reset & close
    rec.wait_until(dur * 0.54)
    rec.glide_and_click(page.locator("button:has-text('Zero-Key Mode')").first, wait_after_ms=180)
    rec.wait_until(dur * 0.69)
    select_el = page.locator("#byok-provider")
    if select_el.count() > 0:
        rec.hover_locator(select_el)
        select_el.select_option("openai")
        rec.snap()
    rec.wait_until(dur * 0.83)
    rec.glide_and_click(page.locator("button:has-text('Reset to Zero-Key')").first, wait_after_ms=120)
    rec.wait_until(dur * 0.90)
    rec.glide_and_click(page.locator("button:has-text('Apply & Close')").first, wait_after_ms=140)
    rec.wait_until(dur * 0.96)


def run_ch6(page: Page, rec: ChapterRecorder, dur: float) -> None:
    rec.snap()
    rec.glide_and_click(page.locator("button:has-text('Cloud Incident RCA')").first, wait_after_ms=60)
    rec.wait_run_complete(max_sec=3.0)
    rec.wait_until(dur * 0.55)
    export_btn = page.locator("button:has-text('Export JSON')").first
    if export_btn.count() > 0:
        rec.hover_locator(export_btn)
    rec.wait_until(dur * 0.95)


CHAPTER_HANDLERS: dict[str, Callable[[Page, ChapterRecorder, float], None]] = {
    "ch1_intro": run_ch1,
    "ch2_chaos": run_ch2,
    "ch3_tamper_audit": run_ch3,
    "ch4_enterprise": run_ch4,
    "ch5_replay_byok": run_ch5,
    "ch6_outro": run_ch6,
}


def main() -> None:
    if BUILD_DIR.exists():
        shutil.rmtree(BUILD_DIR)
    audio_dir = BUILD_DIR / "audio"
    frames_dir = BUILD_DIR / "frames"
    audio_dir.mkdir(parents=True, exist_ok=True)
    frames_dir.mkdir(parents=True, exist_ok=True)

    print("Step 1/3: Synthesizing chapter narration audio...")
    master_wav, durations, voice_used = synthesize_audio_chapters(audio_dir)
    total_audio_dur = probe_duration(master_wav)
    print(f"  Master audio ready: {total_audio_dur:.2f}s (voice={voice_used})")

    print(f"Step 2/3: Recording synchronized 1440x900 live UI chapters from {URL}...")
    concat_lines: list[str] = []
    seq = 0
    last_frame_path: Path | None = None

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=CHROME_PATH,
        )
        ctx = browser.new_context(
            viewport={"width": 1440, "height": 900},
            device_scale_factor=1,
        )
        ctx.add_init_script(CURSOR_INIT_SCRIPT)
        page = ctx.new_page()
        page.goto(URL, wait_until="networkidle")
        page.wait_for_timeout(1200)
        page.evaluate("window.scrollTo(0, 0)")

        for ch in CHAPTERS:
            ch_dur = durations[ch.id]
            print(f"  [REC] {ch.id} ({ch.title}) -> target {ch_dur:.2f}s")
            page.evaluate("window.scrollTo(0, 0)")
            rec = ChapterRecorder(page, frames_dir, ch.id, ch_dur, seq)
            CHAPTER_HANDLERS[ch.id](page, rec, ch_dur)
            lines, seq = rec.finalize_concat_lines()
            concat_lines.extend(lines)
            if rec.entries:
                last_frame_path = rec.entries[-1][0]

        ctx.close()
        browser.close()

    if last_frame_path is not None:
        # Repeat final file without duration per FFmpeg concat demuxer requirement
        concat_lines.append(f"file '{last_frame_path.resolve()}'")

    frames_concat = BUILD_DIR / "frames_concat.txt"
    frames_concat.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")

    print("Step 3/3: Encoding 1440x900 24fps H.264 + 48kHz AAC MP4...")
    encode_cmd = [
        FFMPEG,
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        str(frames_concat),
        "-i",
        str(master_wav),
        "-vf",
        "fps=24,scale=1440:900:flags=lanczos,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-profile:v",
        "high",
        "-level",
        "4.0",
        "-crf",
        "20",
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        "-shortest",
        str(OUT_MP4),
    ]
    subprocess.run(encode_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    shutil.rmtree(BUILD_DIR)

    # Verify with ffprobe
    probe_json = json.loads(
        subprocess.check_output(
            [
                FFPROBE,
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(OUT_MP4),
            ],
            text=True,
        )
    )
    size_mib = OUT_MP4.stat().st_size / (1024.0 * 1024.0)
    final_dur = float(probe_json["format"]["duration"])
    streams = probe_json["streams"]
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if not v_stream or not a_stream:
        print("ERROR: Missing video or audio stream in final MP4!", file=sys.stderr)
        sys.exit(1)

    print(
        f"OK: {OUT_MP4} | duration={final_dur:.2f}s | size={size_mib:.2f} MiB | "
        f"video={v_stream['codec_name']} {v_stream['width']}x{v_stream['height']}@{v_stream['avg_frame_rate']} | "
        f"audio={a_stream['codec_name']} {a_stream['sample_rate']}Hz {a_stream['channels']}ch | "
        f"captured_keyframes={seq} | voice={voice_used}"
    )


if __name__ == "__main__":
    main()
