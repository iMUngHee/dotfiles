// Runs in the target document. A busy network says nothing about the requested text.
async function extract(selector, html, probe = false, wait) {
  const start = Date.now();
  const visible = el => el.checkVisibility({ visibilityProperty: true }) ||
    (getComputedStyle(el).display === "contents" && [...el.children].some(visible));
  const waiting = /^(loading|please wait|로딩 중|불러오는 중)[.\s…]*$/i;
  const normalize = text => text.replace(/\s+/g, " ").trim();
  let previous, matches, shown, pendingText;
  do {
    if (!/^https?:$/.test(location.protocol) || document.documentURI.startsWith("chrome-error:")) {
      return { code: 1, error: "Navigation did not reach an HTTP page." };
    }
    const status = performance.getEntriesByType("navigation")[0]?.responseStatus;
    const text = document.body?.innerText.trim() || "";
    const challenge = document.querySelector("#challenge-running, #challenge-form, #cf-challenge-running");
    const verify = /^(verify (that )?you are human|checking your browser|just a moment)[.!\s…]*$/i;
    if ((challenge && visible(challenge)) || verify.test(text) || (status === 403 && verify.test(document.title))) {
      return { code: 11 };
    }
    const password = [...document.querySelectorAll('input[type="password"]')].some(visible);
    const identity = [...document.querySelectorAll('input[type=email], input[autocomplete=username]')].some(visible);
    const signIn = /^\/(login|signin|sign-in|sso|fastid)(\/|$)/i.test(location.pathname) ||
      /^(login|auth|sso)[.-]/i.test(location.hostname) || /\/oauth2\/.*authorize/i.test(location.pathname);
    const article = [...document.querySelectorAll("article, main, [role=main]")]
      .some(el => visible(el) && el.innerText.trim() && !el.querySelector('input[type=password], input[type=email], input[autocomplete=username]'));
    if (status === 401 || (!article && (password || signIn && (identity || text)))) return { code: 10 };
    if (status === 403) return { code: 1, error: "HTTP 403. Site refused access. Stop here." };
    if (status >= 400) return { code: 1, error: "HTTP " + status };
    if (/^access denied[.!]?$/i.test(document.title.trim()) && /^access denied\b/i.test(text)) {
      return { code: 1, error: "Access denied by the site." };
    }
    if (probe === "status") {
      const custom = !!document.querySelector('iframe,frame,[contenteditable],[onclick]:not(button,a),label,canvas');
      const empty = !text && !document.querySelector("button,input,textarea,select,a[href],img,video,canvas,svg,iframe,frame,[role],[contenteditable]");
      return { code: 0, custom, empty };
    }
    let frameText;
    if (selector === "body" && !html && document.body?.tagName === "FRAMESET") {
      const parts = [];
      function collect(doc) {
        if (doc.body?.tagName !== "FRAMESET") {
          if (doc.body?.innerText) parts.push(doc.body.innerText.trim());
          return;
        }
        for (const frame of doc.querySelectorAll("frame")) {
          if (!visible(frame)) continue;
          if (frame.contentDocument) collect(frame.contentDocument);
          else parts.push("[Cross-origin frame. Use take_snapshot.]");
        }
      }
      collect(document);
      if (parts.length) frameText = parts.join("\n");
    }
    let nodes;
    try {
      const selected = document.querySelectorAll(selector);
      nodes = [...selected].filter(visible);
      matches = selected.length;
      shown = nodes.length;
    } catch {
      return { code: 1, error: "Invalid CSS selector. Check the selector syntax." };
    }
    const value = frameText ?? nodes.map(el => html ? el.innerHTML : el.innerText ?? el.textContent).join("\n").trim();
    pendingText = wait?.untilGone && normalize(value).includes(normalize(wait.untilGone));
    if (wait?.until) {
      const visibleText = html ? nodes.map(el => el.innerText ?? el.textContent).join("\n") : value;
      pendingText = !normalize(visibleText).includes(normalize(wait.until));
    }
    const main = selector === "body" && document.querySelector("main, [role=main]");
    const scope = main && !main.hidden && getComputedStyle(main).display !== "none" ? [main] : nodes;
    const loading = scope.some(el => el.closest('[aria-busy="true"]') || waiting.test(el.innerText?.trim()));
    const shell = selector === "body" && (scope[0] === main && !main.innerText.trim() ||
      [...document.querySelectorAll("nav")].some(el => text === el.innerText.trim()));
    if (value && !loading && !shell && !pendingText) {
      if (probe) return { code: 0, value, url: location.href };
      if (value === previous || Date.now() - start > 1500) return { code: 0, value };
      previous = value;
    } else {
      previous = undefined;
    }
    if (probe) return { pending: true };
    await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() - start < 8000);
  if (pendingText && wait?.until) return { code: 1, error: "Expected text not visible in the selected region after 8s." };
  if (pendingText) return { code: 1, error: "Progress text still visible after 8s. Inspect the page before repeating the action." };
  return { code: 1, error: "Content not ready after 8s. Selector had " + matches +
    " matches (" + shown + " visible). Check the selector or inspect the tab with take_snapshot." };
}

function chunk(value, offset = 0) {
  if (offset > value.length) throw new Error("Offset exceeds the current result length of " + value.length + ".");
  let end = Math.min(value.length, offset + 20000);
  const newline = value.lastIndexOf("\n", end - 1);
  if (end < value.length && newline > offset + 10000) end = newline + 1;
  if (end < value.length && /[\uD800-\uDBFF]/.test(value[end-1])) end--;
  const next = end < value.length ? "\n[" + end + "/" + value.length +
    " characters. Continue with --offset " + end + " on read or take_snapshot.]" : "";
  return value.slice(offset, end) + next;
}

async function read(daemon, pageId, { selector, html }, offset, wait) {
  // A response can start another request. Cap the whole chain so polling cannot block a read.
  const deadline = Date.now() + 3500;
  for (;;) {
    const { networkRequests = [] } = await daemon.call("list_network_requests", { pageId, resourceTypes: ["fetch", "xhr"] });
    if (!networkRequests.some(req => req.status === "pending")) break;
    if (Date.now() >= deadline) {
      console.error("Requests still pending. Content may be incomplete. " +
        (offset === undefined ? "For an interactive check, use open URL then " : "For a known result, use ") +
        "read PAGE [CSS] --until TEXT.");
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const result = await daemon.evaluate(pageId, extract, selector, html, false, wait);
  report(result, offset);
}

function report(result, offset) {
  if (result.code === 10 || result.code === 11) {
    console.error(result.code === 10 ? "Login required. Sign in manually in a visible tab (open URL)." :
      "Verification required. Ask the user to check the page in a browser.");
    process.exitCode = result.code;
  } else if (result.code === 0 && typeof result.value === "string") {
    console.log(offset === undefined ? result.value : chunk(result.value, offset));
  } else {
    throw new Error(result.error || "Could not extract content.");
  }
}

// Evaluate in the page before any submission with an expected result.
function hasCompletion(text) {
  const normalize = s => s.replace(/\s+/g, " ").trim();
  function present(doc) {
    if (normalize(doc.body?.innerText || "").includes(normalize(text))) return true;
    return [...doc.querySelectorAll("iframe,frame")].some(frame =>
      frame.checkVisibility() && frame.contentDocument && present(frame.contentDocument));
  }
  return present(document);
}

module.exports = { extract, chunk, read, report, hasCompletion };
