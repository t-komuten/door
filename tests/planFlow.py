"""Run from the repository root with Python Playwright and Chromium installed."""
import os
from pathlib import Path
from shutil import which
from subprocess import check_output

from playwright.sync_api import sync_playwright

bundle = check_output(["node", "tests/planFlow.mjs", "--bundle"], text=True)
css = Path("src/styles.css").read_text()
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv("CHROME_BIN") or which("chromium"))
    for width in (340, 380, 390, 768):
        page = browser.new_page(viewport={"width": width, "height": 830})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", lambda route: route.abort())
        page.set_content(f'<!doctype html><style>{css}</style><body><div id="root"></div>')
        page.add_script_tag(content=bundle)
        page.wait_for_function("!!document.body.dataset.result", timeout=20000)
        assert not errors, errors
        assert page.locator("body").get_attribute("data-result") == "passed", page.locator("body").inner_text()
        page.close()
        print(f"planFlow browser tests passed at {width}px")
    browser.close()
