import { Pad, SAMSUNG, sleep } from "./aoa.js";
import { Tablet, findAdbDevice } from "./adb.js";
import { steps as clickSteps, connectAndAllow } from "./clickthrough.js";
import { Setup, fetchDecaid } from "./setup.js";
import { mtpInfo, judgeBeforeWizard, profileFor, PROFILES } from "./probe.js";

// Where this page reads Decaid's latest release files. GitHub's download server doesn't let web
// pages read them, so they come through Decent's mirror (or the local test server).
const LOCAL = ["127.0.0.1", "localhost"].includes(location.hostname);
const DECAID_BASE = LOCAL ? "decaid/"
  : "https://fast.decentespresso.com/web/decentespresso/decaid/";
const HELP_APK = "decent-help.apk";

const $ = (id) => document.getElementById(id);
const dev = new URLSearchParams(location.search).has("dev");
const warnings = [];
// Stuck? If nothing happens for 5 minutes (longer during steps that are known to be slow), say how
// to get going again. The page itself never waits for ever: USB calls give up after a while.
const STUCK = "Nothing has happened for 5 minutes. Unplug the tablet and plug it back in. If that doesn't help: " +
  "restart the tablet (hold the side button and volume down, then tap Restart), plug it in and click the button again.";
let lastLog = Date.now(), quietUntil = 0, watchdogShown = false;
const ui = {
  log(msg) {
    lastLog = Date.now();
    if (watchdogShown) { watchdogShown = false; banner(null); }
    const t = new Date().toTimeString().slice(0, 8);
    $("log").textContent += `${t} ${msg}\n`; $("log").scrollTop = $("log").scrollHeight; console.log(msg);
  },
  say(title) { ui.log(`== ${title}`); $("status").textContent = title; },
  ok(msg) { ui.log(`   ✓ ${msg}`); },
  warn(msg) { ui.log(`   ! ${msg}`); warnings.push(msg); },
  replug() {
    banner("The tablet stopped answering over USB. Unplug the tablet's cable and plug it back in: the page carries on by itself.");
    ui.log("!! the tablet refuses the USB keyboard: unplug it and plug it back in");
  },
  replugDone() { banner(null); },
  stuck(msg) { banner(msg); ui.log("!! " + msg); },
  // Remember the Wi-Fi networks the tablet saw, for the Wi-Fi name list next time.
  sawNetworks(names) { localStorage.setItem("wifi-seen", JSON.stringify(names.slice(0, 40))); fillSeen(); },
  allowQuiet(ms) { quietUntil = Math.max(quietUntil, Date.now() + ms); },
};
// Leaving (or reloading) the page mid-run while the tablet is busy can crash Chrome: unplug first.
window.addEventListener("beforeunload", (e) => { if (running) e.preventDefault(); });
navigator.usb?.addEventListener("disconnect", () => { if (running) ui.log("   (the tablet left USB)"); });
setInterval(() => {
  if (running && !watchdogShown && Date.now() - lastLog > 5 * 60000 && Date.now() > quietUntil) {
    watchdogShown = true; banner(STUCK);
  }
}, 15000);
// Ask the person running the page; resolves with the chosen key.
function choose(question, options) {
  return new Promise((resolve) => {
    const box = $("choice"); box.hidden = false;
    box.innerHTML = `<p>${question}</p>` + options.map(([k, t], i) => `<button data-k="${k}" class="${i ? "secondary" : ""}">${t}</button>`).join("");
    box.querySelectorAll("button").forEach((b) => (b.onclick = () => { box.hidden = true; box.innerHTML = ""; ui.log(`   chose: ${b.textContent}`); resolve(b.dataset.k); }));
  });
}

// A tablet or Samsung software this page doesn't know: say so and carry on. If a step then gets
// stuck, the page says what to do (John: always try, never ask "try anyway").
async function tryAnyway(reason) {
  ui.warn(`${reason[0].toUpperCase() + reason.slice(1)}: trying anyway. If it gets stuck, the page says what to do.`);
}

// After a factory reset: wait for the tablet to leave USB, come back, and reach its first screen.
async function waitForReset(pad, serial) {
  pad.stopKeepAwake();
  const present = async () => (await navigator.usb.getDevices()).some((x) => x.serialNumber === serial);
  for (let i = 0; i < 60 && (await present()); i++) await sleep(2000);
  ui.log("   the tablet is erasing itself (a few minutes)"); ui.allowQuiet(15 * 60000);
  for (let i = 0; i < 300 && !(await present()); i++) await sleep(2000);
  ui.log("   back on USB: waiting for the first setup screen (a few minutes)");
  const back = Date.now();
  // It drops off USB again while it starts up, and talking to it in that time jams its USB keyboard
  // until it's unplugged. So wait until it has stayed on USB for a full minute, counting every drop
  // (a short one fell between two looks at the device list, 2026-12-19 on the Mac).
  await pad.waitForQuietUsb(60000, 10 * 60000);
  // And at least 4 minutes after it came back: a first keyboard request 70 s after its last drop
  // still jammed it (2026-12-19, Mac), and tablets left a few minutes at the first screen never did.
  while (Date.now() - back < 4 * 60000) await sleep(5000);
  await sleep(10000);
  await pad.connect(); banner(null);
  pad.startKeepAwake();
}

function banner(text) { $("banner").hidden = !text; $("banner").textContent = text || ""; }
window.__log = () => $("log").textContent;

$("supported").textContent = PROFILES.map((p) => `${p.name} (${p.models.join(", ")})`).join("; ");

if (!navigator.usb) { $("unsupported").hidden = false; $("start").disabled = true; }

// Wi-Fi details and options live in this browser only.
// (localStorage, not a cookie: a cookie would go to the web server with every request)
const wifiSaved = () => { $("wifisaved").textContent = $("ssid").value.trim() ? "Saved in this browser" : "Kept in this browser only"; };
// Every Wi-Fi name and password used in this browser, so picking a known network fills in its password.
const known = () => { try { return JSON.parse(localStorage.getItem("wifi-known") || "{}"); } catch { return {}; } };
const remember = () => {
  const n = $("ssid").value.trim();
  if (n && $("pass").value) localStorage.setItem("wifi-known", JSON.stringify({ ...known(), [n]: $("pass").value }));
};
for (const id of ["ssid", "pass"]) {
  $(id).value = localStorage.getItem("wifi-" + id) || "";
  $(id).oninput = () => {
    if (id === "ssid" && known()[$("ssid").value.trim()] !== undefined) {
      $("pass").value = known()[$("ssid").value.trim()]; localStorage.setItem("wifi-pass", $("pass").value);
    }
    localStorage.setItem("wifi-" + id, $(id).value); wifiSaved();
  };
  $(id).onchange = remember;
}
remember();
wifiSaved();
// The Wi-Fi name list: networks a tablet saw here last time, plus "name*" for names ending in digits
// (decente01, decente02 -> decente*).
function fillSeen() {
  let names = [];
  try { names = JSON.parse(localStorage.getItem("wifi-seen") || "[]"); } catch {}
  const pats = [...new Set(names.map((n) => n.match(/^(.*?[^\d\s-_])[\s-_]*\d+$/)?.[1]).filter((p) => p && p.length >= 3).map((p) => p + "*"))];
  $("seen").innerHTML = "";
  for (const n of [...new Set([...Object.keys(known()), ...pats, ...names])]) { const o = document.createElement("option"); o.value = n; $("seen").append(o); }
}
fillSeen();

// Folded away when this browser already has Wi-Fi details, open when it has none.
const wifiTitle = () => {
  const n = $("ssid").value.trim();
  $("wifititle").textContent = n ? `Wi-Fi for the tablet: ${n} (saved in this browser)` : "Wi-Fi for the tablet";
};
$("wifi").open = !$("ssid").value.trim() || !$("pass").value;
wifiTitle(); $("ssid").addEventListener("input", wifiTitle);
$("showpass").onchange = () => { $("pass").type = $("showpass").checked ? "text" : "password"; };
for (const id of ["osupdate", "forget", "videos"]) { const v = localStorage.getItem("opt-" + id); if (v !== null) $(id).checked = v === "1"; $(id).onchange = () => localStorage.setItem("opt-" + id, $(id).checked ? "1" : "0"); }

const SETUP_STEPS = new Setup(null, ui, {}).steps.map(([k, t]) => [k, t]);
if (dev) {
  $("fromrow").hidden = false;
  // setup steps get an "s:" prefix: two names (settings, wifi) are both a setup screen and an adb step
  const names = [...clickSteps(null, ui).map(([k, t]) => [k, t]), ...SETUP_STEPS.map(([k, t]) => ["s:" + k, t])];
  $("from").innerHTML = names.map(([k, t]) => `<option value="${k}">${k}: ${t}</option>`).join("");
}

// Test runs on this computer: the Wi-Fi from the test server's wifi.conf when none is typed in.
async function wifiDetails() {
  let ssid = $("ssid").value.trim(), pass = $("pass").value;
  if (!ssid && LOCAL) {
    const r = await fetch("wifi.conf").catch(() => null);
    if (r?.ok) { const t = await r.text(); ssid = (t.match(/^WIFI_SSID=(.*)$/m) || [])[1]?.trim(); pass = (t.match(/^WIFI_PASS=(.*)$/m) || [])[1]; }
  }
  return { ssid, pass };
}

// A tablet this browser was allowed to use before only shows in getDevices() while it's plugged
// in, so once one has been picked, wait for it rather than open Chrome's picker again.
async function pickTablet() {
  const find = async () => (await navigator.usb.getDevices()).find((x) => x.vendorId === SAMSUNG);
  let d = await find();
  if (!d && localStorage.getItem("tabletPicked")) {
    banner("Plug the tablet in");
    const wait = new Promise((ok) => navigator.usb.addEventListener("connect", ok, { once: true }));
    const timeout = sleep(4000).then(() => null);
    while (!d) { await Promise.race([wait, timeout.then(() => sleep(2000))]); d = await find(); }
    banner(null);
  }
  if (!d) d = await navigator.usb.requestDevice({ filters: [{ vendorId: SAMSUNG }] });
  localStorage.setItem("tabletPicked", "1");
  ui.log(`tablet ${d.serialNumber} (${d.productName || "Samsung"})`);
  return d;
}

let running = false, openTablet = null;
$("start").onclick = async () => {
  if (running) return;
  if (!$("ssid").value.trim() && !LOCAL) {
    $("start").disabled = true;
    const k = await choose("No Wi-Fi is filled in. Without it the tablet can't get Samsung's software updates.",
      [["go", "Set it up without Wi-Fi"], ["back", "Go back and fill in Wi-Fi"]]);
    $("start").disabled = false;
    if (k === "back") { $("wifi").open = true; $("ssid").focus(); return; }
  }
  running = true; $("start").disabled = true; warnings.length = 0; banner(null);
  const from = dev ? $("from").value : "welcome";
  let pad = null;
  try {
    const d = await pickTablet();               // first: Chrome only shows its list right after a click
    ui.say("Downloading Decaid and Decent Help");
    const [decaid, helpApk] = await Promise.all([
      fetchDecaid(DECAID_BASE, ui.log),
      fetch(HELP_APK).then((r) => { if (!r.ok) throw new Error("Decent Help app not found"); return r.arrayBuffer(); }).then((b) => new Uint8Array(b)),
    ]);
    pad = new Pad(ui.log, { onReplug: ui.replug, onBack: ui.replugDone });
    pad.serial = d.serialNumber;
    window.__dev.pad = pad;      // for debugging from the console
    const startPad = async () => {
      await pad.connect(); banner(null);
      pad.startKeepAwake();
      await pad.do(() => pad.wake()); await sleep(1000); await pad.do(() => pad.wake()); await sleep(2000);   // screen on
    };

    let tablet = null, known = null, info = null, setupFrom = from?.startsWith("s:") ? from.slice(2) : "prepare";
    // A tablet with USB debugging on that already allows this browser: adb alone, no USB keyboard.
    // Every USB keyboard jam on a set-up tablet came on its first keyboard contact (minutes after a
    // reboot, or soon after a plug-in, 2026-12-18/19 on a Mac); adb needs no keyboard to check and
    // erase it.
    if (await findAdbDevice(d.serialNumber)) {
      ui.say("USB debugging is on: checking the tablet");
      tablet = openTablet = await Tablet.connect(d.serialNumber, ui.log, { timeoutMs: 20000, firstTryMs: 15000 }).catch(() => null);
      if (!tablet) ui.log("   adb doesn't answer by itself: trying with the USB keyboard");
    }
    if (!tablet) {
      await startPad();
      // Read the model over USB first, before adb touches the USB device (after a failed adb try the
      // read failed).
      info = await mtpInfo(pad.dev).catch(() => null);
      if (await findAdbDevice(d.serialNumber)) {
        tablet = openTablet = await connectAndAllow(pad, d.serialNumber, ui, { quick: true }).catch((e) => {
          ui.log(`   adb doesn't answer (${e.message}): going through the setup screens`); return null;
        });
      }
    }
    if (tablet) {
      const probe = new Setup(tablet, ui, {}), s = await probe.state();
      ui.log(`   ${s.model}, Android ${s.android}, build ${s.build}`);
      const profile = profileFor(s.model);
      if (!profile) throw new Error(`this is a ${s.model}: no setup is known for it`);
      if (!profile.android.includes(s.android))
        await tryAnyway(`${s.model} on Android ${s.android}: this setup was tested on Android ${profile.android.join(", ")} only`);
      ui.ok(`known tablet: ${profile.name}`); known = profile;
      if (s.setUp && from === "welcome") {
        const c = await choose("This tablet has already been set up.", [["erase", "Erase it and set it up again"], ["reapply", "Set it up again without erasing"], ["cancel", "Cancel"]]);
        if (c === "cancel") throw new Error("cancelled");
        if (c === "erase") {
          const why = probe.resetBlocker(s);
          if (why) throw new Error("can't erase it from here: " + why);
          ui.say("Factory reset");
          await probe.factoryReset(); await tablet.close(); tablet = null;
          await waitForReset(pad, d.serialNumber);
          setupFrom = "prepare";
        }
      }
    }
    if (!tablet) {
      if (known) ui.log("   (model and software already checked over adb before the erase)");
      else {
        ui.say("Identifying the tablet");
        if (info) {
          ui.log(`   ${info.model}, Samsung software ${info.firmware}`);
          const v = judgeBeforeWizard(info);
          if (!v.ok) await tryAnyway(v.reason);
          if (v.ok) ui.ok(`known tablet and software: ${v.profile.name}`);
        } else {
          // The computer's own phone/camera service (macOS ptpcamerad, GNOME gvfs) often holds this USB
          // interface, so a failed read is common and says nothing about the tablet: carry on, and
          // check the model over adb once the setup screens are done.
          ui.log(`   couldn't read the model over USB (${mtpInfo.lastError || "no answer"}): carrying on, it's checked over adb after the setup screens`);
        }
      }
      const clicks = clickSteps(pad, ui);
      let ci = clicks.findIndex(([k]) => k === from); if (ci < 0) ci = 0;
      for (const [, title, fn] of clicks.slice(ci)) { ui.say(title); await fn(); }
      ui.say("Connecting adb");
      const step = (key) => clicks.find(([k]) => k === key)[2];
      const redo = [
        ["turning it on again in Developer options", async () => { await pad.keys("meta+i"); await sleep(5000); await step("usb_debugging")(); }],
        ["Developer options isn't there yet: Build number first", async () => { await step("settings")(); await step("usb_debugging")(); }],
      ];
      tablet = openTablet = await connectAndAllow(pad, d.serialNumber, ui, { redo });
      if (!known && !info) {
        const s = await new Setup(tablet, ui, {}).state(), profile = profileFor(s.model);
        ui.log(`   ${s.model}, Android ${s.android}, build ${s.build}`);
        if (!profile) throw new Error(`this is a ${s.model}: no setup is known for it`);
        if (!profile.android.includes(s.android)) ui.warn(`${s.model} on Android ${s.android}: this setup was tested on Android ${profile.android.join(", ")} only`);
        else ui.ok(`known tablet: ${profile.name}`);
      }
    }
    ui.ok("adb works: USB debugging is on and this browser is allowed");
    await pad.release(); pad = null;

    const setup = new Setup(tablet, ui, {
      decaid, helpApk, wifi: await wifiDetails(), skipOs: !$("osupdate").checked, forgetWifi: $("forget").checked, videos: $("videos").checked,
    });
    try { await setup.run(setupFrom); } finally { openTablet = setup.t; }
    ui.say("Done");
    $("status").className = "done";
    $("status").textContent = warnings.length ? `Done, with ${warnings.length} thing(s) to check (marked ! below)` : "Done: unplug the tablet";
    ui.log("   Still to do by hand: pair the tablet with the Bengle in Decaid, then Decaid > Settings > Reset onboarding.");
    for (const w of warnings) ui.log(`   - ${w}`);
  } catch (e) {
    ui.log("! stopped: " + (e.message || e)); $("status").textContent = "Stopped: " + (e.message || e);
    console.error(e);
  } finally {
    if (pad) await pad.release();
    if (openTablet) { await openTablet.close(); openTablet = null; }
    running = false; $("start").disabled = false;
  }
};
window.__dev = { Tablet, Setup, mtpInfo, Pad, log: ui.log };
