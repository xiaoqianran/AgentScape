"""Read one public page in a disposable, credential-free browser."""
import json
import sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

url = sys.argv[1]
host = urlsplit(url).hostname


def permitted(request):
    target = urlsplit(request.url)
    return (target.scheme == "https" and target.hostname == host
            and target.port in (None, 443) and request.method == "GET"
            and request.resource_type in ("document", "stylesheet"))


with sync_playwright() as engine:
    browser = engine.chromium.launch()
    page = browser.new_page(java_script_enabled=False, accept_downloads=False,
                            service_workers="block")
    page.route("**/*", lambda r: r.continue_() if permitted(r.request) else r.abort())
    response = page.goto(url, timeout=18000, wait_until="domcontentloaded")
    if not response or not response.ok:
        raise RuntimeError("Navigation failed")
    print(json.dumps({"title": page.title()[:200], "text": page.locator("body").inner_text(timeout=3000)[:4000],
                      "links": page.locator("a[href]").evaluate_all(
                          "(a)=>a.slice(0,12).map(x=>x.href.slice(0,300))")}))
    browser.close()
