#!/usr/bin/env python3
"""Browser smoke test for the built dashboard: starts the local server in a temp home,
loads it in headless Chromium, checks the shell renders with no console errors or failed
requests, and opens Settings. Needs Python Playwright (`pip install playwright`)."""
import json, os, socket, subprocess, sys, tempfile, time, urllib.request

def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); return s.getsockname()[1]

def main():
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("playwright is not installed; skipping browser smoke test", file=sys.stderr)
        return 77
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    port = free_port()
    home = tempfile.mkdtemp(prefix="openhack-e2e-")
    env = {**os.environ, "OPENHACK_NO_UPDATE_CHECK": "1", "OPENHACK_TELEMETRY": "0"}
    server = subprocess.Popen(
        ["bun", "src/cli/index.ts", "dashboard", "--home", home, "--port", str(port), "--no-open"],
        cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        url = f"http://127.0.0.1:{port}"
        deadline = time.time() + 30
        while True:
            if server.poll() is not None:
                raise RuntimeError("dashboard exited: " + server.stderr.read().decode())
            try:
                with urllib.request.urlopen(url + "/api/health", timeout=1) as r:
                    if r.status == 200: break
            except OSError:
                pass
            if time.time() > deadline: raise RuntimeError("dashboard did not start")
            time.sleep(0.2)
        errors, failed = [], []
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path=os.environ.get("CHROME_PATH") or None)
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("requestfailed", lambda r: failed.append(r.url))
            page.on("response", lambda r: failed.append(f"{r.status} {r.url}") if r.status >= 400 else None)
            page.goto(url, wait_until="networkidle")
            page.wait_for_selector("#root *", timeout=15000)
            title = page.title()
            text = page.inner_text("body")
            page.wait_for_timeout(300)
            if failed: raise RuntimeError("failed requests: " + json.dumps(failed[:5]))
            if not text.strip(): raise RuntimeError("dashboard rendered empty")
            if "OpenHack" not in (title + text): raise RuntimeError("OpenHack shell did not render")
            # A fresh home runs onboarding: welcome -> provider -> model -> project.
            start = page.get_by_role("button", name="Get started")
            if start.count():
                start.first.click()
            page.get_by_role("button", name="Continue").first.wait_for(timeout=10000)
            page.get_by_role("button", name="Continue").first.click()
            page.locator("button", has_text="GPT-6.1-Sol").first.wait_for(timeout=10000)
            page.locator("button", has_text="GPT-6.1-Sol").first.click()
            page.get_by_role("button", name="Continue").first.click()
            page.get_by_role("button", name="Skip for now").first.wait_for(timeout=10000)
            page.get_by_role("button", name="Skip for now").first.click()
            # Open Settings through the visible navigation, then check it rendered its tabs.
            page.get_by_role("link", name="Settings").first.wait_for(timeout=15000)
            page.get_by_role("link", name="Settings").first.click()
            page.wait_for_function("location.hash.startsWith('#/settings')", timeout=10000)
            page.get_by_text("Provider", exact=True).first.wait_for(timeout=10000)
            if page.get_by_text("Workspace", exact=True).count() == 0:
                raise RuntimeError("Settings view did not render")
            meta = page.locator('meta[name="openhack-token"]').get_attribute("content")
            if not meta or len(meta) != 64: raise RuntimeError("dashboard API token was not injected")
            browser.close()
        # The account endpoint answers 404 when the optional OpenHack account is off.
        expected = [r for r in failed if r.strip().startswith("404 ") and r.strip().split(" ", 1)[1].endswith("/api/account")]
        unexpected_failed = [r for r in failed if r not in expected]
        unexpected_errors = errors if unexpected_failed else [e for e in errors if "status of 404" not in e]
        if unexpected_errors: raise RuntimeError("console errors: " + json.dumps(unexpected_errors[:5]) + " requests: " + json.dumps(unexpected_failed[:5]))
        if unexpected_failed: raise RuntimeError("failed requests: " + json.dumps(unexpected_failed[:5]))
        print(f"dashboard browser smoke passed: {title!r} at {url}")
        return 0
    finally:
        server.terminate()
        try: server.wait(timeout=5)
        except subprocess.TimeoutExpired: server.kill()
        subprocess.run(["rm", "-rf", home])

if __name__ == "__main__":
    sys.exit(main())
