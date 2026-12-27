import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { signIn } from "../scripts/signin.js";

const address = "reader@naver.com";
const fixture = "123456";

function setup({ wrongAccount, already, ambiguous, redirect, differentSender, password } = {}) {
  const events = [];
  const location = { origin: "https://buymeacoffee.com", pathname: "/login" };
  const mail = [];
  function message(id, code, sender = "notifications@buymeacoffee.com") {
    return { querySelector(query) {
      if (query === ".button_sender") return { title: sender };
      if (query === ".mail_title_link") return { pathname: "/v2/popup/read/0/" + id, textContent: code + " is your login code" };
      if (query === ".mail_date") return { textContent: "오전 03:09" };
    } };
  }
  mail.push(message(1, "111111"));
  class Field {
    current = "";
    get value() { return this.current; }
    set value(text) { this.current = text; }
    getClientRects() { return [1]; }
    dispatchEvent() {}
  }
  const email = new Field(), otp = new Field();
  const studio = () => { location.origin = "https://studio.buymeacoffee.com"; location.pathname = "/dashboard"; };
  if (already) studio();
  const submit = { innerText: "Continue with email", click() {
    events.push("request");
    mail.unshift(message(2, fixture, differentSender ? "notifications@buymeacoffee.com.example.org" : undefined));
    if (ambiguous) mail.push(message(3, "234567"));
    if (redirect) location.origin = "https://other.example.org";
  } };
  const login = { innerText: "Login", click() {
    events.push("verify");
    assert.equal(otp.value,fixture);
    studio();
  } };
  const context = {
    Event, HTMLInputElement:Field, location, document: {
      body: { innerText:"Dashboard My account" },
      querySelector(selector) {
        if (selector.includes("name=email")) return email;
        if (selector.includes("number")) return events.includes("request") ? otp : null;
        if (selector.includes("password")) return password ? new Field() : null;
      },
      querySelectorAll: selector => selector === "button" ? [submit,login] : [],
    },
  };
  const inbox = {
    location:{origin:"https://mail.naver.com",pathname:"/v2/folders/0/all"},
    document: {
      querySelector: selector => selector === ".gnb_mail_address" ? {textContent:wrongAccount ? "other@naver.com" : address} : {},
      querySelectorAll: () => mail,
    },
  };
  const client = {
    async call(name, args) {
      if (name === "new_page") {
        const id = args.url.startsWith("https://mail.naver.com/") ? 2 : 1;
        events.push("open" + id);
        return { pages:[{id,selected:true}] };
      }
      if (name === "close_page") events.push("close" + args.pageId);
    },
    async evaluate(id,fn,...args) {
      const body = vm.runInNewContext("(" + fn.toString() + ")", id === 2 ? inbox : context);
      return body(...args);
    },
  };
  return { run: () => signIn(client,address,300),events };
}

test("use one new matching login message, keep the account tab and close only the inbox", async () => {
  const { run, events } = setup();
  assert.equal(await run(),1);
  assert.deepEqual(events,["open1","open2","request","verify","close2"]);
});

test("an active login skips the inbox and sends nothing", async () => {
  const { run, events } = setup({already:true});
  assert.equal(await run(),1);
  assert.deepEqual(events,["open1"]);
});

for (const mode of ["wrongAccount","ambiguous","redirect","differentSender","password"]) {
  test("refuse unsafe login state " + mode, async () => {
    const {run,events} = setup({[mode]:true});
    await assert.rejects(run, error => !error.message.includes(fixture) && !error.message.includes(address));
    assert.ok(!events.includes("verify"));
    if (mode === "wrongAccount" || mode === "password") assert.ok(!events.includes("request"));
  });
}
