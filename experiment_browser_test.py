"""Optional Chromium acceptance tests for Compare and historical investigations."""
import json
import os
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else Path("index.html").resolve().as_uri()
SERVED = URL.startswith(("http:", "https:"))


def open_batch(page):
    page.click("#compare")
    page.click("#batchOpen")


def check_alert(page):
    page.click("#compare")
    page.click("#compareAlert")
    page.select_option("#alertAcross", "21")
    rows = page.locator("#traceTable tbody tr").all_inner_texts()
    assert len(rows) == 6
    assert rows[0].split()[:5] == ["Nearest", "R06", "01:23", "01:44", "Confirmed"]
    assert rows[1].split()[:5] == ["Battery-aware", "R05", "01:29", "01:53", "Confirmed"]
    reasons = page.inner_text("#traceReasons")
    assert "01:46 · R06 stranded" in reasons and "01:32 with 14.5%" in reasons
    assert "Confirmed" not in page.inner_text("#observed")
    page.click("#traceDetail summary")
    page.select_option("#traceChoice", label="Battery-aware · 01:23")
    assert "Declined · reserve" in page.inner_text("#traceDecision")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    assert page.evaluate("state.time === 0 && state.config.seed === 42 && !playing")


def run_batch(page):
    # Include startup, result transfer, IndexedDB and report construction. Sample
    # independently of progress messages so a blocking loop cannot pass.
    page.evaluate("""() => {
      const report = document.querySelector('#batchReport');
      document.querySelector('#batchSetup').addEventListener('submit', () => {
        const start = performance.now();
        let last = start, maxGap = 0, ticks = 0;
        const sample = () => {
          const now = performance.now();
          maxGap = Math.max(maxGap, now - last);
          last = now;
        };
        const timer = setInterval(() => { ticks++; sample(); }, 8);
        const observer = new MutationObserver(() => {
          if (report.hidden) return;
          clearInterval(timer);
          sample();
          window.timing = { ticks, maxGap, duration: last - start };
          observer.disconnect();
        });
        observer.observe(report, { attributes: true, attributeFilter: ['hidden'] });
      }, { capture: true, once: true });
    }""")
    page.click("#runBatch")
    page.wait_for_selector("#batchReport")
    timing = page.evaluate("window.timing")
    print(page.inner_text("#batchContext").splitlines()[0], timing)
    assert timing["ticks"] >= 5 and timing["maxGap"] < timing["duration"] / 2


def check_batch(page, workers):
    open_batch(page)
    page.fill("#seedCount", "250")
    page.click("#runBatch")
    page.wait_for_function("document.getElementById('progress').value > 0")
    page.click("#cancelBatch")
    assert page.is_visible("#batchSetup") and not page.evaluate("RunStore.experiments()")
    page.fill("#seedCount", "100")
    for field, value in (("fleet", 3), ("rate", 23), ("duration", 5)):
        page.fill("#batch-" + field, str(value))
    for policy in ("priorityAuction", "marginCentral"):
        page.check(f'#policyChoices input[value="{policy}"]')
    workers.clear()
    run_batch(page)
    assert bool(workers) == SERVED
    assert "4,124 / 7,693" in page.inner_text("#batchTable")
    assert "1,337 / 2,589" in page.inner_text("#batchTable")
    assert page.evaluate("state.time === 0 && state.config.fleet === 6 && !playing")
    assert page.eval_on_selector("#batchTable", "el => el.scrollWidth <= el.clientWidth")
    for tab, label in (("means", "sample SD"), ("latency", "Within 60s"), ("pairs", "Wins")):
        page.click(f"#batchTabs [value={tab}]")
        assert label in page.inner_text("#batchTable")
    priority = page.locator("#batchTable tbody tr").filter(has_text="Priority").first
    assert priority.inner_text().split()[1:5] == ["100", "33", "20", "47"]
    page.select_option("#pairBase", "priority")
    page.select_option("#pairMetric", "confirmed")
    assert "Battery-aware" in page.inner_text("#batchTable")
    with page.expect_download() as download:
        page.click("#saveJson")
    data = json.loads(download.value.path().read_text())
    assert data["baseline"] == "battery" and data["seeds"] == list(range(101, 201))
    assert len(data["versions"]) == 6 and data["modelVersion"] == "2.0"
    assert data["results"]["priorityAuction"]["total"]["confirmed"] == 3479
    assert page.evaluate("RunStore.list()") == []
    page.reload()
    open_batch(page)
    page.wait_for_function("document.getElementById('pastBatches').options.length > 1")
    page.select_option("#pastBatches", data["id"])
    page.click("#batchTabs [value=inspect]")
    page.fill("#seedFilter", "139")
    assert page.locator("#batchTable tbody tr").count() == 1
    page.click('#batchTable button[data-policy=priorityAuction][data-index="38"]')
    assert page.evaluate("state.config.seed === 139 && state.time === 0 && !playing")
    assert page.input_value("#policy") == "priorityAuction"
    assert page.evaluate("state.config.fleet === 3 && state.config.rate === 23 && state.end === 300")
    page.click("#inspectAlerts")
    page.select_option("#alertChoice", "4")
    assert "R02 won round 1" in page.inner_text("#bids")
    page.keyboard.press("Escape")
    return data["id"]


def check_seed_inputs(page):
    open_batch(page)
    page.select_option("#seedMode", "list")
    page.fill("#seedList", "1, 1")
    page.click("#runBatch")
    assert "unique" in page.inner_text("#batchError")
    page.fill("#seedList", "0, 17, 4294967295")
    page.fill("#batch-rate", "0")
    for policy in ("nearest", "auction", "priority"):
        page.uncheck(f'#policyChoices input[value="{policy}"]')
    page.click("#runBatch")
    page.wait_for_selector("#batchReport")
    assert page.is_disabled("#batchTabs [value=pairs]")
    page.click("#batchTabs [value=latency]")
    assert "—" in page.inner_text("#batchTable")
    page.click("#batchTabs [value=inspect]")
    assert "4294967295" in page.inner_text("#batchTable")
    page.click("#editBatch")
    page.select_option("#seedMode", "dispersed")
    page.fill("#firstSeed", "101")
    page.fill("#seedCount", "100")
    page.click("#runBatch")
    page.wait_for_selector("#batchReport")
    assert "Dispersed key 101" in page.inner_text("#batchContext")


def check_revision_change(page, batch_id):
    page.reload()
    page.select_option("#policy", "auction")
    page.press("#seek", "End")
    saved = "document.getElementById('notice').textContent.startsWith('Saved')"
    page.wait_for_function(saved)
    auction = page.evaluate("[state.robots, state.events, state.decisions]")
    page.select_option("#policy", "battery")
    page.wait_for_function(saved)
    updated = Path("dispatch.js").read_text().replace("version: '1.0'", "version: '9.9'")
    page.route("**/dispatch.js", lambda r: r.fulfill(body=updated, content_type="application/javascript"))
    page.reload()
    assert page.evaluate("Sim.policyVersions.auction === '9.9'")
    open_batch(page)
    page.select_option("#pastBatches", batch_id)
    page.click("#batchTabs [value=inspect]")
    assert "Archived results" in page.inner_text("#batchContext")
    assert "Stored values only" in page.inner_text("#method")
    assert not page.locator("#batchTable button").count()
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    page.evaluate("() => { Dispatch.assign = () => { throw Error('unexpected dispatch') } }")
    page.click("#runs")
    page.locator(".saved input").nth(0).check()
    page.locator(".saved input").nth(1).check()
    page.click("#compareSaved")
    page.click("#compareAlert")
    page.select_option("#alertAcross", "21")
    assert "Saved recordings" in page.inner_text("#traceSource")
    assert "Robot auction v1.0" in page.inner_text("#traceTable")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    page.locator(".saved").filter(has_text="Robot auction").locator("button").click()
    page.wait_for_selector("#replayBar")
    assert "v1.0" in page.inner_text("#recordLabel")
    page.press("#seek", "Home")
    page.press("#seek", "End")
    assert page.evaluate("[state.robots, state.events, state.decisions]") == auction
    page.click("#inspectAlerts")
    page.select_option("#alertChoice", "3")
    assert "1.46888" in page.inner_text("#bids") and not page.is_visible("#crossAlert")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
    tab = browser.new_page(viewport={"width": 1366, "height": 768}, reduced_motion="reduce")
    tab.set_default_timeout(15000)
    errors, worker_urls = [], []
    tab.on("pageerror", lambda e: errors.append(str(e)))
    tab.on("worker", lambda worker: worker_urls.append(worker.url))
    tab.goto(URL)
    check_alert(tab)
    saved_id = check_batch(tab, worker_urls)
    check_seed_inputs(tab)
    if SERVED:
        check_revision_change(tab, saved_id)
    assert not errors, errors
    print("Compare, cancellation, responsiveness, export, restore and investigation passed")
    if SERVED:
        print("Archived batch, comparison and replay passed after simulated policy update")
    browser.close()
