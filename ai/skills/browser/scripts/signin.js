const { setTimeout: sleep } = require("node:timers/promises");

// These functions run inside the two tabs. Do not follow links in email or
// accept an arbitrary destination, sender, account, or challenge.
function loginState() {
  if (location.origin === "https://studio.buymeacoffee.com" &&
      /dashboard|my account|settings|my support|my purchases/i.test(document.body.innerText)) return "signed-in";
  if (location.origin !== "https://buymeacoffee.com" || location.pathname !== "/login") return "other";
  if (document.querySelector("input[type=password]")?.getClientRects().length) return "password";
  if (document.querySelector('input[type=number][placeholder="Paste login code"]')?.getClientRects().length) return "code";
  if (document.querySelector("input[name=email]")?.getClientRects().length) return "email";
  return "waiting";
}

function mailbox(address, previous) {
  if (location.origin !== "https://mail.naver.com" || !/^\/v\d+\/folders\/0\/all\/?$/.test(location.pathname)) return null;
  const active = document.querySelector(".gnb_mail_address")?.textContent.trim().toLowerCase();
  if (!active || !document.querySelector(".mail_list")) return null;
  if (active !== address) return { mismatch: true };
  const seen = [];
  const candidates = [];
  for (const item of document.querySelectorAll(".mail_item")) {
    const sender = item.querySelector(".button_sender")?.title.trim() || "";
    const link = item.querySelector(".mail_title_link");
    if (!link?.pathname || !/^(?:[^<>]*<notifications@buymeacoffee\.com>|notifications@buymeacoffee\.com)$/i.test(sender)) continue;
    seen.push(link.pathname);
    if (!previous || previous.includes(link.pathname)) continue;
    if (!/login|log in|sign in|verification/i.test(link.textContent)) continue;
    const matches = link.textContent.match(/\b\d{6}\b/g);
    if (matches?.length === 1) candidates.push(matches[0]);
  }
  if (!previous) return { seen };
  return candidates.length > 1 ? { ambiguous: true } : { code: candidates[0] };
}

function requestLogin(address) {
  if (location.origin !== "https://buymeacoffee.com" || location.pathname !== "/login") return "unexpected-page";
  const field = document.querySelector('input[name=email]');
  const submit = [...document.querySelectorAll("button")].find(e=>e.innerText.trim()==="Continue with email");
  if (!field?.getClientRects().length || !submit || document.querySelector('input[type=password]')?.getClientRects().length) return "manual";
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field,address);
  field.dispatchEvent(new Event("input",{bubbles:true}));
  field.dispatchEvent(new Event("change",{bubbles:true}));
  if (field.value !== address || submit.disabled) return "not-ready";
  submit.click();
  return "submitted";
}

function completeLogin(address, code) {
  if (location.origin !== "https://buymeacoffee.com" || location.pathname !== "/login" ||
      document.querySelector("input[name=email]")?.value !== address || !/^\d{6}$/.test(code)) return "wrong-page";
  const field = document.querySelector('input[type=number][placeholder="Paste login code"]');
  const submit = [...document.querySelectorAll("button")].find(e=>e.innerText.trim()==="Login");
  if (!field?.getClientRects().length || field.value || !submit || submit.disabled) return "not-ready";
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, code);
  field.dispatchEvent(new Event("input",{bubbles:true}));
  field.dispatchEvent(new Event("change",{bubbles:true}));
  if (field.value !== code) return "manual";
  submit.click();
  return "submitted";
}

async function signIn({ call, evaluate }, address, timeout = 90000) {
  if (!/^[a-z0-9._-]+@naver\.com$/i.test(address)) throw new Error("Supply one Naver email address via stdin.");
  address = address.toLowerCase();
  const open = async url => {
    const { pages } = await call("new_page", { url, background: true, timeout: 15000 });
    const page = pages.find(item => item.selected)?.id;
    if (!Number.isSafeInteger(page)) throw new Error("Could not identify the new tab.");
    return page;
  };
  const wait = async (check, ms, failure) => {
    const end = Date.now() + ms;
    do {
      const value = await check();
      if (value) return value;
      await sleep(Math.min(800, ms));
    } while (Date.now() < end);
    throw new Error(failure);
  };
  const site = await open("https://buymeacoffee.com/login");
  const state = await wait(async () => {
    const current = await evaluate(site, loginState);
    return current !== "waiting" && current;
  }, 8000, "Login form unavailable.");
  if (state === "signed-in") return site;
  if (state !== "email") throw new Error("Check the login tab. Manual verification is required.");
  const inbox = await open("https://mail.naver.com/");
  try {
    const initial = await wait(() => evaluate(inbox, mailbox, address), 8000, "Sign in to Naver Mail first.");
    if (!initial.seen) throw new Error("The mailbox does not match. No email was requested.");
    if (await evaluate(site, requestLogin, address) !== "submitted") throw new Error("Unable to request email sign-in.");
    const code = await wait(async () => {
      const data = await evaluate(inbox, mailbox, address, initial.seen);
      if (!data || data.mismatch || data.ambiguous) throw new Error("Mailbox changed or multiple messages arrived. Check manually.");
      return data.code;
    }, timeout, "No unique new login message arrived. Check the login tab before retrying.");
    if (await evaluate(site, completeLogin, address, code) !== "submitted") throw new Error("Login form changed. Check the site manually.");
    await wait(async () => {
      try { return await evaluate(site, loginState) === "signed-in"; }
      catch { return false; } // Redirects can replace the document during inspection.
    }, 20000, "Login unconfirmed. Check the site before requesting another email.");
    return site;
  } finally {
    const stillMail = await evaluate(inbox, () => location.origin === "https://mail.naver.com").catch(() => false);
    if (stillMail) await call("close_page", { pageId: inbox }).catch(() => console.error("Close the temporary inbox tab manually."));
  }
}

module.exports = { signIn };
