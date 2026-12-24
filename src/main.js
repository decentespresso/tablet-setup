import { Pad, SAMSUNG, sleep } from "./aoa.js";
import { Tablet, findAdbDevice } from "./adb.js";
import { steps as clickSteps, connectAndAllow } from "./clickthrough.js";
import { Setup, fetchDecaid } from "./setup.js";
import { mtpInfo, judgeBeforeWizard, profileFor, PROFILES, variantFor, rememberVariant, guessVariant, variantName } from "./probe.js";
import { GAIN } from "./aoa.js";

// Where this page reads Decaid's latest release files. GitHub's download server doesn't let web
// pages read them, so they come through Decent's mirror (or the local test server).
const LOCAL = ["127.0.0.1", "localhost"].includes(location.hostname);
const DECAID_BASE = LOCAL ? "decaid/"
  : "https://fast.decentespresso.com/web/decentespresso/decaid/";
const HELP_APK = "decent-help.apk";

const $ = (id) => document.getElementById(id);
const dev = new URLSearchParams(location.search).has("dev");
// Stuck? If nothing happens for 5 minutes (longer during steps that are known to be slow), say how
// to get going again. The page itself never waits for ever: USB calls give up after a while.
const STUCK = "Nothing has happened for 5 minutes. Unplug the tablet and plug it back in. If that doesn't help: " +
  "restart the tablet (hold the side button and volume down, then tap Restart), plug it in and click the button again.";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// One page sets up several tablets at once: each gets its own card (status, red box, questions, log)
// and its own run. The USB keyboard, adb and the setup steps already keep each tablet apart by its
// serial number. One visible tab rather than a tab per tablet: Chrome slows the timers of hidden tabs
// to once a minute after 5 minutes, and the runs depend on their timing.
const runs = new Map();      // serial -> card, while a run is going

// Hidden while tablets are being set up (another tab in front, the window minimized): Chrome slows the
// page's timers, the page then takes the tablets for slow and waits, and a run that takes 45 minutes
// can take hours (2026-12-24: a tab in front of the page held two tablets on one step for an hour).
// Say so out loud, and in the tab's title, until the page is back in front; then say how long it was away.
const TITLE = document.title;
let hiddenAt = 0, hiddenNag = 0;
const HIDDEN_SAY = "Tablet setup is slowed down. Bring the tablet setup page back to the front.";
function sayAloud(text) { try { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text)); } catch {} }
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (!runs.size) return;
    hiddenAt = Date.now();
    document.title = "⚠ Bring this tab back to the front";
    sayAloud(HIDDEN_SAY);
    hiddenNag = setInterval(() => sayAloud(HIDDEN_SAY), 60000);
    for (const c of runs.values()) c.ui.log("!! this page is in the background: setup slows down until it's back in front");
  } else if (hiddenAt) {
    clearInterval(hiddenNag); document.title = TITLE;
    const min = Math.round((Date.now() - hiddenAt) / 60000); hiddenAt = 0;
    speechSynthesis.cancel();
    const away = min ? `${min} minute${min > 1 ? "s" : ""}` : "under a minute";
    $("banner").hidden = false;
    $("banner").textContent = `This page was in the background for ${away}, which slows the setup down. Keep it in front (as the tab you see) until the tablets are done.`;
    setTimeout(() => { $("banner").hidden = true; }, 30000);
    for (const c of runs.values()) { try { c.ui.log(`   page back in front after ${away}`); } catch {} }
  }
});

function makeCard(serial, name) {
  const old = document.querySelector(`.tablet[data-serial="${CSS.escape(serial)}"]`);
  if (old) old.remove();
  const el = document.createElement("section");
  el.className = "tablet"; el.dataset.serial = serial;
  el.innerHTML = `<header><b>${esc(name)}</b> <span class="serial">${esc(serial)}</span>
    <button class="secondary stop">Stop</button><button class="secondary close" hidden>Close</button></header>
    <div class="banner" hidden></div><div class="choice" hidden></div><div class="status"></div><pre class="log"></pre>`;
  $("tablets").prepend(el);
  const q = (c) => el.querySelector("." + c);
  q("close").onclick = () => el.remove();
  const card = { el, serial, warnings: [], lastLog: Date.now(), quietUntil: 0, watchdogShown: false };
  card.banner = (text) => { q("banner").hidden = !text; q("banner").textContent = text || ""; };
  card.status = (text, cls = "") => { q("status").textContent = text; q("status").className = "status " + cls; };
  card.finished = () => { q("close").hidden = false; q("stop").hidden = true; };
  // Stop this tablet's run only: from then on its every step fails at once (its log calls throw),
  // and its USB connections are closed, which ends any request it's waiting on.
  card.stopped = false; card.onStop = null;
  q("stop").onclick = () => { if (card.stopped) return; card.stopped = true; q("stop").disabled = true; card.banner(null); card.onStop?.(); };
  const ui = card.ui = {
    log(msg) {
      if (card.stopped) throw new Error("stopped");
      card.lastLog = Date.now();
      if (card.watchdogShown) { card.watchdogShown = false; card.banner(null); }
      const t = new Date().toTimeString().slice(0, 8), log = q("log");
      log.textContent += `${t} ${msg}\n`; log.scrollTop = log.scrollHeight; console.log(`[${serial}] ${msg}`);
    },
    say(title) { ui.log(`== ${title}`); card.status(title); },
    status(text) { card.status(text); },
    ok(msg) { ui.log(`   ✓ ${msg}`); },
    warn(msg) { ui.log(`   ! ${msg}`); card.warnings.push(msg); },
    warnings: () => [...card.warnings],
    replug() {
      // A screen that is off counts as locked, and a tablet with "Block USB connections while locked"
      // on refuses the keyboard then (2026-12-23): waking it is all it takes. Otherwise, a replug.
      card.banner("This tablet stopped answering over USB. Press its side button once, so its screen is on. Still nothing after a minute? Unplug its cable and plug it back in: the page carries on by itself.");
      ui.log("!! the tablet refuses the USB keyboard: press its side button once (screen on); if that doesn't help, unplug it and plug it back in");
    },
    replugDone() { card.banner(null); },
    stuck(msg) { card.banner(msg); ui.log("!! " + msg); },
    // Remember the Wi-Fi networks the tablet saw, for the Wi-Fi name list next time.
    sawNetworks(names) { localStorage.setItem("wifi-seen", JSON.stringify(names.slice(0, 40))); fillSeen(); },
    allowQuiet(ms) { card.quietUntil = Math.max(card.quietUntil, Date.now() + ms); },
  };
  // Ask the person running the page; resolves with the chosen key.
  card.choose = (question, options) => new Promise((resolve) => {
    const box = q("choice"); box.hidden = false;
    box.innerHTML = `<p>${esc(question)}</p>` + options.map(([k, t], i) => `<button data-k="${k}" class="${i ? "secondary" : ""}">${esc(t)}</button>`).join("");
    box.querySelectorAll("button").forEach((b) => (b.onclick = () => { box.hidden = true; box.innerHTML = ""; ui.log(`   chose: ${b.textContent}`); resolve(b.dataset.k); }));
  });
  return card;
}

// Leaving (or reloading) the page mid-run while a tablet is busy can crash Chrome: unplug first.
window.addEventListener("beforeunload", (e) => { if (runs.size) e.preventDefault(); });
navigator.usb?.addEventListener("disconnect", (e) => runs.get(e.device.serialNumber)?.ui.log("   (the tablet left USB)"));
setInterval(() => {
  for (const c of runs.values())
    if (!c.watchdogShown && Date.now() - c.lastLog > 5 * 60000 && Date.now() > c.quietUntil) { c.watchdogShown = true; c.banner(STUCK); }
}, 15000);
// The page's own red box, for messages that aren't about one tablet.
function banner(text) { $("banner").hidden = !text; $("banner").textContent = text || ""; }
// For test scripts: the newest card's log.
window.__log = () => document.querySelector(".tablet .log")?.textContent || "";

// A tablet or Samsung software this page doesn't know: say so and carry on. If a step then gets
// stuck, the page says what to do (John: always try, never ask "try anyway").
async function tryAnyway(ui, reason) {
  ui.warn(`${reason[0].toUpperCase() + reason.slice(1)}: trying anyway. If it gets stuck, the page says what to do.`);
}

// After a factory reset: wait for the tablet to leave USB, come back, and reach its first screen.
async function waitForReset(pad, serial, card) {
  const ui = card.ui;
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
  await pad.connect(); card.banner(null);
  pad.startKeepAwake();
}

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

const SETUP_STEPS = new Setup(null, {}, {}).steps.map(([k, t]) => [k, t]);
if (dev) {
  $("fromrow").hidden = false;
  // setup steps get an "s:" prefix: two names (settings, wifi) are both a setup screen and an adb step
  const names = [...clickSteps(null, {}).map(([k, t]) => [k, t]), ...SETUP_STEPS.map(([k, t]) => ["s:" + k, t])];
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

// A tablet this browser may already use and that has no box on the page yet (one that has just
// finished may still be plugged in); otherwise Chrome's list (it only opens right after a click).
// A test script's click can't open the list, so tablets this browser was allowed before are taken
// without it.
const hasCard = (serial) => !!document.querySelector(`.tablet[data-serial="${CSS.escape(serial)}"]`);
async function pickTablet() {
  const free = (await navigator.usb.getDevices()).find((x) => x.vendorId === SAMSUNG && !hasCard(x.serialNumber));
  if (free) return free;
  const d = await navigator.usb.requestDevice({ filters: [{ vendorId: SAMSUNG }] });
  if (runs.has(d.serialNumber)) throw new Error("that tablet is already being set up: pick another one");
  return d;
}

// Decaid and Decent Help, downloaded once for all the tablets of this page.
let downloads = null;
function download(log) {
  downloads ??= Promise.all([
    fetchDecaid(DECAID_BASE, log),
    fetch(HELP_APK).then((r) => { if (!r.ok) throw new Error("Decent Help app not found"); return r.arrayBuffer(); }).then((b) => new Uint8Array(b)),
  ]).catch((e) => { downloads = null; throw e; });
  return downloads;
}

$("start").onclick = async () => {
  if (!$("ssid").value.trim() && !LOCAL && !runs.size) {
    $("start").disabled = true;
    const k = await choose("No Wi-Fi is filled in. Without it the tablet can't get Samsung's software updates.",
      [["go", "Set it up without Wi-Fi"], ["back", "Go back and fill in Wi-Fi"]]);
    $("start").disabled = false;
    if (k === "back") { $("wifi").open = true; $("ssid").focus(); return; }
  }
  banner(null);
  if (picking) return;
  let d;
  picking = true;
  try { d = await pickTablet(); }               // first: Chrome only shows its list right after a click
  catch (e) { if (e.name !== "NotFoundError") banner(e.message || String(e)); return; }
  finally { picking = false; }
  const card = makeCard(d.serialNumber, d.productName || "Samsung tablet");
  runs.set(d.serialNumber, card);
  $("start").textContent = "Connect another tablet";
  try { await setUp(d, card, dev ? $("from").value : "welcome"); }
  finally { runs.delete(d.serialNumber); card.finished(); if (!runs.size) $("start").textContent = START; }
};
const START = $("start").textContent;
let picking = false;

// The page's own question (before any tablet is picked).
function choose(question, options) {
  return new Promise((resolve) => {
    const box = $("choice"); box.hidden = false;
    box.innerHTML = `<p>${esc(question)}</p>` + options.map(([k, t], i) => `<button data-k="${k}" class="${i ? "secondary" : ""}">${esc(t)}</button>`).join("");
    box.querySelectorAll("button").forEach((b) => (b.onclick = () => { box.hidden = true; box.innerHTML = ""; resolve(b.dataset.k); }));
  });
}

// The whole run for one tablet.
async function setUp(d, card, from) {
  const ui = card.ui, choose = card.choose;
  let pad = null, openTablet = null;
  ui.log(`tablet ${d.serialNumber} (${d.productName || "Samsung"})`);
  try {
    ui.say("Downloading Decaid and Decent Help");
    const [decaid, helpApk] = await download(ui.log);
    pad = new Pad(ui.log, { onReplug: ui.replug, onBack: ui.replugDone });
    pad.serial = d.serialNumber;
    window.__dev.pads[d.serialNumber] = pad;      // for debugging from the console
    card.onStop = () => { pad?.stopKeepAwake(); try { pad?.dev?.close(); } catch {} openTablet?.close(); card.setup?.t?.close(); };
    const startPad = async () => {
      await pad.connect(); card.banner(null);
      pad.startKeepAwake();
      await pad.do(() => pad.wake()); await sleep(1000); await pad.do(() => pad.wake()); await sleep(2000);   // screen on
    };
    let variant = "oneui8";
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
      // The computer's camera service (macOS ptpcamerad) may hold the interface for a moment: retry.
      for (let i = 0; i < 4 && !info; i++) {
        if (i) await sleep(3000);
        info = await mtpInfo(pad.dev).catch(() => null);
      }
      let guessed = null;
      if (info) { variant = variantFor(info); rememberVariant(d.serialNumber, variant); }
      else { [variant, guessed] = guessVariant(d.serialNumber); }
      card.variantGuess = guessed;
      const force = new URLSearchParams(location.search).get("oneui");   // testing: ?oneui=6 or 8
      if (force) variant = "oneui" + force;
      pad.gain = GAIN[variant];
      if (await findAdbDevice(d.serialNumber)) {
        // If the tablet asks "Allow USB debugging?", USB debugging is on, so it's past its setup
        // screens: never fall back to them then (their keys went into its home screen, 2026-12-22).
        const restart = clickSteps(pad, ui, variant).usbRestart;
        tablet = openTablet = await connectAndAllow(pad, d.serialNumber, ui, { quick: true, variant, restart }).catch((e) => {
          if (e.asked) throw e;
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
        await tryAnyway(ui, `${s.model} on Android ${s.android}: this setup was tested on Android ${profile.android.join(", ")} only`);
      ui.ok(`known tablet: ${profile.name}`); known = profile;
      // An erase keeps the Android version: its setup screens after the erase are this version's.
      if (s.android === "14") { variant = "oneui6"; pad.gain = GAIN.oneui6; }
      else if (s.android === "16") { variant = "oneui8"; pad.gain = GAIN.oneui8; }
      if (s.android === "14" || s.android === "16") rememberVariant(d.serialNumber, variant);
      if (s.setUp && from === "welcome") {
        const c = await choose("This tablet has already been set up.", [["erase", "Erase it and set it up again"], ["reapply", "Set it up again without erasing"], ["cancel", "Cancel"]]);
        if (c === "cancel") throw new Error("cancelled");
        if (c === "erase") {
          const why = probe.resetBlocker(s);
          if (why) throw new Error("can't erase it from here: " + why);
          ui.say("Factory reset");
          await probe.factoryReset(); await tablet.close(); tablet = null;
          await waitForReset(pad, d.serialNumber, card);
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
          if (!v.ok) await tryAnyway(ui, v.reason);
          if (v.ok) ui.ok(`known tablet and software: ${v.profile.name}`);
        } else {
          // The computer's own phone/camera service (macOS ptpcamerad, GNOME gvfs) often holds this USB
          // interface, so a failed read is common and says nothing about the tablet: carry on, and
          // check the model over adb once the setup screens are done.
          ui.log(`   couldn't read the model over USB (${mtpInfo.lastError || "no answer"}): carrying on, it's checked over adb after the setup screens`);
          if (card.variantGuess) ui.log(`   setup screens for ${variantName(variant)}: ${card.variantGuess}`);
          if (/claim/i.test(mtpInfo.lastError || ""))
            ui.log("   (something on this computer holds the tablet's USB: on Linux, GNOME's phone service; switch it off with: sudo chmod -x /usr/libexec/gvfsd-mtp /usr/libexec/gvfs-mtp-volume-monitor, then log out and in)");
        }
      }
      if (variant !== "oneui8") ui.log(`   setup screens: ${variant === "oneui6" ? "One UI 6 (Android 14)" : variant}`);
      const clicks = clickSteps(pad, ui, variant);
      // From an adb step ("s:..."): the tablet is past its setup screens, so none are clicked; adb is
      // connected below (it asks "Allow USB debugging?" again, or turns USB debugging on again).
      let ci = from?.startsWith("s:") ? clicks.length : clicks.findIndex(([k]) => k === from); if (ci < 0) ci = 0;
      for (const [, title, fn] of clicks.slice(ci)) { ui.say(title); await fn(); }
      ui.say("Connecting adb");
      const step = (key) => clicks.find(([k]) => k === key)[2];
      const redo = [
        ["turning it on again in Developer options", async () => { await pad.keys("meta+i"); await sleep(5000); await step("usb_debugging")(); }],
        ["Developer options isn't there yet: Build number first", async () => { await step("settings")(); await step("usb_debugging")(); }],
      ];
      tablet = openTablet = await connectAndAllow(pad, d.serialNumber, ui, { redo, variant, restart: clicks.usbRestart });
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
      decaid, helpApk, wifi: await wifiDetails(), skipOs: !$("osupdate").checked, forgetWifi: $("forget").checked, endPage: $("videos").checked,
      endPageUrl: new URLSearchParams(location.search).get("endpage") || undefined,   // to test a new ready.html
    });
    card.setup = setup;
    try { await setup.run(setupFrom); } finally { openTablet = setup.t; }
    ui.say("Done");
    const warnings = card.warnings;
    card.status(warnings.length ? `NOT READY: ${warnings.length} thing(s) to check (marked ! below)` : "Done: unplug the tablet", warnings.length ? "check" : "done");
    card.banner(null); ui.log("   Still to do by hand: pair the tablet with the Bengle in Decaid, then Decaid > Settings > Reset onboarding.");
    for (const w of warnings) ui.log(`   - ${w}`);
  } catch (e) {
    const why = card.stopped ? "you stopped it" : (e.message || String(e));
    card.stopped = false; ui.log("! stopped: " + why); card.status("Stopped: " + why);
    console.error(e);
  } finally {
    if (pad) await pad.release();
    if (openTablet) { await openTablet.close(); openTablet = null; }
  }
}
window.__dev = { Tablet, Setup, mtpInfo, Pad, pads: {}, runs, makeCard, log: (m) => console.log(m) };
