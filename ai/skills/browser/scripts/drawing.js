// A page out of sight draws no frames, and agent-browser waits 5 seconds for one before each click. So the agent's tab
// in use keeps drawing, and the switch to another one rests it. `silent` lists the tabs that did not answer. They keep
// drawing until they close, because each new attempt would hold up a switch for 30 seconds.
function keepDrawing(invoke, { targetId }, silent) {
  const drawing = invoke(["tab", "list"]).tabs.filter(tab => tab.keep === "live");
  if (drawing.some(tab => tab.targetId === targetId)) return;
  invoke(["tab", "keep", "live", targetId]);
  const others = drawing.filter(tab => !silent.includes(tab.targetId));
  // A page that waits in a dialog cannot answer now. The next switch to a tab at rest includes them all.
  if (!others.length || invoke(["dialog", "status"]).hasDialog) return;
  for (const tab of others) {
    try {
      invoke(["tab", "keep", "throttled", tab.targetId]);
    } catch {
      silent.push(tab.targetId);
    }
  }
}

module.exports = { keepDrawing };
