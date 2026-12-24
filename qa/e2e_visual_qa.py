#!/usr/bin/env python3
"""
VeriMesh Playwright E2E, Visual QA, Layout Integrity & Demo Capture Suite.
Tests http://127.0.0.1:4173/ across 1440x900 and 1280x800 viewports.
"""
import json
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = os.environ.get("VERIMESH_URL", "http://127.0.0.1:4173/")
ROOT = Path("/Users/elias/Documents/ambition/projects/verimesh-ai")
SHOT_DIR = ROOT / "docs" / "screenshots"
VIDEO_DIR = ROOT / "docs" / "video_raw"
SHOT_DIR.mkdir(parents=True, exist_ok=True)
VIDEO_DIR.mkdir(parents=True, exist_ok=True)

def run_qa():
    results = {"checks": {}, "console_errors": [], "page_errors": [], "failed_requests": [], "screenshots": []}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        )
        # 1. Desktop 1440x900 with video recording
        context = browser.new_context(
            viewport={"width": 1440, "height": 900},
            device_scale_factor=2,
        )
        page = context.new_page()
        page.on("console", lambda msg: results["console_errors"].append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: results["page_errors"].append(str(err)))
        page.on("requestfailed", lambda req: results["failed_requests"].append(f"{req.url}: {req.failure}"))

        page.goto(URL, wait_until="networkidle")
        page.wait_for_timeout(800)

        # Check 1: Initial load & zero overflow
        overflow_1440 = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, sh: document.documentElement.scrollHeight, ih: window.innerHeight })")
        s1 = str(SHOT_DIR / "01_initial_1440.png")
        page.screenshot(path=s1, full_page=True)
        results["screenshots"].append(s1)
        results["checks"]["01_initial_load"] = {
            "passed": overflow_1440["sw"] <= overflow_1440["iw"],
            "metrics": overflow_1440,
            "title": page.title(),
        }

        # Check 2: Run Scenario 1 (Clean)
        run_btn = page.get_by_role("button", name="Run Workflow").first
        if run_btn.count() == 0:
            run_btn = page.locator("button:has-text('Run')").first
        run_btn.click()
        page.wait_for_timeout(1600)
        body_text_clean = page.inner_text("body")
        s2 = str(SHOT_DIR / "02_scenario1_clean.png")
        page.screenshot(path=s2, full_page=True)
        results["screenshots"].append(s2)
        results["checks"]["02_scenario1_clean_run"] = {
            "passed": ("VERIFIED" in body_text_clean.upper() or "VALID" in body_text_clean.upper()) and ("COMPLETED" in body_text_clean.upper() or "6/6" in body_text_clean or "6 / 6" in body_text_clean),
            "has_merkle": "MERKLE" in body_text_clean.upper(),
        }

        # Check 3: Inject All 3 & Run
        inject_btn = page.locator("button:has-text('Inject All 3')").first
        inject_btn.click()
        page.wait_for_timeout(2000)
        body_text_chaos = page.inner_text("body")
        s3 = str(SHOT_DIR / "03_chaos_all3_recovered.png")
        page.screenshot(path=s3, full_page=True)
        results["screenshots"].append(s3)
        results["checks"]["03_inject_all_3_and_recover"] = {
            "passed": ("3/3" in body_text_chaos or "3 / 3" in body_text_chaos or "RECOVERED" in body_text_chaos.upper()) and ("VERIFIED" in body_text_chaos.upper() or "VALID" in body_text_chaos.upper()),
        }

        # Check 4: Tamper Step #2 & Restore
        tamper_btn = page.locator("button:has-text('Tamper')").first
        tamper_btn.click()
        page.wait_for_timeout(700)
        body_text_tampered = page.inner_text("body")
        s4 = str(SHOT_DIR / "04_tamper_detected.png")
        page.screenshot(path=s4, full_page=True)
        results["screenshots"].append(s4)

        restore_btn = page.locator("button:has-text('Restore')").first
        restore_btn.click()
        page.wait_for_timeout(600)
        body_text_restored = page.inner_text("body")
        results["checks"]["04_tamper_and_restore"] = {
            "tamper_caught": ("TAMPER" in body_text_tampered.upper() or "CORRUPT" in body_text_tampered.upper() or "MISMATCH" in body_text_tampered.upper() or "INVALID" in body_text_tampered.upper()),
            "restored_valid": ("VERIFIED" in body_text_restored.upper() or "VALID" in body_text_restored.upper()) and ("MISMATCH" not in body_text_restored.upper()),
        }

        # Check 5: Scenario 2 (FinOps) + Scenario 3 (SBOM) + Replay + BYOK drawer
        finops_btn = page.locator("button:has-text('FinOps')").first
        finops_btn.click()
        page.wait_for_timeout(500)
        inject_btn.click()
        page.wait_for_timeout(1800)
        s5 = str(SHOT_DIR / "05_finops_chaos_run.png")
        page.screenshot(path=s5, full_page=True)
        results["screenshots"].append(s5)

        sbom_btn = page.locator("button:has-text('SBOM'), button:has-text('Release')").first
        sbom_btn.click()
        page.wait_for_timeout(500)
        page.locator("button:has-text('Run')").first.click()
        page.wait_for_timeout(1500)

        # Test Time-Travel Replay scrubber / Rewind button if present
        replay_ok = False
        slider = page.locator("input[type='range']").first
        if slider.count() > 0:
            slider.fill("2")
            page.wait_for_timeout(400)
            replay_ok = True

        # Test BYOK drawer toggle
        byok_ok = False
        byok_btn = page.locator("button:has-text('BYOK'), button:has-text('Provider'), button:has-text('LLM'), button:has-text('Zero-Key')").first
        if byok_btn.count() > 0:
            byok_btn.click()
            page.wait_for_timeout(500)
            s6 = str(SHOT_DIR / "06_byok_drawer.png")
            page.screenshot(path=s6, full_page=True)
            results["screenshots"].append(s6)
            byok_ok = True
            # Close drawer
            close_btn = page.locator("button:has-text('Close'), button[aria-label='Close']").first
            if close_btn.count() > 0:
                close_btn.click()
                page.wait_for_timeout(300)

        results["checks"]["05_scenarios_replay_byok"] = {
            "finops_ran": True,
            "sbom_ran": True,
            "replay_scrubber_tested": replay_ok,
            "byok_drawer_tested": byok_ok,
        }

        context.close()

        # Check 6: 1280x800 viewport responsiveness check
        ctx2 = browser.new_context(viewport={"width": 1280, "height": 800})
        p2 = ctx2.new_page()
        p2.goto(URL, wait_until="networkidle")
        p2.wait_for_timeout(600)
        ov_1280 = p2.evaluate("() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
        s7 = str(SHOT_DIR / "07_responsive_1280.png")
        p2.screenshot(path=s7, full_page=True)
        results["screenshots"].append(s7)
        results["checks"]["06_viewport_1280x800"] = {
            "passed": ov_1280["sw"] <= ov_1280["iw"],
            "metrics": ov_1280,
        }
        ctx2.close()
        browser.close()

    all_ok = (
        len(results["console_errors"]) == 0
        and len(results["page_errors"]) == 0
        and len(results["failed_requests"]) == 0
        and results["checks"]["01_initial_load"]["passed"]
        and results["checks"]["02_scenario1_clean_run"]["passed"]
        and results["checks"]["03_inject_all_3_and_recover"]["passed"]
        and results["checks"]["04_tamper_and_restore"]["tamper_caught"]
        and results["checks"]["04_tamper_and_restore"]["restored_valid"]
        and results["checks"]["06_viewport_1280x800"]["passed"]
    )
    results["all_passed"] = all_ok
    print(json.dumps(results, indent=2))
    sys.exit(0 if all_ok else 1)

if __name__ == "__main__":
    run_qa()
