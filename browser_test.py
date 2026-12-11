"""Optional Chromium integration checks. Run from the project root with Python Playwright."""
import json
import os
from pathlib import Path
import subprocess
import sys

from playwright.sync_api import sync_playwright


URL = sys.argv[1] if len(sys.argv) > 1 else Path("index.html").resolve().as_uri()
REPORT = json.loads(subprocess.check_output([
    "node", "-e", "console.log(JSON.stringify(require('./sim.js').compare()))"
]))


def slider(page, key, value):
    page.locator("#" + key).evaluate(
        "(el, n) => { el.value = n; el.dispatchEvent(new Event('input', {bubbles:true})) }", value
    )


def inspect_layout(page):
    for w, h in [(320, 600), (375, 760), (390, 844), (768, 1024), (960, 860),
                 (1024, 768), (1280, 720), (1366, 768), (1440, 900), (1920, 1080)]:
        page.set_viewport_size({"width": w, "height": h})
        assert page.evaluate("document.body.scrollWidth <= innerWidth"), (w, h)
        if w >= 1024:
            assert page.locator("#play").bounding_box()["y"] + 36 <= h, (w, h)
    page.set_viewport_size({"width": 1366, "height": 768})


def playback(page):
    click = page.click
    page.wait_for_function("playing && state.time > 0")
    click("#play")
    paused = page.evaluate("state.time")
    page.wait_for_timeout(570)
    assert page.evaluate("!playing && state.time") == paused
    click("#step")
    assert page.evaluate("state.time") == paused + 1
    click("#reset")
    assert page.inner_text("#clock") == "00:00"
    click("#unit1")
    assert "R01" in page.inner_text("#logTitle")
    click("#clear")
    click("#toggleLog")
    click("#log button")
    assert page.is_visible("#inspection")
    click("#inspection [data-close]")
    click("#toggleLog")
    click("#expand")
    assert not page.is_visible("aside")
    page.keyboard.press("Escape")
    assert page.is_visible("aside")
    for speed in [1, 2, 5, 10, 30]:
        page.select_option("#speed", str(speed))
        click("#play")
        page.wait_for_function("playing && state.time>=1")
        click("#play")
        assert page.evaluate("!playing")
        click("#reset")
    click("#play")
    click("#about")
    assert page.evaluate("!playing")
    page.keyboard.press("Escape")
    page.wait_for_function("playing")
    page.wait_for_function("state.time > 5")
    click("#play")
    assert page.evaluate("""() => {
       const sample = Sim.seek(Sim.create(state.config), state.time);
       return JSON.stringify(sample) === JSON.stringify(state)
    }""")
    click("#reset")
    inspect_layout(page)


def comparisons(page):
    for seed in [17, 83, 42]:
        page.click(f'#seeds [value="{seed}"]')
        for policy, result in REPORT.items():
            page.select_option("#policy", policy)
            expected = next(r["metrics"] for r in result["runs"] if r["seed"] == seed)
            for t in [600, 30, 600]:
                slider(page, "seek", t)
                if t == 600:
                    assert page.evaluate("Sim.metrics(state)") == expected
            page.click("#reset")
    page.click("#compare")
    for i, seed in enumerate([17, 42, 83, None]):
        page.locator("#scope button").nth(i).click()
        table = page.locator("#results tbody tr").evaluate_all(
            "rows => Object.fromEntries(rows.map(r => [r.dataset.metric, [...r.cells].slice(1).map(c=>c.innerText)]))"
        )
        for col, report in enumerate(REPORT.values()):
            m = report["total"] if seed is None else report["runs"][i]["metrics"]
            assert table["confirmed"][col] == f"{m['confirmed']} / {m['real']}"
            assert table["verifiedSevere"][col] == f"{m['verifiedSevere']} / {m['severe']}"
            for key, cells in table.items():
                if key in ("confirmed", "verifiedSevere"):
                    continue
                value = float(cells[col].replace(",", "").rstrip(" pts%"))
                source = m if key in m else m["seconds"]
                expected = source["stranded" if key == "strandedTime" else key]
                assert abs(value - expected) <= 0.05001, (key, value, expected)
    assert page.evaluate("state.time === 0 && !playing")
    page.locator("#scope button").nth(1).click()
    page.click("#failure button")
    assert page.inner_text("#clock") == "01:23"
    assert "R06" in page.inner_text("#logTitle") and "24.5" in page.inner_text("#detail")
    page.select_option("#policy", "battery")
    assert "14.5%" in page.inner_text("#detail")
    page.select_option("#policy", "nearest")
    slider(page, "seek", 106)
    assert "Stranded" in page.inner_text("#logTitle")
    page.click("#inspectAlerts")
    page.select_option("#alertChoice", "21")
    assert "return failed" in page.inner_text("#outcome")
    page.keyboard.press("Escape")


def high_demand(page):
    page.click('#seeds [value="17"]')
    page.select_option("#policy", "battery")
    page.click("#settings")
    for key, value in dict(rate=23, fleet=3, duration=5).items():
        slider(page, key, value)
    page.click("#params [type=submit]")
    page.click("#reset")
    page.locator("#seek").focus()
    for _ in range(9):
        page.keyboard.press("ArrowRight")
    assert page.inner_text("#clock") == "00:09"
    page.click("#rows [data-id='3']")
    assert "#6" in page.inner_text("#detail")
    page.select_option("#policy", "priority")
    assert "#4" in page.inner_text("#detail")
    page.click("#compare")
    assert "13 / 25" in page.inner_text("#results") and "18 / 25" in page.inner_text("#results")
    page.keyboard.press("Escape")
    page.click('#seeds [value="42"]')


def configure(page):
    page.click("#settings")
    fields = dict(fleet=8, rate=0, drain=2, reserve=5, duration=1, falseRate=100)
    for key, value in fields.items():
        slider(page, key, value)
    page.click("#params [type=submit]")
    page.click("#play")
    actual = page.evaluate("state.config")
    assert all(actual[key] == v for key, v in fields.items())
    assert page.locator(".robot").count() == 8 and page.is_disabled("#inspectAlerts")
    page.click("#compare")
    assert "0 / 0" in page.inner_text("#results") and "—" in page.inner_text("#results")
    page.click("#comparison [data-close]")
    page.click("#settings")
    page.click("#defaults")
    page.click("#params [type=submit]")
    page.click("#play")
    page.click("#settings")
    slider(page, "fleet", 1)
    page.click("#parameters [data-close]")
    assert page.evaluate("state.config.fleet") == 6
    page.click("#reset")
    page.select_option("#policy", "auction")
    page.click("#alerts [data-alert='3']")
    assert "1.46888" in page.inner_text("#bids") and "0.71122" in page.inner_text("#bids")
    page.select_option("#alertChoice", "1")
    assert "R05 won round 2" in page.inner_text("#bids")
    page.keyboard.press("Escape")
    page.click("#rows [data-id='4']")
    page.click("#detail button")
    assert page.input_value("#alertChoice") == "3"
    page.keyboard.press("Escape")
    page.click("#clear")
    slider(page, "seek", 180)
    page.click("#inspectAlerts")
    multi = page.evaluate("state.alerts.find(a=>state.decisions.filter(d=>d.waiting.includes(a.id)).length>1).id")
    page.select_option("#alertChoice", str(multi))
    page.select_option("#decisionChoice", "1")
    assert page.is_visible("#bids")
    page.keyboard.press("Escape")
    page.click("#reset")


def snapshot(page):
    return page.evaluate("[state.config, state.time, state.robots, state.events, state.decisions, Sim.metrics(state)]")


def history(page, fallback):
    page.click("#reset")
    page.select_option("#policy", "auction")
    page.select_option("#speed", "30")
    slider(page, "seek", 83)
    page.click("#save")
    page.wait_for_function("document.getElementById('notice').textContent.startsWith('Saved')")
    assert page.evaluate("async () => (await RunStore.list()).length") == 1
    assert page.evaluate("RunStore.persistent") != fallback
    if fallback:
        assert "tab only" in page.inner_text("#notice")
    snapshots = {}
    for t in [0, 11, 83, 180, 594]:
        slider(page, "seek", t)
        snapshots[t] = snapshot(page)
    page.click("#play")
    page.wait_for_function("state.time === 600")
    page.wait_for_function("document.getElementById('notice').textContent.startsWith('Saved')")
    assert page.evaluate("async () => (await RunStore.list()).length") == 2
    snapshots[600] = snapshot(page)
    assert snapshots[600][-1] == REPORT["auction"]["runs"][1]["metrics"]
    page.select_option("#policy", "battery")
    page.wait_for_function("document.getElementById('notice').textContent.startsWith('Saved')")
    assert page.evaluate("async () => (await RunStore.list()).length") == 3
    if not fallback:
        page.reload()
    page.click("#reset")
    page.click('#seeds [value="83"]')
    page.select_option("#policy", "priority")
    slider(page, "seek", 13)
    live = snapshot(page)
    page.click("#runs")
    boxes = page.locator(".saved input")
    boxes.nth(0).check()
    boxes.nth(1).check()
    page.click("#compareSaved")
    page.wait_for_selector("#comparison[open]")
    assert "identical" in page.inner_text("#reportContext")
    assert "81 / 85" in page.inner_text("#results") and "84 / 85" in page.inner_text("#results")
    page.click("#comparison [data-close]")
    page.locator(".saved button").nth(1).click()
    page.wait_for_selector("#replayBar")
    assert page.is_disabled("#policy") and not page.is_visible("#save")
    assert snapshot(page) == snapshots[600]
    page.click("#play")
    page.wait_for_function("state.time>0 && state.time<600")
    page.click("#play")
    for t, expected in snapshots.items():
        slider(page, "seek", t)
        assert snapshot(page) == expected, t
    page.click("#inspectAlerts")
    page.select_option("#alertChoice", "3")
    assert "1.46888" in page.inner_text("#bids") and "confirmed" in page.inner_text("#outcome")
    page.keyboard.press("Escape")
    page.click("#exitReplay")
    assert snapshot(page) == live
    page.click("#runs")
    page.locator(".saved button").nth(2).click()
    page.wait_for_selector("#replayBar")
    assert snapshot(page) == snapshots[83]
    assert page.input_value("#seek") == "83" and page.is_disabled("#step")
    page.click("#reset")
    page.click("#step")
    assert page.evaluate("state.time") == 1
    page.click("#exitReplay")
    assert page.evaluate("async () => (await RunStore.list()).length") == 3
    page.locator("#seek").press("End")
    page.wait_for_function("document.getElementById('notice').textContent.startsWith('Saved')")
    page.click("#runs")
    page.locator(".saved input").nth(0).check()
    page.locator(".saved input").nth(1).check()
    page.click("#compareSaved")
    page.wait_for_selector("#comparison[open]")
    assert "Inputs differ" in page.inner_text("#reportContext")


def frame_clock(browser):
    """Drive only the display clock, after also testing native animation frames."""
    page = browser.new_page()
    page.add_init_script("""
        let now = 0;
        const pending = [];
        performance.now = () => now;
        window.requestAnimationFrame = callback => pending.push(callback);
        window.quarterSecond = () => {
            if (pending.length !== 1) throw Error('Expected one pending animation frame');
            now += 250;
            pending.shift()(now);
        };
    """)
    page.goto(URL)
    for speed in (1, 2, 5, 10, 30):
        # Use a complete minute of the default run. Each speed must yield the
        # same sequence of decisions, including every intermediate frame.
        sample = page.evaluate("""rate => {
            const click = id => document.getElementById(id).click();
            click('reset');
            document.getElementById('speed').value = rate;
            click('play');
            for (let i=0; i<240/rate; i++) {
                if (i===3) {
                    click('play');
                    quarterSecond();
                    click('play');
                }
                quarterSecond();
            }
            click('play');
            return [state.time, state.frames, state.events, state.decisions];
        }""", speed)
        assert sample[0] == 60, speed
        if speed == 1:
            baseline = sample
        else:
            assert sample == baseline, speed
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    for fallback in (False, True):
        tab = browser.new_page(viewport={"width": 1366, "height": 768})
        errors = []
        tab.set_default_timeout(5000)
        tab.on("pageerror", lambda e: errors.append(str(e)))
        tab.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        tab.on("requestfailed", lambda req: errors.append(req.url))
        if fallback:
            tab.add_init_script("Object.defineProperty(window,'indexedDB',{get(){throw Error('blocked')}})")
        tab.goto(URL, wait_until="networkidle")
        if not fallback:
            playback(tab)
            comparisons(tab)
            high_demand(tab)
            configure(tab)
            print("Playback, layouts, 12 paired runs, report values, assignments and parameters passed")
        history(tab, fallback)
        assert not errors, errors
        print("History, saved comparisons and replay passed with", "blocked storage" if fallback else "IndexedDB")
        tab.close()
    frame_clock(browser)
    print("One pending animation loop with identical 60-second traces at all five speeds")
    browser.close()
