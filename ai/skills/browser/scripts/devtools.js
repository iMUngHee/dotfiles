const { execFile } = require("node:child_process");
const { existsSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { promisify, stripVTControlCharacters } = require("node:util");

const vendor = process.env.AI_VENDOR_DIR || join(homedir(), ".local/share/ai-vendor");
const cli = join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools.js");

// Never block the event loop during a CLI call. The socket of the previous request closes on a later turn, and the
// daemon waits for it before exiting. A blocking stop hangs until the CLI kills the daemon after 10 seconds.
async function devtools(session, ...args) {
  try {
    await promisify(execFile)(process.execPath, [cli, "--sessionId", session, ...args], {
      env: { ...process.env, CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1", CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1" },
      windowsHide: true, timeout: 25000, maxBuffer: 16 * 1024 * 1024,
    });
  } catch (err) {
    // Do not expose the profile path or debugging endpoint in child errors.
    const reason = err.killed ? "timed out" : "failed";
    const hint = args[0] === "start" ? "Check BROWSER_EXECUTABLE and the profile, or try --temporary." :
      "Check list_pages before retrying.";
    throw new Error(args[0] + " " + reason + ". " + hint);
  }
}

// Use the same client as the pinned CLI. No extra browser, debug port or
// child command line for each interaction inside a group.
async function client(session) {
  if (!existsSync(cli)) throw new Error("Missing Chrome DevTools CLI. Run vendor.sh sync chrome-devtools-mcp or vendor.ps1 sync chrome-devtools-mcp.");
  const path = join(vendor, "chrome-devtools-mcp/node_modules/chrome-devtools-mcp/out/Default/gen/src/daemon/client.js");
  const { sendCommand } = await import(pathToFileURL(path).href);
  async function status() {
    let reply;
    try {
      reply = await sendCommand({ method: "status" }, session, 5000);
    } catch (error) {
      if (error.message === "Daemon is not running.") return "";
    }
    // Never restart a busy daemon. The existing approval belongs to it.
    if (!reply?.success) throw new Error("Browser status unavailable. Try again before attaching or opening.");
    const data = JSON.parse(reply.result);
    if (!data.pid || !data.startDate || !data.socketPath || !data.version) throw new Error("Browser status unavailable.");
    // Existing tab records hash the pinned CLI's exact stdout, including redaction.
    const { redactDaemonArgsForLogging } = await import(new URL("../utils/logger.js", pathToFileURL(path)));
    const args = Array.isArray(data.args) ? redactDaemonArgsForLogging(data.args) : [];
    return "chrome-devtools-mcp daemon is running.\n" +
      `pid=${data.pid} socket=${data.socketPath} start-date=${data.startDate} version=${data.version}\n` +
      "args=" + JSON.stringify(args) + "\n";
  }
  async function call(tool, args, { textOnly = false, timeout = 25000 } = {}) {
    const failure = tool === "new_page" ? "new_page failed. Check the URL, connection and browser." :
      tool + " failed. Verify the tab before retrying.";
    let result;
    try {
      const reply = await sendCommand({ method: "invoke_tool", tool, args }, session, timeout);
      if (!reply.success) throw new Error();
      result = JSON.parse(reply.result);
    } catch (error) {
      if (/^Timeout waiting for daemon/.test(error.message)) throw new Error(tool + " timed out. Check list_pages before retrying.");
      throw new Error(failure);
    }
    const data = result.structuredContent ?? {};
    if (args.pageId !== undefined && tool !== "list_network_requests" &&
        (data.dialog || data.errorMessage?.startsWith("A dialog is open ("))) {
      const message = data.dialog ? data.dialog.type + ": " + data.dialog.message : data.errorMessage.slice("A dialog is open (".length, -2);
      const choices = message.startsWith("prompt:") ? "accept TEXT|dismiss" : "accept|dismiss";
      throw new Error("Open dialog " + JSON.stringify(stripVTControlCharacters(message)) +
        ". Check the request before choosing dialog " + args.pageId + " " + choices + ".");
    }
    if (result.isError) {
      if (tool === "handle_dialog") throw new Error("Could not handle dialog. Check whether it is still open.");
      if (/Element uid .*not found/.test(data.errorMessage)) throw new Error("Element unavailable. Refresh brief on page " + args.pageId + ".");
      if (/Could not find option/.test(data.errorMessage)) throw new Error("Option unavailable. Inspect available options with take_snapshot.");
      // The page loaded, then moved on while the tool was reading it. No message confirms the address.
      // Puppeteer rewrites the last two into the first, but only for its own evaluate calls.
      if (tool === "navigate_page" && result.content?.some(c =>
        /Execution context was destroyed|Cannot find context with specified id|Inspected target navigated or closed/.test(c.text))) return data;
      throw new Error(failure);
    }
    if (textOnly) return result.content.filter(c => c.type === "text").map(c => c.text).join("\n") + "\n";
    return data;
  }
  async function evaluate(pageId, fn, ...args) {
    const source = "() => (" + fn.toString() + ")(..." + JSON.stringify(args) + ")";
    const data = await call("evaluate_script", { pageId, function: source, waitForStableDom: false });
    const match = data.message?.match(/\x60{3}json\r?\n([\s\S]*)\r?\n\x60{3}\s*$/);
    if (!match) throw new Error("No page result. Check the tab.");
    return JSON.parse(match[1]);
  }
  // If the new tab closes at once, DevTools selects another one. Only an empty tab may be navigated.
  async function openTab(background, remember) {
    const { pages } = await call("new_page", { url: "about:blank", background, timeout: 15000 });
    const pageId = pages?.find(item => item.selected && item.url === "about:blank")?.id;
    if (!Number.isSafeInteger(pageId)) throw new Error("Could not identify the new tab.");
    remember?.(pageId);
    return pageId;
  }
  async function openPage(url, background, remember) {
    const pageId = await openTab(background, remember);
    const { message } = await call("navigate_page", { pageId, type: "url", url, timeout: 15000 });
    if (message?.startsWith("Unable to navigate")) {
      await call("close_page", { pageId }).catch(() => {});
      throw new Error("Navigation failed. Check the URL, connection and browser.");
    }
    return pageId;
  }
  return { call, evaluate, openTab, openPage, status };
}

module.exports = { vendor, devtools, client };
