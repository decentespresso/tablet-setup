// Drive a Chrome (on this computer or, through an ssh tunnel, on the test laptop) over its
// DevTools port. Node 22 or later (built-in WebSocket).
//   node lx.mjs list                 the tabs
//   node lx.mjs open URL             open URL in a new tab
//   node lx.mjs new URL              close the tab on URL's page (if any) and open URL again: for a
//                                    tab that hangs (a "Leave site?" box after a reload mid-run)
//   node lx.mjs eval PREFIX JS       evaluate JS (promises awaited) in the tab whose URL starts with PREFIX
//   node lx.mjs dialog               accept a JavaScript dialog on the 127.0.0.1:8791 tab
// CDP=http://127.0.0.1:9223 by default (the tunnel in devtools/README.md).
const BASE = process.env.CDP || "http://127.0.0.1:9223";
const PAGE = process.env.PAGE || "http://127.0.0.1:8791/";
const [cmd, a, b] = process.argv.slice(2);
const tabs = await (await fetch(BASE + "/json/list")).json();

async function browser() {
  const ver = await (await fetch(BASE + "/json/version")).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl); let id = 0; const P = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (P.has(d.id)) { P.get(d.id)(d); P.delete(d.id); } };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}, sessionId) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  return { ws, send };
}

if (cmd === "list") { for (const t of tabs) console.log(t.type, t.id, t.url); process.exit(0); }
if (cmd === "open") { const r = await fetch(BASE + "/json/new?" + encodeURI(a), { method: "PUT" }); console.log(await r.text()); process.exit(0); }
if (cmd === "new") {
  const { ws, send } = await browser();
  const origin = new URL(a).origin;
  const t = tabs.find((x) => x.type === "page" && x.url.startsWith(origin));
  if (t) console.log("closed", JSON.stringify(await send("Target.closeTarget", { targetId: t.id })));
  await new Promise((r) => setTimeout(r, 3000));
  console.log("opened", JSON.stringify(await send("Target.createTarget", { url: a })));
  ws.close(); process.exit(0);
}
if (cmd === "dialog") {
  const { ws, send } = await browser();
  const t = tabs.find((x) => x.type === "page" && x.url.startsWith(PAGE));
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId: t.id, flatten: true });
  await send("Page.enable", {}, sessionId);
  console.log(JSON.stringify(await send("Page.handleJavaScriptDialog", { accept: true }, sessionId)));
  ws.close(); process.exit(0);
}
if (cmd !== "eval") { console.error("usage: lx.mjs list | open URL | new URL | eval PREFIX JS | dialog"); process.exit(1); }
const t = tabs.find((x) => x.type === "page" && x.url.startsWith(a));
if (!t) { console.error("no tab for " + a); process.exit(2); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id !== 1) return;
  const res = d.result?.result;
  if (d.result?.exceptionDetails) console.log("EXC " + (d.result.exceptionDetails.exception?.description || d.result.exceptionDetails.text));
  else console.log(typeof res?.value === "string" ? res.value : JSON.stringify(res?.value ?? res));
  ws.close(); process.exit(0);
};
ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: b, awaitPromise: true, returnByValue: true, userGesture: true } }));
