// Runs below the agent's questions. Ordinary inputs become answers here, and only those the
// owner has touched: a control they left alone says nothing.
(() => {
  const post = message => parent.postMessage({ board: 1, ...message }, "*");
  const el = (tag, props, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
  const wordsOf = node => node.innerText.trim().replace(/\s+/g, " ") || node.querySelector("img")?.alt || "";
  const labelOf = c => (c.labels[0] && wordsOf(c.labels[0])) || c.value;
  const valueOf = c => (c.hasAttribute("value") ? c.value : labelOf(c));
  const inUnits = c => (c.value === "" ? "" : c.value + (c.dataset.unit ?? ""));

  // Each kind of control reads as a value and as words, and can be filled again after a reload.
  function field(same) {
    const [c] = same;
    if (c.type === "radio" || c.type === "checkbox") return {
      read: () => { const on = same.filter(o => o.checked), values = on.map(valueOf); return { value: c.type === "radio" ? values[0] : values, text: on.map(labelOf).join(", ") }; },
      fill: value => same.forEach(o => { o.checked = [value].flat().includes(valueOf(o)); }),
    };
    if (c.tagName === "SELECT") return {
      read: () => { const on = [...c.selectedOptions].filter(o => o.value); return { value: c.multiple ? on.map(o => o.value) : c.value, text: on.map(o => o.text).join(", ") }; },
      fill: value => { for (const o of c.options) o.selected = [value].flat().includes(o.value); },
    };
    const isNumber = c.type === "range" || c.type === "number";
    return {
      read: () => (isNumber ? { value: c.valueAsNumber, text: inUnits(c) } : { value: c.value.trim(), text: c.value.trim() }),
      fill: value => { c.value = value; },
    };
  }
  // <ol data-order="name"> is ranked by pressing its items in turn, which a phone and a keyboard do alike.
  function ranking(list) {
    let order = [];
    const items = [...list.children].map(item => {
      const words = wordsOf(item), mark = el("i"), button = el("button", { type: "button" }, mark, ...item.childNodes);
      button.onclick = () => { order = order.includes(words) ? order.filter(w => w !== words) : [...order, words]; draw(); list.dispatchEvent(new Event("input", { bubbles: true })); };
      item.append(button);
      return { words, mark, button };
    });
    const draw = () => items.forEach(({ words, mark, button }) => { mark.textContent = order.indexOf(words) + 1 || ""; button.setAttribute("aria-pressed", order.includes(words)); });
    const fill = value => { order = [value].flat().filter(w => items.some(i => i.words === w)); draw(); };
    fill([]);
    list.before(el("p", { className: "hint", textContent: "앞에 둘 것부터 차례로 누르세요." }));
    return { read: () => ({ value: order, text: order.join(" > ") }), fill, clear: () => fill([]) };
  }

  let filling = false;
  const tell = () => post({ type: "answers", answers: questions.flatMap(q => q.answers()) });
  const questions = [...document.querySelectorAll("fieldset")].map(set => {
    const form = el("form"), ask = wordsOf(set.querySelector("legend")), touched = new Set();
    set.replaceWith(form);
    form.append(set);
    set.append(el("button", { type: "reset", textContent: "답 지우기" }));
    const names = new Set([...form.elements].map(c => c.name).filter(Boolean));
    const fields = [...names].map(name => { const same = [...form.elements].filter(c => c.name === name); return { name, node: same[0], ...field(same) }; });
    for (const list of set.querySelectorAll("[data-order]")) fields.push({ name: list.dataset.order, node: list, ...ranking(list) });
    for (const { node } of fields) {
      if (!node.labels?.length && !node.ariaLabel) node.ariaLabel = ask;
      if (node.type === "range" && node.dataset.unit) { const out = el("output"); set.querySelector("legend").append(out); out.of = node; }
    }
    const answers = () => fields.filter(f => touched.has(f.name)).map(f => {
      const { value, text } = f.read(), key = f.node.closest("[data-set]")?.dataset.set;
      return { ask, name: f.name, value, text, ...(key && text ? { set: { [key]: typeof value === "number" ? text : [value].flat().join(" ") } } : {}) };
    }).filter(a => a.text);
    const draw = () => {
      form.classList.toggle("answered", answers().length > 0);
      for (const out of set.querySelectorAll("legend output")) out.textContent = inUnits(out.of);
    };
    const changed = () => { draw(); if (!filling) tell(); };
    form.addEventListener("input", e => { touched.add(e.target.name ?? e.target.dataset.order); changed(); });
    form.addEventListener("submit", e => e.preventDefault());
    form.addEventListener("reset", () => setTimeout(() => { touched.clear(); for (const f of fields) f.clear?.(); changed(); }));
    draw();
    return {
      answers,
      fill: kept => {
        for (const f of fields) {
          const one = kept.find(a => a.ask === ask && a.name === f.name);
          if (!one) continue;
          f.fill(one.value);
          f.node.dispatchEvent(new Event("input", { bubbles: true }));
        }
      },
    };
  });

  addEventListener("message", e => {
    if (e.source === parent && e.data?.board === 1 && e.data.type === "fill") {
      filling = true;
      for (const q of questions) q.fill(e.data.answers);
      filling = false;
      tell();
    }
  });
  addEventListener("keydown", e => {
    if (e.isComposing || e.altKey) return;
    const typing = e.target.matches?.("select, textarea, input:not([type=radio], [type=checkbox], [type=range])");
    if ((e.ctrlKey || e.metaKey) ? e.code === "Enter" : e.code === "Escape" || (!typing && /^Key[CB]$/.test(e.code))) {
      e.preventDefault();
      post({ type: "press", code: e.code });
    }
  });
  new ResizeObserver(() => post({ type: "size", h: Math.ceil(document.documentElement.getBoundingClientRect().height) })).observe(document.documentElement);
  post({ type: "ready" });
})();
