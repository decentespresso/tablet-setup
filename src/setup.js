// The adb part of the setup: a port of setup-bengle-tablet.sh, samsung-update.py,
// chrome-firstrun.py and tidy-home.py (see bengle-tablet-setup-knowledge.md for the why of each).
import { sleep } from "./aoa.js";
import { Tablet } from "./adb.js";
import { profileFor, buildKey } from "./probe.js";
import { dump, all, attr, bounds, centre, label, appName, screen, tap, tapText, tapMenu, longPress } from "./ui.js";

const DEVICE_NAME = "Decent Tablet";
const SCREEN_TIMEOUT_MS = 600000;          // 10 min, on battery
const LAUNCHER = "com.sec.android.app.launcher";
const DIM = 25;    // screen brightness during the setup (of 255): saves the battery on a computer's USB port
const KEEP = ["Decaid", "Decent Help"];
const POSITIONS = { "Decaid": [330, 302], "Decent Help": [330, 882] };   // left of the machine in the wallpaper
const TILES = ["decentespresso.com", "decentespresso.com/support", "decentespresso.com/help", "decentespresso.com/contact"];

// Removed for the user only (pm uninstall --user 0): reversible, a factory reset brings them back.
// Kept: Play Store, Chrome, Camera, My Files, Settings, Google Play services, keyboard, launcher.
export const BLOAT = [
  // installers that keep adding apps in the first minutes online: first
  "com.samsung.android.app.omcagent", "com.rsupport.rs.activity.rsupport.aas2",
  // no use on a Wi-Fi tablet that only runs Decaid
  "com.samsung.android.dialer", "com.samsung.android.app.contacts", "com.samsung.android.messaging",
  "com.sec.android.gallery3d", "com.sec.android.app.samsungapps",
  // partner apps
  "com.netflix.mediaclient", "com.netflix.partner.activation", "com.spotify.music",
  "com.microsoft.office.outlook", "com.microsoft.office.officehubrow", "com.microsoft.skydrive", "com.microsoft.appmanager",
  "com.facebook.katana", "com.facebook.appmanager", "com.facebook.services", "com.facebook.system", "com.linkedin.android",
  // Google apps
  "com.google.android.apps.messaging", "com.google.android.gm", "com.google.android.youtube",
  "com.google.android.apps.youtube.music", "com.google.android.videos", "com.google.android.apps.photos",
  "com.google.android.apps.docs", "com.google.android.apps.maps", "com.google.android.apps.tachyon",
  "com.google.android.apps.googleassistant", "com.google.android.apps.subscriptions.red",
  "com.google.android.keep", "com.google.android.calendar", "com.google.android.apps.magazines",
  // Samsung extras
  "com.sec.android.app.sbrowser", "com.samsung.android.app.spage", "com.samsung.android.game.gamehome",
  "com.samsung.android.game.gametools", "com.samsung.sree", "com.samsung.android.voc", "com.samsung.android.app.notes",
  "com.sec.android.app.voicenote", "com.sec.android.app.kidshome", "com.samsung.android.kidsinstaller",
  "com.samsung.android.calendar", "com.samsung.android.app.reminder", "com.sec.android.app.shealth",
  "com.samsung.android.tvplus", "com.samsung.android.oneconnect", "com.samsung.android.app.tips",
  "com.samsung.android.arzone", "com.samsung.android.galaxy", "com.sec.android.easyMover",
  "com.samsung.android.smartswitchassistant", "com.samsung.android.app.watchmanagerstub",
  "com.samsung.android.bixby.agent", "com.samsung.android.bixby.wakeup", "com.samsung.android.visionintelligence",
  "com.samsung.android.app.routines", "com.samsung.android.mobileservice",
  "com.samsung.android.homemode",   // Daily Board
  "com.sec.android.app.clockpackage", "com.sec.android.app.popupcalculator", "com.samsung.android.app.parentalcare",
  "com.samsung.android.stickercenter", "com.samsung.android.game.gos", "com.samsung.android.galaxycontinuity",
  "com.google.android.googlequicksearchbox", "com.sec.android.daemonapp",   // Google app, Weather widget
];

// Quote a value for the tablet's shell.
const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
// "decent*" -> /^decent.*$/
const globRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");

export async function sha256hex(bytes) {
  const h = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The latest Decaid, checksum-verified. base: where decaid-android-latest.apk and
// decaid-latest-SHA256SUMS.txt can be read by this page.
export async function fetchDecaid(base, log) {
  const sums = await (await fetch(base + "decaid-latest-SHA256SUMS.txt", { cache: "no-store" })).text();
  const want = (sums.match(/^([0-9a-f]{64})\s+\*?decaid-android-latest\.apk$/m) || [])[1];
  if (!want) throw new Error("no checksum for decaid-android-latest.apk in the release");
  log("downloading the latest Decaid");
  const apk = new Uint8Array(await (await fetch(base + "decaid-android-latest.apk", { cache: "no-store" })).arrayBuffer());
  if ((await sha256hex(apk)) !== want) throw new Error("Decaid checksum mismatch");
  log(`Decaid ready (${(apk.length / 1048576).toFixed(1)} MB, checksum ok)`);
  return apk;
}

// Shown on the tablet at the end, with a sound: see Setup.endPage.
export const END_PAGE = "https://decentespresso.github.io/tablet-setup/ready.html";

export class Setup {
  // t: Tablet; ui: {log, ok, warn, say}; opts: {decaid: bytes, helpApk: bytes, wifi: {ssid, pass},
  // skipOs, forgetWifi}
  constructor(t, ui, opts) { this.t = t; this.ui = ui; this.o = opts; }

  get steps() {
    return [
      ["prepare", "Prepare", this.prepare], ["wifi", "0. Wi-Fi", this.wifi],
      ["osupdate", "1. Samsung OS update", this.osUpdate], ["bloat", "2. Removing bloatware", this.removeBloat],
      ["decaid", "3. Decaid", this.installDecaid], ["help", "4. Help icon and wallpaper", this.helpAndWallpaper],
      ["settings", "5. Settings", this.settings], ["settle", "5b. Waiting for background app installs", this.settle],
      ["chrome", "5c. Chrome ready to use", this.chrome], ["home", "6. Home screen: only Decaid and Decent Help", this.home],
      ["finish", "7. Wi-Fi, reboot, final check", this.finish],
    ];
  }

  async run(from = "prepare") {
    const steps = this.steps; let i = steps.findIndex((s) => s[0] === from); if (i < 0) i = 0;
    for (const [, title, fn] of steps.slice(i)) { this.ui.say(title); await fn.call(this); }
  }

  sh(c) { return this.t.sh(c); }
  run_(c) { return this.t.run(c); }
  async put(ns, key, val) { await this.run_(`settings put ${ns} ${key} ${q(val)}`); }
  async get(ns, key) { try { return (await this.sh(`settings get ${ns} ${key}`)).trim(); } catch { return ""; } }
  async check(ns, key, val, what) {
    (await this.get(ns, key)) === String(val) ? this.ui.ok(what) : this.ui.warn(`not set: ${what} (${ns} ${key} should be ${val})`);
  }
  async packages() { return new Set((await this.sh("pm list packages")).split("\n").map((l) => l.replace("package:", "").trim()).filter(Boolean)); }

  // After a reboot: wait for adb (same tablet) and for Android to finish booting.
  async reconnect(waitMs = 30000) {
    await this.t.close(); await sleep(waitMs);
    this.ui.allowQuiet?.(10 * 60000);
    this.t = await Tablet.connect(this.t.serial, this.ui.log, { timeoutMs: 30 * 60000 });
    while ((await this.sh("getprop sys.boot_completed").catch(() => "")).trim() !== "1") await sleep(3000);
  }

  // ---- what state is the tablet in? ------------------------------------------------------------
  async state() {
    const accounts = [...(await this.sh("dumpsys account").catch(() => "")).matchAll(/Account \{name=[^,]*, type=([^}]+)\}/g)].map((m) => m[1]);
    return {
      model: (await this.sh("getprop ro.product.model")).trim(),
      android: (await this.sh("getprop ro.build.version.release")).trim(),
      build: (await this.sh("getprop ro.build.display.id")).trim(),
      setUp: (await this.get("secure", "user_setup_complete")) === "1",
      noPin: /verified successfully/i.test(await this.sh("locksettings verify 2>&1").catch(() => "")),
      samsungAccount: accounts.includes("com.osp.app.signin"),
      googleAccount: accounts.includes("com.google"),
    };
  }

  // Why a factory reset from here would stop at a password prompt, or "" if nothing is in the way.
  resetBlocker(s) {
    if (s.samsungAccount) return "a Samsung account is signed in: remove it first (Settings > Accounts and backup > Manage accounts)";
    if (!s.noPin) return "a screen lock PIN, password or pattern is set: remove it first (Settings > Lock screen > Screen lock type > None)";
    return "";
  }

  // Samsung's Reset page (Settings$ResetDashboardFragmentActivity: FactoryResetActivity itself needs
  // the MASTER_CLEAR permission). Its right-hand column has a "Factory data reset" shortcut (scroll
  // the column to reach it); that page has a Reset button, then "Delete all". All found by text.
  // The tablet then erases itself and restarts on the first setup screen (adb is gone).
  async factoryReset() {
    await this.run_("input keyevent WAKEUP"); await this.run_("am force-stop com.android.settings");
    await this.run_("am start -n 'com.android.settings/.Settings$ResetDashboardFragmentActivity'"); await sleep(4000);
    let onResetPage = false;
    for (let i = 0; i < 15; i++) {
      const nodes = await screen(this.t);
      if (nodes.some((n) => /password|PIN|pattern/i.test(n.text) && /enter|confirm|verify/i.test(n.text)))
        throw new Error("the tablet asks for a password or PIN before resetting: remove the screen lock or account first");
      if (await tapText(this.t, nodes, "Delete all")) { this.ui.ok("factory reset started: the tablet erases itself and restarts"); return; }
      if (onResetPage) {
        const btn = nodes.find((n) => n.text === "Reset" && n.y > 200);
        if (btn) { await tap(this.t, btn.x, btn.y); await sleep(2500); }
        else { await this.run_("input swipe 960 1000 960 300 400"); await sleep(1500); }   // a long list of apps to uninstall pushes Reset below the fold
        continue;
      }
      const fdr = nodes.find((n) => n.text === "Factory data reset" && n.y > 200);
      if (fdr) { await tap(this.t, fdr.x, fdr.y); onResetPage = true; await sleep(3000); continue; }
      await this.run_("input swipe 1437 1000 1437 300 400"); await sleep(1500);   // scroll the shortcuts column
    }
    throw new Error("couldn't get through Settings > Factory data reset");
  }

  // ---- prepare ---------------------------------------------------------------------------------
  async prepare() {
    const model = await this.sh("getprop ro.product.model");
    this.ui.log(`Tablet ${this.t.serial}: ${model}, Android ${await this.sh("getprop ro.build.version.release")}, build ${await this.sh("getprop ro.build.display.id")}`);
    await this.waitForCharge();
    await this.put("system", "screen_brightness_mode", 0); await this.put("system", "screen_brightness", DIM);   // 100% at the end
    if (!model.startsWith("SM-X21")) this.ui.warn(`written for the Galaxy Tab A9+ (SM-X210/X216); this is a ${model}`);
    await this.run_("svc power stayon usb");
    // "Block USB connections while locked" (Settings > Security and privacy > More security
    // settings): on, Samsung refuses the page's USB keyboard whenever the screen is off or locked,
    // and the keyboard is what answers "Allow USB debugging?" and taps through Settings. On on a tablet
    // set up by hand (X210XXUDEZGF, 2026-12-23): the keyboard worked once, then never after the
    // screen went dark. adb isn't blocked, so turn it off here, for the rest of this run and any later one.
    if ((await this.get("secure", "block_usb_lock")) === "1") {
      await this.put("secure", "block_usb_lock", 0);
      // X210XXSEEZK3 refuses that from adb ("Invalid command; no put performed", 2026-12-23): flip
      // the switch in Settings > Security and privacy > More security settings instead.
      if ((await this.get("secure", "block_usb_lock")) === "1") await this.blockUsbLockByScreen();
      await this.check("secure", "block_usb_lock", 0, "USB keyboard allowed while the screen is locked (Block USB connections while locked: off)");
    }
    // A tablet set up offline has a stale clock; joining Wi-Fi corrects it, which would make this
    // page's adb key look weeks unused and expire at the next reboot. 0 = never expire.
    await this.put("global", "adb_allowed_connection_time", 0);
  }

  async blockUsbLockByScreen() {
    this.ui.log("   (switching off Block USB connections while locked in Settings)");
    await this.run_("input keyevent WAKEUP"); await this.run_("wm dismiss-keyguard");
    await this.run_("am start -a android.settings.SECURITY_SETTINGS"); await sleep(3000);
    let opened = false;
    for (let i = 0; i < 8 && !opened; i++) {
      if ((opened = await tapText(this.t, await screen(this.t).catch(() => []), "More security settings"))) break;
      await this.run_("input swipe 960 900 960 300 400"); await sleep(1200);
    }
    if (opened) {
      await sleep(2500);
      for (let i = 0; i < 4; i++) {
        if (await tapText(this.t, await screen(this.t).catch(() => []), "Block USB connections while locked")) break;
        await this.run_("input swipe 960 900 960 300 400"); await sleep(1200);
      }
      await sleep(1500);
    }
    await this.run_("input keyevent HOME");
  }

  async wifiUp() { return /Wifi is connected to/.test(await this.sh("cmd wifi status").catch(() => "")); }

  // ---- 0. Wi-Fi --------------------------------------------------------------------------------
  // Networks the tablet can see: [{name, rssi, flags}], strongest first (one entry per name).
  async scan() {
    await this.run_("svc wifi enable"); await sleep(3000);
    await this.run_("cmd wifi start-scan"); await sleep(4000);
    const best = new Map();
    for (const line of (await this.sh("cmd wifi list-scan-results").catch(() => "")).split("\n").slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 6) continue;
      const rssi = parseInt(f[2]), name = f.slice(4, -1).join(" "), flags = f[f.length - 1];
      if (name && (!best.has(name) || rssi > best.get(name).rssi)) best.set(name, { name, rssi, flags });
    }
    const all = [...best.values()].sort((a, b) => b.rssi - a.rssi);
    if (all.length) this.ui.sawNetworks?.(all.map((n) => n.name));   // the page offers them next time
    return all;
  }

  // Join a network through Settings > Wi-Fi, by on-screen text (Samsung Android 14, 2026-12-21).
  async wifiByScreen(name, pass) {
    this.ui.log("   (joining through the Wi-Fi screen)");
    await this.run_("input keyevent WAKEUP");
    await this.run_("am start -a android.settings.WIFI_SETTINGS"); await sleep(4000);
    let typed = false;
    for (let i = 0; i < 12 && !typed; i++) {
      const doc = await dump(this.t, 3), nodes = all(doc);
      const field = nodes.find((n) => /EditText/.test(attr(n, "class")));
      const deny = nodes.find((n) => attr(n, "text") === "Deny");          // Samsung Keyboard's first-use question
      if (deny) { const [x, y] = centre(deny); await tap(this.t, x, y); await sleep(1500); continue; }
      if (field) {
        const [x, y] = centre(field); await tap(this.t, x, y); await sleep(800);
        await this.run_(`input text ${q(pass.replace(/ /g, "%s"))}`); await sleep(800);
        await this.run_("input keyevent BACK"); await sleep(1200);             // hide the keyboard
        const go = all(await dump(this.t, 3)).find((n) => attr(n, "text") === "Connect");
        if (go) { const [cx, cy] = centre(go); await tap(this.t, cx, cy); }
        typed = true; break;
      }
      const net = nodes.find((n) => attr(n, "text") === name);
      if (net) { const [x, y] = centre(net); await tap(this.t, x, y); await sleep(3000); continue; }
      await this.run_("input swipe 860 1400 860 600 300"); await sleep(1500);  // further down the list
    }
    await sleep(3000);
    await this.run_("input keyevent HOME");
  }

  async wifi() {
    const { ssid, pass } = this.o.wifi || {};
    if (!ssid || !pass) {
      await this.scan().catch(() => {});
      if (!(await this.wifiUp())) this.ui.warn("no Wi-Fi details: the OS update and Chrome's Decent tiles are skipped");
      return;
    }
    this.ui.log(`joining ${ssid}`);   // the password is never shown
    const re = globRe(ssid);
    let cands = [];
    for (let i = 0; i < 3 && !cands.length; i++) cands = (await this.scan()).filter((n) => re.test(n.name));
    if (!cands.length) cands = [{ name: ssid, flags: "[WPA2-PSK]" }];   // hidden, or an exact name
    for (const c of cands) {
      const sec = /PSK/.test(c.flags) ? "wpa2" : /SAE/.test(c.flags) ? "wpa3" : "wpa2";
      this.ui.log(`   trying ${c.name} (${sec})`);
      const said = await this.sh(`cmd wifi connect-network ${q(c.name)} ${sec} ${q(pass)} 2>&1`).catch((e) => e.message);
      // Samsung's Android 14 refuses this to adb ("Uid 2000 does not have access"): use the Wi-Fi screen.
      if (/SecurityException|does not have access/.test(said)) await this.wifiByScreen(c.name, pass);
      for (let i = 0; i < 15 && !(await this.wifiUp()); i++) await sleep(2000);
      if (await this.wifiUp()) { this.ui.ok(`Wi-Fi connected to ${c.name}`); return; }
      await this.forgetWifi();
    }
    this.ui.warn(`Wi-Fi didn't connect to any ${ssid} network (check the password)`);
  }


  async forgetWifi() {
    const ids = new Set((await this.sh("cmd wifi list-networks").catch(() => "")).split("\n").slice(1).map((l) => l.trim().split(/\s+/)[0]).filter((x) => /^\d+$/.test(x)));
    for (const id of ids) await this.run_(`cmd wifi forget-network ${id}`);
  }

  // ---- 1. Samsung OS update (port of samsung-update.py) -----------------------------------------
  // Samsung's server can hold the next update back until the post-update intro is done: three OEM
  // tablets stopped at One UI 7 DYD9 with "nothing more" even after a restart, and once the intro
  // was clicked through the next update was offered (2026-12-22). So after a round that installed
  // something, finish the intro and check again, until a round installs nothing.
  async osUpdate() {
    for (let round = 0; round < 5; round++) {
      if (round) this.ui.log("   intro done: checking Samsung for a further update");
      this.installs = 0;
      await this.osUpdateOnly();
      await this.finishUpdateIntro();
      if (!this.installs) break;
    }
    // Not on the newest known build yet: ask Samsung again a few times, with a restart in between
    for (let t = 0; t < 3 && (await this.behindLatest()); t++) {
      this.ui.log(`   still on ${await this.buildNow()}, older than ${await this.latest()}: restarting and asking Samsung again`);
      await this.t.reboot(); this.ui.allowQuiet?.(10 * 60000);
      await this.reconnect(15000); await sleep(60000);
      await this.run_("svc power stayon usb");
      this.installs = 0;
      await this.osUpdateOnly();
      await this.finishUpdateIntro();
    }
    if (await this.behindLatest())
      this.ui.warn(`Samsung didn't offer ${await this.latest()} (still on ${await this.buildNow()}): automatic updates stay on so the tablet updates itself; or run the setup again from the OS update`);
  }

  async buildNow() { return (await this.sh("getprop ro.build.display.id")).trim(); }
  async latest() { return profileFor((await this.sh("getprop ro.product.model").catch(() => "")).trim())?.latest || ""; }
  // true when the profile names a newer build than the tablet has
  async behindLatest() {
    const latest = await this.latest();
    return !!latest && buildKey(await this.buildNow()) < buildKey(latest);
  }

  // A major update (Android 15 to 16, One UI 8) leaves Samsung's own intro to click through
  // ("Welcome, One UI 8.0: Start", Samsung account: More, Skip, Side button: Next, "You're all set
  // up!": Home). Until then user_setup_complete is 0 and HOME goes nowhere ("Not going home because
  // user setup is in progress"), so the home screen step can't work. Seen 2026-12-18, X210 S9DYJ5 to U9EYL4.
  async finishUpdateIntro() {
    const done = async () => (await this.sh("settings get secure user_setup_complete")).trim() === "1";
    if (await done()) return;
    this.ui.log("   the update left Samsung's intro screens open: clicking through them");
    const WORDS = ["Start", "Next", "Continue", "Agree", "Accept", "Skip", "Done", "Finish", "OK", "Got it", "Later", "Not now", "No thanks", "Home", "More"];
    // The update step leaves Software update open on top of the intro, and HOME can't close it
    // while setup is incomplete (One UI 6 to 7, 2026-12-21): close Settings, and use BACK below.
    // the intro's own screens: also Settings (One UI 8's "Side button" screen is a Settings activity),
    // so Settings is closed once before the loop, never inside it
    const INTRO = /SecSetupWizard|com\.osp\.app\.signin|setupwizard|com\.android\.settings|launcher/i;
    const top = async () => ((await this.sh("dumpsys activity activities 2>/dev/null | grep -m1 topResumedActivity").catch(() => "")).match(/u0 ([\w.]+)\//) || [])[1] || "";
    await this.run_("am force-stop com.android.settings"); await sleep(1500);
    await this.run_("input keyevent HOME"); await sleep(3000);
    for (let i = 0; i < 20 && !(await done()); i++) {
      const front = await top();
      if (front && !INTRO.test(front)) { await this.run_(`am force-stop ${front}`); await sleep(2000); }
      const nodes = await screen(this.t);
      const hit = WORDS.map((w) => nodes.find((n) => (n.text || n.desc).toLowerCase() === w.toLowerCase())).find(Boolean);
      if (hit) { this.ui.log(`   ${hit.text || hit.desc}`); await tap(this.t, hit.x, hit.y); }
      else await this.run_(`input keyevent ${i % 2 ? "HOME" : "BACK"}`);
      await sleep(3000);
    }
    if (await done()) this.ui.ok("update intro finished: Home works again");
    else this.ui.warn("Samsung's update intro is still open: press Home on the tablet and go through its screens");
  }

  async osUpdateOnly() {
    if (this.o.skipOs) { this.ui.log("   skipped"); return; }
    if (!(await this.wifiUp())) { this.ui.warn("no Wi-Fi: OS update skipped"); return; }
    if ((await this.sh("pm list packages -d").catch(() => "")).includes("package:com.wssyncmldm")) {
      if (!(await this.behindLatest())) { this.ui.ok(`OS updates frozen by an earlier setup: staying on ${await this.buildNow()}`); return; }
      // frozen on an old build (the first OEM tablets stopped at EYL4, 2026-12-22): turn updates back on
      this.ui.log(`   OS updates were frozen on ${await this.buildNow()}, older than ${await this.latest()}: turning them back on`);
      for (const a of ["com.wssyncmldm", "com.sec.android.soagent", "com.samsung.android.app.updatecenter"]) await this.run_(`pm enable --user 0 ${a}`);
      await sleep(5000);
    }
    const OPEN = "com.android.settings/.Settings$SoftwareUpdateSettingLaunchActivity";
    const build = async () => (await this.sh("getprop ro.build.display.id")).trim();
    const openPage = async () => {
      await this.run_("input keyevent WAKEUP"); await this.run_("wm dismiss-keyguard");
      await this.run_(`am start -n '${OPEN}'`); await sleep(3000);
      for (let i = 0; i < 8; i++) {
        const nodes = await screen(this.t);
        if (await tapText(this.t, nodes, "Download and install")) return true;
        // the next update may already be downloaded in the background: "Update ready to install"
        // with Install now (One UI 6 -> 7, 2026-12-21). The loop below taps it.
        if (nodes.some((n) => n.text === "Install now")) return true;
        // after an update's restart Settings may first say "Software update is available": Later | Open
        if (nodes.some((n) => /software update is available/i.test(n.text)) && (await tapText(this.t, nodes, "Open"))) { await sleep(3000); continue; }
        await sleep(2000);
      }
      return false;
    };
    this.noChange = 0;
    const start = Date.now(); let installs = 0, last = "", lastCheck = Date.now(), checks = 0;
    this.ui.log(`   build ${await build()}`);
    // right after the update apps are turned back on the page can open without its button: retry once
    const retry = async () => { await this.run_("am force-stop com.android.settings"); await sleep(5000); return openPage(); };
    if (!(await openPage()) && !(await retry())) { this.ui.warn("couldn't find 'Download and install' in Settings > Software update"); return; }
    let texts = "";
    while (Date.now() - start < 90 * 60000) {
      try {
        await sleep(5000);
        const nodes = await screen(this.t); texts = nodes.map((n) => n.text).join(" | ");
        if (/software is up to date/i.test(texts)) { this.ui.ok(`software is up to date (build ${await build()}, ${installs} update(s) installed)`); await this.run_("input keyevent HOME"); return; }
        if (await tapText(this.t, nodes, "Install now")) {
          await sleep(3000);
          // below 20% Samsung refuses: "Low battery ... at least 20%" (2026-12-21: the setup took that
          // for a restart and tapped Install now six times). Charge first, screen dimmed.
          if (await tapText(this.t, await screen(this.t), "OK")) {
            const level = async () => +(((await this.sh("dumpsys battery").catch(() => "")).match(/level: (\d+)/) || [])[1] || 0);
            this.ui.log(`   battery ${await level()}%: Samsung needs 20% to install; charging to 25% first`);
            await this.run_("settings put system screen_brightness 10");
            // a computer's USB port gives ~0.5 A: a tablet at 18% stayed at 18% for an hour (2026-12-21)
            const t0 = Date.now();
            while ((await level()) < 25 && Date.now() - t0 < 15 * 60000) await sleep(60000);
            await this.run_(`settings put system screen_brightness ${DIM}`);
            if ((await level()) < 20) { this.ui.warn(`battery still ${await level()}%: no OS update. Charge the tablet on a wall charger, then run the setup again`); return; }
            this.ui.log(`   battery ${await level()}%`);
            if (!(await openPage())) { this.ui.warn("couldn't reopen Software update after charging"); return; }
            continue;
          }
          const before = await build(); installs++; this.installs = installs;
          this.ui.log(`   installing update ${installs}: the tablet restarts, this takes several minutes`);
          this.ui.allowQuiet?.(30 * 60000);
          await this.reconnect(60000); await sleep(20000);
          await this.run_("svc power stayon usb");
          const after = await build();
          this.ui.log(`   rebooted: ${before} -> ${after}`);
          if (after === before && ++this.noChange >= 2) { this.ui.warn(`the update didn't install twice (still ${after}): Settings > Software update, by hand`); return; }
          checks = 0;
          if (!(await openPage())) { this.ui.warn("couldn't reopen Software update after the reboot"); return; }
          continue;
        }
        if (nodes.some((n) => n.text === "Download and install") && Date.now() - lastCheck > 30000) {
          // Android 16 sometimes just comes back to this page, with no "up to date" message: after
          // 3 checks that found nothing, take it as up to date
          if (++checks > 3) {
            // Samsung may hold the next update back until the post-update intro is done: osUpdate()
            // finishes the intro and asks again (2026-12-22)
            this.ui.ok(`no further update offered (build ${await build()}, ${installs} update(s) installed)`); await this.run_("input keyevent HOME"); return;
          }
          await tapText(this.t, nodes, "Download and install"); lastCheck = Date.now(); this.ui.log("   checking for more updates"); continue;
        }
        for (const l of ["Download", "Resume", "Retry", "OK"]) if (await tapText(this.t, nodes, l)) { this.ui.log(`   tapped ${l}`); break; }
        const m = texts.match(/(\d+)%/);
        const state = m ? `downloading ${m[1]}%` : (texts.includes("Checking") ? "checking" : "");
        if (state && state !== last) { this.ui.log(`   ${state}`); last = state; }
      } catch (e) {
        // Samsung can start installing by itself once the download finishes: the tablet restarts with
        // no Install now tap, and the next command times out (two new OEM tablets, 2026-12-21).
        if (!/didn't finish|disconnect|closed|transfer|device/i.test(String(e?.message || e))) throw e;
        this.ui.log("   the tablet restarted by itself (installing): waiting for it");
        const before = await build().catch(() => ""); installs++; this.installs = installs;
        this.ui.allowQuiet?.(30 * 60000);
        await this.reconnect(60000); await sleep(20000);
        await this.run_("svc power stayon usb");
        this.ui.log(`   rebooted: now ${await build()}`);
        checks = 0;
        if (!(await openPage())) { this.ui.warn("couldn't reopen Software update after the reboot"); return; }
      }
    }
    this.ui.warn("OS update didn't finish in 90 min: Settings > Software update > Download and install");
  }

  // ---- 2. bloatware --------------------------------------------------------------------------
  async removeBloat() {
    const have = await this.packages(); let n = 0;
    for (const p of BLOAT) {
      if (!have.has(p)) continue;
      if (/Success/.test(await this.sh(`pm uninstall -k --user 0 ${p}`).catch(() => ""))) { n++; this.ui.log(`   - ${p}`); }
    }
    this.ui.ok(`${n} apps removed`);
  }

  // Install an app over adb without Google Play Protect stopping it. Once the tablet is online, Play
  // Protect can ask "Send app for a security check?" for an app from outside the Play Store, and the
  // install waits on that question (Decent Help, 2026-12-19, SM-X210 Android 16). So turn off its
  // check of adb installs for the install, and press "Don't send" should the question come anyway.
  async install(bytes, name, flags) {
    const before = (await this.sh("settings get global verifier_verify_adb_installs").catch(() => "")).trim();
    await this.run_("settings put global verifier_verify_adb_installs 0").catch(() => {});
    await this.run_("settings put global package_verifier_user_consent -1").catch(() => {});
    let done = false;
    const watch = (async () => {
      while (!done) {
        await sleep(4000); if (done) break;
        const nodes = await screen(this.t).catch(() => []);
        const hit = ["Don't send", "Don\u2019t send", "Install anyway"].map((w) => nodes.find((n) => (n.text || n.desc) === w)).find(Boolean);
        if (hit && !done) { this.ui.log(`   Play Protect asked about ${name}: ${hit.text || hit.desc}`); await tap(this.t, hit.x, hit.y); }
      }
    })();
    try { return await this.t.install(bytes, name, flags); }
    finally {
      done = true; await watch;
      if (before && before !== "null" && before !== "0") await this.run_(`settings put global verifier_verify_adb_installs ${before}`).catch(() => {});
    }
  }

  // ---- 3. Decaid -----------------------------------------------------------------------------
  async installDecaid() {
    this.ui.log("   " + await this.install(this.o.decaid, "decaid.apk", "-r -g"));
    const pkgs = await this.packages();
    this.decaidPkg = pkgs.has("net.tadel.reaprime") ? "net.tadel.reaprime" : [...pkgs].find((p) => /decaid/i.test(p)) || "net.tadel.reaprime";
    const ver = ((await this.sh(`dumpsys package ${this.decaidPkg}`)).match(/versionName=(\S+)/) || [])[1];
    this.ui.ok(`${this.decaidPkg} ${ver || ""}`);
    // "Display over other apps": needed before an app may open itself at boot (decaid#1411).
    if ((await this.sh(`dumpsys package ${this.decaidPkg}`)).includes("android.permission.SYSTEM_ALERT_WINDOW")) {
      await this.run_(`appops set ${this.decaidPkg} SYSTEM_ALERT_WINDOW allow`);
      /allow/.test(await this.sh(`appops get ${this.decaidPkg} SYSTEM_ALERT_WINDOW`)) ? this.ui.ok("Decaid may open itself at boot") : this.ui.warn("couldn't allow Decaid to display over other apps");
    }
  }

  // ---- 4. Help app + wallpaper ---------------------------------------------------------------
  async helpAndWallpaper() {
    this.ui.log("   " + await this.install(this.o.helpApk, "decent-help.apk"));
    await this.run_("logcat -c");
    await this.run_("am start -W -n com.decentespresso.help/.SetWallpaperActivity --ez lock true");
    await sleep(2000);
    /wallpaper set/.test(await this.sh("logcat -d -s DecentHelp:I")) ? this.ui.ok("wallpaper set (home and lock screen)") : this.ui.warn("wallpaper not set");
  }

  // ---- 5. Settings ---------------------------------------------------------------------------
  async settings() {
    // Right after the bloatware step removes Samsung Internet, the browser role can take a while to
    // settle: on two tablets set up by hand (2026-12-23) a check at once said "not Chrome", yet Chrome
    // was the default when looked at later. So ask again for up to 20 s, and say what Android said.
    let holder = "";
    for (let i = 0; i < 10; i++) {
      await this.run_("cmd role add-role-holder android.app.role.BROWSER com.android.chrome");
      holder = (await this.sh("cmd role get-role-holders android.app.role.BROWSER").catch((e) => "error: " + e.message)).trim();
      if (holder === "com.android.chrome") break;
      await sleep(2000);
    }
    holder === "com.android.chrome" ? this.ui.ok("Chrome is the default browser")
      : this.ui.warn(`set Chrome as default browser by hand: Settings > Apps > Choose default apps > Browser app (the default is ${holder || "none"})`);
    (await this.packages()).has("com.samsung.android.homemode") ? this.ui.warn("Daily Board still installed") : this.ui.ok("Daily Board off");
    await this.put("system", "screen_off_timeout", SCREEN_TIMEOUT_MS);
    await this.check("system", "screen_off_timeout", SCREEN_TIMEOUT_MS, `screen turns off after ${SCREEN_TIMEOUT_MS / 60000} min idle (on battery)`);
    await this.put("global", "stay_on_while_plugged_in", 3); await this.check("global", "stay_on_while_plugged_in", 3, "screen stays on while charging");
    await this.run_("locksettings set-disabled true");
    (await this.sh("locksettings get-disabled").catch(() => "")).trim() === "true" ? this.ui.ok("no lock screen") : this.ui.warn("lock screen still on");
    await this.sideButtonPowerMenu();
    // dim for the rest of the setup; 100% comes in the last step (at 100% a full run took a tablet on
    // a laptop's USB port from 57% to 22%, 2026-12-21)
    await this.put("system", "screen_brightness_mode", 0); await this.put("system", "screen_brightness", DIM);
    await this.run_("cmd media_session volume --stream 3 --set 0"); await this.run_("cmd media_session volume --stream 1 --set 0"); this.ui.ok("media and system volume 0");
    await this.put("global", "taskbar_recent_apps_enabled", 0); await this.check("global", "taskbar_recent_apps_enabled", 0, "no recent apps in the dock");
    // "This app is using the full screen..." over Decaid the first time it hides the buttons
    // (seen on One UI 6, 2026-12-21): mark it as already seen.
    await this.put("secure", "immersive_mode_confirmations", "confirmed");
    await this.check("secure", "immersive_mode_confirmations", "confirmed", "no full-screen notice over Decaid");
    // Landscape, always: a tablet standing upright turned to portrait after the setup screens, and
    // every home-screen position below is for landscape (2026-12-21). 1 = turned 90 degrees.
    await this.lockLandscape();
    await this.check("system", "user_rotation", 1, "screen locked in landscape");
    await this.freezeUpdates();
    await this.put("global", "device_name", DEVICE_NAME); await this.put("system", "device_name", DEVICE_NAME); await this.put("secure", "bluetooth_name", DEVICE_NAME);
    await this.run_("svc bluetooth disable"); await sleep(2000); await this.run_("svc bluetooth enable"); await sleep(4000);
    const bt = ((await this.sh("dumpsys bluetooth_manager").catch(() => "")).match(/^\s*name:\s*(.*)$/m) || [])[1]?.trim();
    bt === DEVICE_NAME ? this.ui.ok(`named "${DEVICE_NAME}", Bluetooth on`) : this.ui.warn(`Bluetooth name is "${bt}", not "${DEVICE_NAME}"`);
    await this.run_(`am force-stop ${LAUNCHER}`);
  }

  // ---- 5b. wait for Play/Samsung background installs, then remove again ------------------------
  async settle() {
    let last = [...(await this.packages())].sort().join(), still = 0;
    this.ui.allowQuiet?.(16 * 60000);
    for (let i = 0; i < 90 && still < 180; i++) {
      await sleep(10000);
      const now = [...(await this.packages())].sort().join();
      if (now === last) still += 10; else { still = 0; last = now; this.ui.log("   (new apps arrived, waiting)"); }
    }
    await this.removeBloat();
  }

  // ---- 5c. Chrome first run (port of chrome-firstrun.py) ---------------------------------------
  async chrome() {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (await this.chromeFirstRun()) return;
      this.ui.log("   (Chrome's first-run screens are slow: restarting Chrome)");
      await this.run_("am force-stop com.android.chrome"); await sleep(2000);
    }
    this.ui.warn("Chrome's first-run screens didn't finish: open Chrome once, choose 'Stay signed out' (or 'Use without an account')");
    await this.run_("input keyevent HOME");
  }

  async chromeFirstRun() {
    // "Stay signed out": Chrome 14x (factory EZK3 tablets, 2026-12-22); "Use without an account" before it.
    const ANSWERS = ["Use without an account", "Stay signed out", "No thanks", "No, thanks", "Got it", "Google", "Set as default", "Continue", "More"];
    const DONE = ["Customize and control Google Chrome", "Signed out. Opens options to sign in."];
    await this.run_("monkey -p com.android.chrome -c android.intent.category.LAUNCHER 1"); await sleep(5000);
    for (let i = 0; i < 30; i++) {
      const nodes = await screen(this.t);
      if (await this.closeQuickPanelTip(nodes)) continue;
      if (nodes.some((n) => n.text === "Open in Incognito tab")) { await this.run_("input keyevent BACK"); await sleep(1000); continue; }
      if (nodes.some((n) => DONE.includes(n.desc) || /control Google Chrome/.test(n.desc || ""))) {   // also "Customise" (British English)
        this.ui.ok("Chrome set up (no account, notifications off)");
        await this.chromeTiles(); await this.chromeNewTab();
        await this.run_("input keyevent HOME");
        return true;
      }
      for (const a of ANSWERS) if (await tapText(this.t, nodes, a)) { this.ui.log(`   Chrome: ${a}`); break; }
      await sleep(3000);
    }
    return false;
  }

  // Side button long press: the power-off menu instead of Gemini. Writing the values Settings writes
  // is not enough: Samsung's KeyCustomizationInfoManager keeps its own copy and puts it back at every
  // start (power_button_long_press back to 103, "digital assistant", which was removed: holding the
  // button did nothing; factory-EZK3 SM-X210s, 2026-12-22). Choosing it on Settings' own page updates
  // that copy too: pick Digital assistant, then Power off menu, and read the page back.
  async sideButtonPowerMenu() {
    const page = async () => {
      const nodes = all(await dump(this.t));
      const radios = nodes.filter((n) => attr(n, "class") === "android.widget.RadioButton");
      const radioFor = (text) => {
        const t = nodes.find((n) => attr(n, "text") === text); if (!t) return null;
        const y = centre(t)[1];
        return [...radios].sort((a, b) => Math.abs(centre(a)[1] - y) - Math.abs(centre(b)[1] - y))[0] || null;
      };
      return { assistant: radioFor("Digital assistant"), off: radioFor("Power off menu") };
    };
    let done = false;
    for (let i = 0; i < 3 && !done; i++) {
      try {
        await this.run_("input keyevent WAKEUP"); await this.run_("input keyevent BACK"); await sleep(800);
        await this.run_("input keyevent HOME"); await sleep(1000);
        await this.run_("am start -a com.samsung.android.intent.action.SIDE_KEY_LONG_PRESS_SETTINGS");
        await sleep(3000);
        const { assistant, off } = await page();
        if (!assistant || !off) continue;
        await tap(this.t, ...centre(assistant)); await sleep(2000);
        await tap(this.t, ...centre(off)); await sleep(2000);
        done = attr((await page()).off || { getAttribute: () => "" }, "checked") === "true";
      } catch (e) { this.ui.log(`   side button page: ${e.message}`); }
    }
    await this.run_("input keyevent HOME");
    done && (await this.get("global", "power_button_long_press")) === "1"
      ? this.ui.ok("side button long press opens the power-off menu")
      : this.ui.warn("side button long press: couldn't choose the power-off menu (Settings > Advanced features > Side button)");
  }

  async tapId(rid) {
    const n = all(await dump(this.t)).find((x) => attr(x, "resource-id") === `com.android.chrome:id/${rid}`);
    if (n) await tap(this.t, ...centre(n));
    return !!n;
  }

  async declinePrompts() {
    for (let i = 0; i < 6; i++) {
      const n = await screen(this.t);
      if (await tapText(this.t, n, "More")) { await sleep(1000); continue; }
      if ((await tapText(this.t, n, "No thanks")) || (await tapText(this.t, n, "Got it"))) { this.ui.log("   Chrome: declined a prompt"); await sleep(1500); continue; }
      break;
    }
  }

  // New-tab tiles come from Chrome's most-visited history: type each address a decreasing number
  // of times so they come out in TILES order.
  async chromeTiles() {
    if (!/1 received/.test(await this.sh("ping -c1 -W3 decentespresso.com").catch(() => ""))) { this.ui.log("   ! no internet: skipped the Decent tiles in Chrome"); return; }
    for (let rank = 0; rank < TILES.length; rank++) {
      for (let k = 0; k < TILES.length - rank; k++) {
        if (!(await this.tapId("url_bar"))) await this.tapId("search_box_text");
        await sleep(1000);
        await this.run_(`input text ${TILES[rank]}`); await this.run_("input keyevent ENTER"); await sleep(5000);
        await this.declinePrompts();
      }
    }
    for (let i = 0; i < 30; i++) { await this.run_("input keycombination 113 51"); await sleep(400); }   // Ctrl+W every tab
    await this.run_("am force-stop com.android.chrome");
    await this.run_("monkey -p com.android.chrome -c android.intent.category.LAUNCHER 1"); await sleep(5000);
    await this.declinePrompts();
  }

  async chromeNewTab() {
    await this.run_("input keycombination 113 48"); await sleep(6000);   // Ctrl+T
    for (let i = 0; i < 4; i++) { if (!(await tapText(this.t, await screen(this.t), "No thanks"))) break; this.ui.log("   Chrome: No thanks"); await sleep(1500); }
    let removed = 0;   // default shortcut tiles ("Name: host"), except decentespresso.com
    for (let i = 0; i < 16; i++) {
      const tile = (await screen(this.t)).find((n) => /^[^:]+: \S+\.\S+$/.test(n.desc) && !n.desc.endsWith(": decentespresso.com"));
      if (!tile) break;
      await this.run_(`input swipe ${tile.x} ${tile.y} ${tile.x + 1} ${tile.y + 1} 1000`); await sleep(1300);
      if (await tapText(this.t, await screen(this.t), "Remove")) { removed++; await sleep(1500); }
      else { await this.run_("input keyevent BACK"); await sleep(1000); break; }
    }
    this.ui.ok(`removed ${removed} default shortcut tiles from Chrome's new-tab page`);
    await this.declinePrompts();
    await tap(this.t, 1866, 1074); await sleep(2000);                    // pencil: customize
    if (await tapText(this.t, await screen(this.t), "Discover feed")) {
      await sleep(1500);
      const sw = all(await dump(this.t)).find((n) => attr(n, "class") === "android.widget.Switch");
      if (sw && attr(sw, "checked") === "true") { await tap(this.t, ...centre(sw)); await sleep(1000); }
      this.ui.ok("Discover feed off");
      await this.run_("input keyevent BACK"); await sleep(800);
    }
    await this.run_("input keyevent BACK"); await sleep(1000);
    const tiles = (await screen(this.t)).filter((n) => n.desc.endsWith(": decentespresso.com")).map((n) => n.desc.split(":")[0].slice(0, 30));
    this.ui.ok(`Chrome tiles: ${tiles.join(", ") || "none"}`);
  }

  // ---- 6. Home screen (port of tidy-home.py) ---------------------------------------------------
  async goHome() {
    await this.run_("input keyevent HOME"); await sleep(600); await this.run_("input keyevent HOME"); await sleep(1200);
    await this.closeQuickPanelTip();
    await this.closeTips();
  }

  // Samsung's first-use tip over an open notification panel: "Notifications | Quick settings ...
  // Swipe down from the top-right corner of the screen to open the quick settings panel ... OK".
  // It came up in the Chrome step and held Chrome's first-run screens for 3 minutes (R9TY403PDKZ,
  // 2026-12-23, camera). Tap OK and close the panel. nodes: from screen(); read now if not given.
  async closeQuickPanelTip(nodes) {
    nodes ??= await screen(this.t).catch(() => []);
    if (!nodes.some((n) => /quick settings panel/i.test(n.text || ""))) return false;
    this.ui.log("   (closing Samsung's notification-panel tip)");
    await tapText(this.t, nodes, "OK"); await sleep(1000);
    await this.run_("cmd statusbar collapse"); await sleep(1000);
    return true;
  }

  // Samsung's launcher tips ("Show multiple apps together", ...) pop up after the launcher reset and
  // cover the home screen: nothing was removed from it while one was up (2026-12-23). Close them.
  async closeTips() {
    const doc = await dump(this.t, 2).catch(() => null);
    const close = doc && all(doc).find((n) => attr(n, "package") === LAUNCHER
      && (/^Close tips?$/i.test(attr(n, "content-desc")) || attr(n, "resource-id").endsWith(":id/close")));
    if (!close) return false;
    this.ui.log("   (closing a Samsung tip)");
    await tap(this.t, ...centre(close)); await sleep(1000);
    return true;
  }

  homeItems(doc) {
    return all(doc).filter((n) => {
      if (attr(n, "package") !== LAUNCHER || attr(n, "long-clickable") !== "true") return false;
      const rid = attr(n, "resource-id");
      const isIcon = rid.endsWith("/icon") || rid.endsWith("/folder_icon_view");
      const isWidget = [...n.getElementsByTagName("node")].some((c) => attr(c, "class").endsWith("AppWidgetHostView"));
      return isIcon || isWidget;
    });
  }

  pageCount(doc) {
    for (const n of all(doc)) { const m = attr(n, "content-desc").match(/Page \d+ of (\d+)/); if (m) return +m[1]; }
    return 1;
  }

  async clearPage() {
    const stuck = new Set();
    for (let i = 0; i < 40; i++) {
      const todo = this.homeItems(await dump(this.t)).filter((n) => !stuck.has(label(n)));
      if (!todo.length) return stuck;
      const n = todo[0], name = label(n) || "widget";
      let removed = false;
      for (let a = 0; a < 2 && !removed; a++) {
        await longPress(this.t, ...centre(n), 1200 + 600 * a);
        if (await tapMenu(this.t, await dump(this.t), "Remove", "Remove from Home")) removed = true;
        else { await this.run_("input keyevent BACK"); await sleep(800); }
      }
      if (removed) this.ui.log(`   - removed ${name}`); else { this.ui.log(`   ! no Remove option for ${name}`); stuck.add(label(n)); }
    }
    return stuck;
  }

  async clearAllPages() {
    for (let i = 0; i < 8; i++) {
      await this.goHome(); await this.clearPage();
      if (this.pageCount(await dump(this.t)) <= 1) break;
      await this.run_("input swipe 1700 500 200 500 250"); await sleep(1200);
      await this.clearPage();
    }
  }

  async openAppList() {
    for (let i = 0; i < 3; i++) {
      await this.goHome();
      await this.run_("input swipe 960 1000 960 250 300"); await sleep(2000);
      const doc = await dump(this.t);
      if (all(doc).some((n) => appName(n) === "Settings")) return doc;
    }
    return null;
  }

  async motion(kind, x, y) { await this.run_(`input motionevent ${kind} ${Math.round(x)} ${Math.round(y)}`); }

  async dragFromAppList(name, x, y) {
    const doc = await this.openAppList();
    const node = all(doc).find((n) => appName(n) === name && attr(n, "package") === LAUNCHER);
    if (!node) { this.ui.log(`   ! ${name} not found in the app list`); await this.goHome(); return; }
    const [x1, y1] = centre(node);
    // hold: the app list gives way to the home screen. One UI 6 (Android 14) needs longer: after 1.4 s
    // the drag stayed in the app list and the launcher was left stuck mid-drag (2026-12-21).
    await this.motion("DOWN", x1, y1); await sleep((await this.release()) === "14" ? 2500 : 1400);
    await this.motion("MOVE", x1 + 40, y1 + 40); await sleep(1200);
    for (let i = 1; i <= 10; i++) { await this.motion("MOVE", x1 + 40 + (x - x1 - 40) * i / 10, y1 + 40 + (y - y1 - 40) * i / 10); await sleep(60); }
    await sleep(1000); await this.motion("UP", x, y); await sleep(1800);
    await this.goHome(); await sleep(1500);
    this.ui.log(`   + ${name} dragged to the home screen`);
  }

  byId(doc, rid) { return all(doc).find((n) => attr(n, "resource-id").endsWith("/" + rid)); }

  // Something later in the run turned auto-rotate back on (all three laptop tablets, 2026-12-21),
  // so this runs again before the home screen and after the last reboot.
  // Samsung won't install an OS update below 20%, and the setup runs the screen at full brightness.
  // The earliest the battery can be read is now (adb): below MIN, wait here with the screen off, which
  // is what lets a computer's ~0.5 A USB port charge it (at full brightness one stayed at 18% for an
  // hour, 2026-12-21). John: wait and say so, rather than go on and fail later.
  async waitForCharge(MIN = 30) {
    const level = async () => +(((await this.sh("dumpsys battery").catch(() => "")).match(/ level: (\d+)/) || [])[1] || -1);
    let bat = await level();
    if (bat < 0) return;
    if (bat >= MIN) { this.ui.log(`   battery ${bat}%`); return; }
    this.ui.say(`Charging: battery ${bat}%, waiting for ${MIN}%`);
    this.ui.log(`   the screen goes off while it charges here; the setup carries on by itself at ${MIN}%`);
    // Decaid (left open by an earlier run) keeps the screen awake at full brightness: close it, and
    // put the screen out again whenever it comes back on (2026-12-21: three tablets lost charge here)
    await this.run_("am force-stop net.tadel.reaprime"); await this.run_("input keyevent HOME");
    await this.run_("svc power stayon false"); await this.run_("settings put system screen_brightness 1");
    const screenOff = async () => {
      if (/mWakefulness=Awake/.test(await this.sh("dumpsys power | grep -m1 mWakefulness=").catch(() => ""))) await this.run_("input keyevent SLEEP");
    };
    await screenOff();
    const t0 = Date.now(); let last = bat;
    while (bat < MIN) {
      this.ui.allowQuiet?.(10 * 60000);
      await sleep(60000);
      await screenOff();
      bat = await level();
      const mins = Math.round((Date.now() - t0) / 60000);
      this.ui.status?.(`Charging: battery ${bat}%, waiting for ${MIN}% (${mins} min so far)`);
      if (bat !== last) { this.ui.log(`   battery ${bat}%`); last = bat; }
      // not charging at all: say so once an hour
      if (mins > 0 && mins % 60 === 0) this.ui.log(`   still under ${MIN}% after ${mins} min: this USB port may be too weak. Stop, charge the tablet on a wall charger, then start again`);
    }
    await this.run_("svc power stayon usb"); await this.run_("input keyevent WAKEUP"); await this.run_("wm dismiss-keyguard");
    this.ui.ok(`battery ${bat}%: going on`);
  }

  // Frozen on the firmware the OS update step just installed: Samsung's update apps off, so the
  // tablet never offers, downloads or installs a new One UI (John, 2026-12-21: new versions break
  // the setup). Reversible: pm enable, or a factory reset.
  async freezeUpdates() {
    // never freeze an old build: leave updates on so Samsung can still bring it up to date
    if (await this.behindLatest()) { this.ui.warn(`automatic OS updates left on: ${await this.buildNow()} is older than ${await this.latest()}`); return; }
    const apps = ["com.wssyncmldm", "com.sec.android.soagent", "com.samsung.android.app.updatecenter"];
    for (const a of apps) await this.sh(`pm disable-user --user 0 ${a} 2>&1`).catch(() => "");
    const off = new Set((await this.sh("pm list packages -d").catch(() => "")).split("\n").map((l) => l.trim().replace(/^package:/, "")));
    const left = apps.filter((a) => !off.has(a));
    left.length ? this.ui.warn(`automatic OS updates still on (${left.join(", ")})`) : this.ui.ok(`automatic OS updates off (frozen on ${(await this.sh("getprop ro.build.display.id")).trim()})`);
  }

  // What the screen really shows, not only the setting: Decaid turns auto-rotate back on as it starts
  // (2026-12-21), and a tablet lying flat can then turn to portrait. Run after Decaid is open.
  async checkLandscape() {
    await sleep(5000);
    if ((await this.get("system", "accelerometer_rotation")) === "1") this.ui.log("   auto-rotate was on again after Decaid started: turning it off");
    await this.lockLandscape(); await sleep(3000);
    const cur = (await this.sh("dumpsys window displays").catch(() => "")).match(/cur=(\d+)x(\d+)/);
    if (!cur) this.ui.warn("couldn't read which way the screen is turned: check it shows landscape");
    else if (+cur[1] > +cur[2]) this.ui.ok(`screen shows landscape (${cur[1]}x${cur[2]})`);
    else this.ui.warn(`the screen shows portrait (${cur[1]}x${cur[2]}): hold the tablet sideways, then Settings > Display, turn Auto rotate off`);
  }

  async lockLandscape() { await this.put("system", "accelerometer_rotation", 0); await this.put("system", "user_rotation", 1); }

  async release() {
    if (!this.androidRelease) this.androidRelease = (await this.sh("getprop ro.build.version.release").catch(() => "")).trim();
    return this.androidRelease;
  }

  // One UI 6: y 1000 is the page dots there, so press the empty middle (2026-12-21).
  async editMode() {
    await this.goHome();
    const [x, y] = (await this.release()) === "14" ? [960, 500] : [250, 1000];
    await longPress(this.t, x, y, 1300); return dump(this.t);
  }

  async tidyPages() {
    let doc = await this.editMode();
    for (let i = 0; i < 4; i++) {          // media page (Google Discover) off
      const sw = this.byId(doc, "minus_one_switch");
      if (!sw || attr(sw, "checked") !== "true") break;
      const [x1, y1, x2, y2] = bounds(sw);
      if (!(x1 < 960 && 960 < x2)) await tap(this.t, ...centre(sw)); else await tap(this.t, x2 - 28, (y1 + y2) >> 1);
      await sleep(1400); doc = await dump(this.t);
    }
    const sw = this.byId(doc, "minus_one_switch");
    sw && attr(sw, "checked") === "true" ? this.ui.log("   ! media page (Google Discover) still on") : this.ui.log("   - media page (Google Discover) off");
    for (let i = 0; i < 6; i++) {          // delete empty pages
      await this.goHome();
      if (this.pageCount(await dump(this.t)) <= 1) break;
      await this.editMode();
      await this.run_("input swipe 1700 500 300 500 300"); await sleep(1500);
      doc = await dump(this.t);
      const trash = all(doc).find((n) => { if (!attr(n, "resource-id").endsWith("/delete_page_layout")) return false; const [a, , b] = bounds(n); return a < 960 && 960 < b; });
      const hasApps = all(doc).some((n) => {
        if (attr(n, "package") !== LAUNCHER || !attr(n, "text").trim()) return false;
        const rid = attr(n, "resource-id"); if (!(rid.endsWith("/icon") || rid.endsWith("/folder_icon_view"))) return false;
        const [a, , b] = bounds(n); return (a < 960 && 960 < b) || (500 < (a + b) / 2 && (a + b) / 2 < 1420);
      });
      if (!trash || hasApps) { this.ui.log("   ! extra page isn't empty; left it"); break; }
      await tap(this.t, ...centre(trash)); await sleep(1200);
      await tapMenu(this.t, await dump(this.t), "Delete", "Remove"); await sleep(1000);
      this.ui.log("   - empty page deleted");
    }
    await this.goHome();
  }

  drawerItems(doc) {
    const items = [];
    for (const n of all(doc)) {
      const t = attr(n, "text");
      if (!t || t === "Search" || attr(n, "package") !== LAUNCHER) continue;
      const [x1, y1, x2, y2] = bounds(n);
      // cells: One UI 8 ~180 wide, One UI 6 262
      if (x2 - x1 >= 150 && x2 - x1 <= 280 && y1 > 80 && y2 < 1000) items.push({ row: Math.floor(y1 / 100), x1, t, n });
    }
    return items.sort((a, b) => a.row - b.row || a.x1 - b.x1);
  }

  // Reorder in the app list: a short press, a quick move and an early release. On X210XXSEEZK3 (One
  // UI 8) drag()'s 1 s press, or its 2.5 s wait at the target, closes the list and picks the icon up
  // onto the home screen instead, and the order never changes (2026-12-23, R9TY403P6ED: 3 of 3 moved).
  async listDrag(x, y, tx, ty) {
    await this.motion("DOWN", x, y); await sleep(400);
    for (let i = 1; i <= 10; i++) await this.motion("MOVE", x + (tx - x) * i / 10, y + (ty - y) * i / 10);
    await sleep(700); await this.motion("UP", tx, ty); await sleep(1500);
  }

  async drag(x, y, tx, ty) {
    await this.motion("DOWN", x, y); await sleep(1000);
    for (let i = 1; i <= 10; i++) { await this.motion("MOVE", x + (tx - x) * i / 10, y + (ty - y) * i / 10); await sleep(60); }
    await sleep(1500); await this.motion("MOVE", tx + 2, ty + 2); await sleep(1000);
    await this.motion("UP", tx, ty); await sleep(1500);
  }

  async tidyDrawer() {
    this.ui.log("   tidying the app list");
    let doc = await this.openAppList();
    if (!doc) { this.ui.log("   ! couldn't open the app list"); return false; }
    const real = new Set();
    for (let i = 0; i < 40; i++) {
      const todo = this.drawerItems(doc).filter((it) => !real.has(it.t));
      if (!todo.length) break;
      const { t, n } = todo[0];
      await longPress(this.t, ...centre(n));
      const menu = new Set(all(await dump(this.t)).map((m) => (attr(m, "content-desc") || attr(m, "text")).split(",")[0]));
      if (t === "Pending…" && menu.has("Uninstall")) {
        await tapMenu(this.t, await dump(this.t), "Uninstall"); await sleep(1500); await tapMenu(this.t, await dump(this.t), "OK"); await sleep(2000);
        this.ui.log("   - cancelled a queued install");
      } else if (menu.has("Delete") || menu.has("Delete folder")) {      // One UI 6 says "Delete folder"
        await tapMenu(this.t, await dump(this.t), "Delete", "Delete folder"); await sleep(1200); await tapMenu(this.t, await dump(this.t), "Delete"); await sleep(1500);
        this.ui.log(`   - dissolved the ${t} folder`);
      } else if (menu.has("Remove")) {
        await tapMenu(this.t, await dump(this.t), "Remove"); await sleep(1200);
        this.ui.log(`   - removed leftover icon ${t}`);
      } else { real.add(t); await this.run_("input keyevent BACK"); await sleep(800); }
      doc = await dump(this.t);
    }
    // Decaid first, Decent Help second. Open the app list first: the BACK that closed the last menu
    // above can close the list too, and the home screen (where both already sit in order) then looked
    // like a list needing no move (2026-12-23: Decent Help stayed last on two tablets).
    let names = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const [slot, name] of KEEP.entries()) {
        const items = this.drawerItems((await this.openAppList()) || await dump(this.t)), have = items.map((i) => i.t);
        if (!have.includes(name) || have.indexOf(name) === slot) continue;
        const [x1, y1, , y2] = bounds(items[slot].n);
        // The quick reorder first; the slow drag older firmware needed on the second try.
        await this[attempt ? "drag" : "listDrag"](...centre(items[have.indexOf(name)].n), x1 + 10, (y1 + y2) >> 1);
      }
      // One UI 6: after a reorder drag the launcher can stay frozen mid-drag (the moved icon missing):
      // restarting it shows the new order.
      await this.run_("am force-stop com.sec.android.app.launcher"); await sleep(3000);
      // A drag that holds still too long in the app list drops the app on the home screen instead, and
      // the list closes: open it again before reading it.
      names = this.drawerItems((await this.openAppList()) || await dump(this.t)).map((i) => i.t);
      if (names[0] === "Decaid" && names[1] === "Decent Help") break;
    }
    this.ui.log(`   app list: ${names.join(", ")}`);
    return names[0] === "Decaid" && names[1] === "Decent Help" && !names.includes("Pending…");
  }

  // Decaid or Decent Help icons on the home screen that aren't where they were put (a reorder drag in
  // the app list can drop a second copy on the home screen): remove them.
  async removeStrays() {
    for (let i = 0; i < 4; i++) {
      await this.goHome(); await sleep(800);
      const seen = new Set();
      const stray = this.homeItems(await dump(this.t)).find((n) => {
        const name = appName(n), want = POSITIONS[name];
        if (!want) return false;
        const [x, y] = centre(n), far = Math.abs(x - want[0]) > 60 || Math.abs(y - want[1]) > 60;
        if (!far && !seen.has(name)) { seen.add(name); return false; }
        return far;
      });
      if (!stray) return;
      await longPress(this.t, ...centre(stray), 1200);
      if (await tapMenu(this.t, await dump(this.t), "Remove", "Remove from Home")) this.ui.log(`   - removed a stray ${appName(stray)} icon`);
      else { await this.run_("input keyevent BACK"); await sleep(800); return; }
    }
  }

  async home() {
    // A second try fixed what a tip spoiled on the first (2026-12-23).
    if (!(await this.homeOnce())) { this.ui.log("   home screen not right yet: once more"); await this.homeOnce(true); }
  }

  async homeOnce(last = false) {
    await this.lockLandscape();
    this.ui.log("   clearing the home screen and dock");
    // The app list can keep placeholder icons for preloads we removed, with no Remove option (One UI 6,
    // and One UI 7 tablets updated from it, 2026-12-21). Clearing the launcher's data rebuilds it from
    // the installed apps: the same state a factory reset leaves it in.
    await this.run_("pm clear com.sec.android.app.launcher"); await sleep(4000);
    await this.goHome(); await sleep(3000);
    this.ui.log("   - launcher reset (app list rebuilt from installed apps)");
    await this.clearAllPages();
    for (const [name, [x, y]] of Object.entries(POSITIONS)) await this.dragFromAppList(name, x, y);
    await this.tidyPages();
    const drawerOk = await this.tidyDrawer();
    await this.removeStrays();
    await this.goHome(); await sleep(1000);
    const doc = await dump(this.t);
    const items = this.homeItems(doc).map((n) => appName(n)), pages = this.pageCount(doc);
    this.ui.log(`   home screen now: ${items.join(", ") || "nothing"} (${pages} page${pages > 1 ? "s" : ""})`);
    const placed = Object.fromEntries(this.homeItems(doc).map((n) => [appName(n), centre(n)]));
    const off = Object.entries(POSITIONS).filter(([k, [x, y]]) => placed[k] && (Math.abs(placed[k][0] - x) > 60 || Math.abs(placed[k][1] - y) > 60)).map(([k]) => k);
    const good = [...items].sort().join() === [...KEEP].sort().join() && pages === 1 && !off.length && drawerOk;
    if (good) this.ui.ok("home screen: only Decaid and Decent Help");
    else if (last) this.ui.warn("home screen needs tidying by hand" + (off.length ? ` (not where planned: ${off.join(", ")})` : ""));
    return good;
  }

  // ---- 7. finish ---------------------------------------------------------------------------
  async finish() {
    await this.put("system", "screen_brightness_mode", 0); await this.put("system", "screen_brightness", 255);
    await this.check("system", "screen_brightness", 255, "brightness 100%, adaptive brightness off");
    if (this.o.forgetWifi !== false) {
      await this.forgetWifi();
      // Android saves forgotten networks a few seconds later: rebooting at once brought them back.
      await sleep(15000);
      this.ui.ok("our Wi-Fi networks forgotten, Wi-Fi left on for the customer's network");
    }
    await this.put("global", "wifi_scan_always_enabled", 0); await this.run_("svc wifi enable");
    await this.t.reboot();
    await this.reconnect(15000); await sleep(5000);
    await this.lockLandscape();
    if (this.o.forgetWifi !== false) {
      if (/No networks/.test(await this.sh("cmd wifi list-networks"))) this.ui.ok("no saved Wi-Fi networks after the reboot");
      else {
        await this.forgetWifi(); await sleep(15000);
        /No networks/.test(await this.sh("cmd wifi list-networks")) ? this.ui.ok("Wi-Fi networks forgotten (second try)") : this.ui.warn("a Wi-Fi network is still saved: Settings > Connections > Wi-Fi, forget it");
      }
    }
    // The wizard's language is picked by counting rows: check it took.
    const locale = (await this.sh("getprop persist.sys.locale").catch(() => "")).trim() || (await this.get("system", "system_locales"));
    /^en[-_]US/i.test(locale) ? this.ui.ok("language: English (United States)")
      : this.ui.warn(`the tablet's language is ${locale || "unknown"}, not English (United States): Settings > General management > Language, add English (United States) and drag it to the top`);
    const pkg = this.decaidPkg || "net.tadel.reaprime";
    /Events injected/.test(await this.sh(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1 2>&1`).catch(() => "")) ? this.ui.ok("Decaid launched: check it opens") : this.ui.warn("Decaid didn't launch");
    await this.checkLandscape();
    if (this.o.endPage !== false) await this.endPage();
  }

  // The end page on the tablet (ready.html, published with this page): a green page and a rising
  // chime when it's ready; a red page listing the ! lines and a low buzz when something needs doing by
  // hand, so a sound never says "ready" when it isn't (2026-12-23: Decent's videos used to play at
  // the end, also on a tablet whose default browser still had to be set by hand). The list goes in
  // the #fragment, which stays on the tablet. Chrome only plays sound after a tap, so the page taps
  // the screen.
  async endPage() {
    if (this.o.forgetWifi) { this.ui.log("   (no end page: the Wi-Fi was forgotten)"); return; }
    for (let i = 0; i < 30 && !(await this.wifiUp()); i++) await sleep(2000);
    if (!(await this.wifiUp())) { this.ui.warn("no Wi-Fi after the reboot: no end page or sound"); return; }
    await this.run_("cmd media_session volume --stream 3 --set 10");
    await sleep(2000);
    const w = this.ui.warnings?.() || [];
    const page = w.length ? `${this.o.endPageUrl || END_PAGE}#failed=${encodeURIComponent(JSON.stringify(w))}` : (this.o.endPageUrl || END_PAGE);
    // Close Chrome first: a page still playing (the old videos, after a second run) looked like our sound.
    await this.run_("am force-stop com.android.chrome"); await sleep(1000);
    await this.run_(`am start -a android.intent.action.VIEW -p com.android.chrome -d ${q(page)}`);
    // Tap until Chrome's sound runs. ready.html makes no sound before a tap (Chrome forbids it), and
    // Chrome was just restarted, so a media stream playing now is the end page's. (Reading "Tap for
    // sound" off the screen doesn't work: some tablets don't show Chrome's page text to uiautomator,
    // 2026-12-23. And before the end page, a tab of Decent's videos also counted as playing.)
    const playing = async () => (await this.sh("dumpsys audio").catch(() => "")).split("\n")
      .some((l) => /AudioPlaybackConfiguration/.test(l) && /state:started/.test(l) && /USAGE_MEDIA\b/.test(l));
    const size = (await this.sh("wm size").catch(() => "")).match(/(\d+)x(\d+)\s*$/m);
    const [W, H] = size ? [+size[1], +size[2]] : [1200, 1920];
    let started = false;
    for (let i = 0; i < 8 && !started; i++) {
      await sleep(4000);
      if ((started = await playing())) break;
      // Samsung's taskbar tip ("Show multiple apps together", 2026-12-23) popped up over the lower
      // middle of the page and caught the taps: close any tip first.
      const tip = (await screen(this.t).catch(() => [])).find((n) => n.desc === "Close tips");
      if (tip) { this.ui.log("   (closing a Samsung tip over the end page)"); await tap(this.t, tip.x, tip.y); await sleep(1000); }
      // The upper part of the page: tips and the taskbar are near the bottom.
      await tap(this.t, Math.round(Math.max(W, H) / 2), Math.round(Math.min(W, H) * 0.35));
    }
    if (!started) this.ui.warn("the end page's sound didn't start");
    else if (w.length) this.ui.log(`   ! the tablet shows NOT READY (red) and buzzes: ${w.length} thing(s) to do by hand`);
    else this.ui.ok("the tablet shows READY (green) and chimes");
  }

}
