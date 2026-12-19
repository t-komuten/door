"""Run from the repository root with Python Playwright and Chromium installed."""
from pathlib import Path
from subprocess import check_output

from playwright.sync_api import sync_playwright

bundle = check_output(["node", "tests/planFlow.mjs", "--bundle"], text=True)
css = Path("src/styles.css").read_text()
with sync_playwright() as playwright:
    chromium = playwright.chromium.executable_path
    browser = playwright.chromium.launch(executable_path=chromium)
    print(f"Playwright Chromium {browser.version} ({chromium})")
    for width in (340, 768):
        page = browser.new_page(viewport={"width": width, "height": 830})
        errors, logs, requests = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda message: logs.append(message.text))
        page.on("request", lambda request: requests.append(request.url))
        page.route("**/*", lambda route: route.fulfill(
            content_type="text/html", body=f'<!doctype html><style>{css}</style><body><div id="root"></div>'))
        page.goto("https://synthetic.invalid/")
        for mode in ("output", "reload"):
            if mode == "reload":
                page.reload()
            page.evaluate("mode => window.testOutput = mode", mode)
            page.add_script_tag(content=bundle)
            page.wait_for_function("!!document.body.dataset.result", timeout=20000)
            assert page.locator("body").get_attribute("data-result") == "passed", page.locator("body").inner_text()
            if mode == "reload":
                break
            for title in ("職務経歴書", "実績の1枚"):
                if title == "実績の1枚":
                    page.get_by_role("button", name=title, exact=True).click()
                preview = page.frame_locator(".output iframe")
                preview.get_by_role("heading", name=title, exact=True).wait_for()
                with page.expect_download() as event:
                    page.get_by_role("button", name="HTMLダウンロード").click()
                assert event.value.suggested_filename == title + ".html"
                html = event.value.path().read_text()
                assert html == page.locator(".output iframe").get_attribute("srcdoc")
                assert "正本外" not in html and "SYNTHETIC-OUTPUT-NAME" in html
                assert ("新しい要約" in html) == (title == "職務経歴書")
                paper = browser.new_page()
                paper.route("**/*", lambda route: route.abort())
                paper.set_content(html)
                paper.emulate_media(media="print")
                assert paper.locator("h3").count() == 5 and paper.locator("li").count() == 90
                pdf = paper.pdf(prefer_css_page_size=True)
                assert pdf.startswith(b"%PDF") and pdf.count(b"/Type /Page\n") > 1
                paper.close()
        assert not errors, errors
        assert "SYNTHETIC-OUTPUT-NAME" not in str(logs + requests)
        page.close()
        print(f"output, download, print and reload passed at {width}px")
    for width, documents in [(340,True),(768,True),(340,False),(380,False),(390,False),(768,False)]:
        page = browser.new_page(viewport={"width": width, "height": 830})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.route("**/*", lambda route: route.abort())
        page.set_content(f'<!doctype html><style>{css}</style><body><div id="root"></div>')
        page.evaluate("(flag) => window.testDocuments = flag",documents)
        page.add_script_tag(content=bundle)
        page.wait_for_function("!!document.body.dataset.result", timeout=20000)
        assert not errors, errors
        assert page.locator("body").get_attribute("data-result") == "passed", page.locator("body").inner_text()
        page.close()
        print(f"planFlow browser tests passed at {width}px (documents={documents})")
    # R2 Bの照会結果を保留し、Aが表示・記録した後に古い応答を返す。
    # 再々レビュー minor 1。ロック不可の2タブでは、表示直前の2回目を保留する。
    # 最終照会自体が遅れる場合と、タブ間通知も使えない場合を個別に検査。
    for delay_read, notify in ((1, True), (2, True), (3, True), (2, False)):
        for prompt in ("gate", "invite"):
            context = browser.new_context()
            if delay_read >= 2:
                context.add_init_script("Object.defineProperty(navigator, 'locks', {value: undefined})")
            if not notify:
                context.add_init_script("Object.defineProperty(window, 'BroadcastChannel', {value: undefined})")
            context.route("**/*", lambda route: route.fulfill(
                content_type="text/html", body=f'<!doctype html><style>{css}</style><body><div id="root"></div>'))
            errors = []

            def open_tab(tab):
                page = context.new_page()
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto("https://synthetic.invalid/")
                page.evaluate("test => window.testPrompt = test", {"prompt": prompt, "tab": tab, "delayRead": delay_read})
                page.add_script_tag(content=bundle)
                return page

            b = open_tab("B")
            b.wait_for_function("!!window.releaseOldResponse", timeout=10000)
            a = open_tab("A")
            a.wait_for_function("!!document.body.dataset.result", timeout=10000)
            assert a.locator("body").get_attribute("data-result") == "passed", a.locator("body").inner_text()
            b.evaluate("window.releaseOldResponse()")
            b.wait_for_function("!!document.body.dataset.result", timeout=10000)
            assert b.locator("body").get_attribute("data-result") == "passed", b.locator("body").inner_text()
            assert not errors, errors
            context.close()
            print(f"planFlow parallel tabs passed ({prompt}, delayed read {delay_read}, notify={notify})")
    browser.close()
