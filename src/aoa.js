// USB keyboard + mouse for an Android tablet over WebUSB, before USB debugging is on.
// Android Open Accessory 2 (AOA2) HID: the computer registers HID devices with the tablet through
// vendor control requests on endpoint 0 and sends their reports. No app or permission on the tablet.
// Port of aoa-hid.py / clickthrough.py's Pad (see bengle-tablet-setup-knowledge.md).

export const SAMSUNG = 0x04e8;
const KBD = 1, REL = 4, CONS = 5;
const GET_PROTOCOL = 51, REGISTER_HID = 54, UNREGISTER_HID = 55, SET_HID_REPORT_DESC = 56, SEND_HID_EVENT = 57;

const hex = (s) => new Uint8Array(s.match(/../g).map((b) => parseInt(b, 16)));
const KBD_DESC = hex(
  "05010906a101050719e029e71500250175019508810295017508810395057501050819012905910295017503910395" +
  "067508150025650507190029658100c0");
// relative mouse: buttons, dX, dY, wheel (Android ignores absolute pointers sent this way)
const REL_DESC = hex(
  "05010902a1010901a100050919012903150025019503750181029501750581030501093009310938" +
  "1581257f750895038106c0c0");
// consumer control: one 16-bit usage (AC Home 0x223, AC Back 0x224)
const CONS_DESC = hex("050c0901a101150026ff0319002aff03751095018100c0");

export const CONSUMER = { back: 0x224, home: 0x223, recents: 0x1a2 };
const MOD = { ctrl: 1, shift: 2, alt: 4, meta: 8 };
const KEYS = { enter: 40, esc: 41, backspace: 42, tab: 43, space: 44, right: 79, left: 80, down: 81, up: 82 };

// Mouse gain: screen pixels per unit at STEP units every PAUSE ms (measured on SM-X210, 1920x1200).
// One UI 8 (Android 16): 2.0414. One UI 6 (Android 14) moves the pointer half as far: 1.0207
// (measured 2026-12-21 with the camera; every click landed at half the distance with 2.04).
export const GAIN = { oneui8: 2.0414, oneui6: 1.0207 };
const STEP = 4, PAUSE = 12;

// When each tablet last came onto USB: one that has just arrived (after a restart, an erase, the end
// of the setup wizard) is left alone for a while, because a USB keyboard request in its first seconds
// can jam its keyboard until it's unplugged.
const arrived = new Map();
navigator.usb?.addEventListener("connect", (e) => arrived.set(e.device.serialNumber, Date.now()));
// When each tablet last came onto USB or left it.
const changed = new Map();
for (const ev of ["connect", "disconnect"]) navigator.usb?.addEventListener(ev, (e) => changed.set(e.device.serialNumber, Date.now()));
// A minute: on 2026-12-19 a first contact 12 s, 20 s and 36 s after the tablet came onto USB (boot or
// plug-in) jammed it, and every contact a minute or more after arrival worked.
const SETTLE = 60000;
const LONG = 60000;      // time allowed for opening the tablet and registering the keyboard

export const within = (ms, p, msg) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms))]);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function keyCode(k) {
  if (KEYS[k]) return KEYS[k];
  if (/^[a-z]$/.test(k)) return 4 + k.charCodeAt(0) - 97;
  if (/^[1-9]$/.test(k)) return 30 + Number(k) - 1;
  if (k === "0") return 39;
  throw new Error("unknown key " + k);
}

export class Pad {
  // onReplug: the tablet won't take the USB keyboard back (it happens after a USB jam): ask the
  // person to unplug it and plug it back in. onBack: it's back, take the request down.
  constructor(log, { onReplug, onBack } = {}) {
    this.log = log;
    this.onReplug = onReplug; this.onBack = onBack;
    this.dev = null;
    this.serial = null;
    this.quietUntil = 0;
    this.chain = Promise.resolve();   // one USB transfer sequence at a time
    this.timer = null;
    this.gain = GAIN.oneui8;          // set per Samsung software (see GAIN)
  }

  // ---- connection ---------------------------------------------------------------------------
  async attach(dev) {
    this.dev = dev; this.serial = dev.serialNumber;
    // WebUSB calls have no time limit: a jammed tablet would hang the page for ever.
    if (!dev.opened) await within(LONG, dev.open(), "the tablet didn't answer (opening USB)");
    const gp = dev.controlTransferIn({ requestType: "vendor", recipient: "device", request: GET_PROTOCOL, value: 0, index: 0 }, 2);
    this.inflight = gp.catch(() => {});
    const v = await within(LONG, gp, "the tablet didn't answer (USB keyboard check)");
    const version = v.data.getUint16(0, true);
    if (version < 2) throw new Error(`tablet speaks AOA ${version}: HID needs version 2`);
    for (const [id, desc] of [[KBD, KBD_DESC], [REL, REL_DESC], [CONS, CONS_DESC]]) {
      await this.ctl(UNREGISTER_HID, id, 0, undefined, LONG).catch(() => {});
      await this.ctl(REGISTER_HID, id, desc.length, undefined, LONG);
      await this.ctl(SET_HID_REPORT_DESC, id, 0, desc, LONG);
    }
    await sleep(1000);                  // let Android add the input devices
    this.log(`USB keyboard and mouse connected (AOA ${version})`);
  }

  // A transfer that runs out of time is still in flight: closing the device then cuts it off, and
  // that may be what wedges the tablet's USB until a replug (it happened twice right after an erase,
  // when a freshly booted tablet answers slowly, and both times the first error was a time-out).
  // So the limits are generous, and a reconnect waits for any transfer still in flight first.
  ctl(request, value, index = 0, data = new Uint8Array(0), ms = 30000) {
    const p = this.dev.controlTransferOut({ requestType: "vendor", recipient: "device", request, value, index }, data);
    this.inflight = p.catch(() => {});
    return within(ms, p, "the tablet didn't answer (USB keyboard)");
  }

  async settleInflight() { await within(LONG, this.inflight || Promise.resolve(), "").catch(() => {}); this.inflight = null; }

  // The same tablet (same serial number) among the devices this page may use.
  async find() {
    const devs = await navigator.usb.getDevices();
    return devs.find((d) => d.vendorId === SAMSUNG && (!this.serial || d.serialNumber === this.serial));
  }

  // Wait for the tablet and register the keyboard again (after it re-enumerates).
  // Every reconnect, also the one in the middle of a step, asks for a replug if it takes too long.
  // One reconnect at a time: a failed request's own reconnect ran beside the step's reconnect, both
  // opened the device and sent keyboard requests at once, and the tablet jammed (2026-12-19, Mac).
  connect(opts) {
    if (!this.connecting) this.connecting = this.connectOnce(opts).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async connectOnce({ replugAfter = 30000, onReplug = this.onReplug } = {}) {
    const t0 = Date.now(); let told = false;
    for (;;) {
      try {
        const d = await this.find();
        if (!d) throw new Error("not on USB");
        // Plugged in before this page was open: when it arrived isn't known, so count from now.
        if (!arrived.has(d.serialNumber)) arrived.set(d.serialNumber, Date.now());
        const age = Date.now() - arrived.get(d.serialNumber);
        if (age < SETTLE) { this.log(`   letting the tablet settle on USB: waiting ${Math.ceil((SETTLE - age) / 1000)}s`); await sleep(SETTLE - age); continue; }
        await this.attach(d);
        if (told) { this.log("   the tablet takes the USB keyboard again"); this.onBack?.(); }
        return;
      } catch (e) {
        this.log(`waiting for the tablet: ${e.message || e}`);
        // A jammed USB line (timeouts, I/O or pipe errors) only clears on a fresh open, but never
        // close in the middle of a transfer.
        await this.settleInflight();
        try { await this.dev?.close(); } catch {}
        // count from when the tablet last came onto USB: a reconnect can start before it has even left
        const since = Math.max(t0, arrived.get(this.serial) || 0);
        if (Date.now() - since > replugAfter && !told) { told = true; onReplug?.(); }
        await sleep(4000);
      }
    }
  }

  // Wait (up to maxMs) until the tablet has stayed on USB, without leaving or coming back, for
  // quietMs. After Home on the last setup screen it can drop off USB twice, about 20 s apart: a
  // reconnect between the two drops was cut by the second one and jammed the tablet's USB
  // (2026-12-19, Linux, SM-X210).
  async waitForQuietUsb(quietMs = 30000, maxMs = 120000) {
    const t0 = Date.now();
    for (;;) {
      const on = !!(await this.find());
      const last = Math.max(changed.get(this.serial) || 0, t0 - quietMs);
      if (on && Date.now() - last >= quietMs) return true;
      if (Date.now() - t0 > maxMs) return false;
      await sleep(1000);
    }
  }

  // Has the tablet left USB or come back since time t?
  changedSince(t) { return (changed.get(this.serial) || 0) > t; }

  async reconnect(opts) {
    if (this.connecting) return this.connecting;     // one is under way: don't close the device under it
    try { for (const id of [KBD, REL, CONS]) await this.ctl(UNREGISTER_HID, id); } catch {}
    await this.settleInflight();
    try { await this.dev.close(); } catch {}
    await this.connect(opts);
  }

  // Run fn() alone on the USB line; on a USB error reconnect once and retry.
  do(fn) {
    const run = async () => {
      try { return await fn(); }
      catch (e) {
        this.log(`USB hiccup: ${e.message} - reconnecting`);
        await sleep(1000); await this.connect(); return await fn();
      }
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  send(id, bytes) { return this.ctl(SEND_HID_EVENT, id, 0, new Uint8Array(bytes)); }

  // ---- keep-awake: a lone Ctrl tap every 8 s (never Shift: it switches the keyboard layout) ----
  startKeepAwake() {
    this.stopKeepAwake();
    this.timer = setInterval(() => {
      if (Date.now() < this.quietUntil || !this.dev) return;
      this.do(() => this.wake()).catch((e) => this.log("keep-awake failed: " + e.message));
    }, 8000);
  }
  stopKeepAwake() { clearInterval(this.timer); this.timer = null; }
  quiet(ms) { this.quietUntil = Date.now() + ms; }

  async wake() { await this.send(KBD, [1, 0, 0, 0, 0, 0, 0, 0]); await sleep(30); await this.send(KBD, [0, 0, 0, 0, 0, 0, 0, 0]); }

  // ---- input --------------------------------------------------------------------------------
  async rel(btn, dx, dy, wheel = 0) { await this.send(REL, [btn, dx & 255, dy & 255, wheel & 255]); }

  // Exact pointer position: slam into the top-left corner, then one axis at a time at a steady
  // speed so Android's pointer acceleration stays at a constant gain.
  async goto(x, y) {
    // a move is a couple of hundred transfers: on a busy tablet (just booted, or installing apps
    // after its setup screens) one move took minutes. Wait until it's quick again first.
    await this.responsive();
    return this.do(async () => {
      for (let i = 0; i < 40; i++) { await this.rel(0, -127, -127); await sleep(5); }
      await sleep(200);
      for (const [axis, total] of [[0, x], [1, y]]) {
        let n = Math.round(total / this.gain);
        while (n > 0) {
          const d = Math.min(STEP, n); n -= d;
          await this.rel(0, axis === 0 ? d : 0, axis === 1 ? d : 0); await sleep(PAUSE);
        }
      }
    }).then(() => sleep(300));
  }

  async click(xy, { times = 1, gap = 500 } = {}) {
    if (xy) await this.goto(...xy);
    for (let i = 0; i < times; i++) {
      await this.do(async () => { await this.rel(1, 0, 0); await sleep(60); await this.rel(0, 0, 0); });
      await sleep(gap);
    }
  }

  // Swipe up with the mouse (button held): past the "Swipe to open" lock screen, which comes back
  // each time the screen goes dark. Android doesn't show "Allow USB debugging?" over it (seen with a
  // camera on factory-EZK3 SM-X210s, 2026-12-22). Only before adb asks: a touch outside the question
  // can dismiss it. On an unlocked home screen the same swipe opens the app list (from (300,1000) it
  // opened Gallery): press Home after it. From the right side, clear of the home screen's icons.
  async swipeUp(x = 1700, y = 1000) {
    await this.goto(x, y);
    await this.do(async () => {
      await this.rel(1, 0, 0); await sleep(50);
      for (let i = 0; i < 30; i++) { await this.rel(1, 0, -12); await sleep(10); }
      await sleep(50); await this.rel(0, 0, 0);
    });
    await sleep(1200);
  }

  async wheel(xy, clicks) {            // negative = scroll down
    await this.goto(...xy);
    for (let i = 0; i < Math.abs(clicks); i++) {
      await this.do(() => this.rel(0, 0, 0, clicks > 0 ? 1 : -1)); await sleep(60);
    }
    await sleep(800);
  }

  // A key is sent as two USB transfers, press and release. If the tablet is slow to take them (it is,
  // for a minute or more after it boots), the release comes late and Android repeats the key: a Down
  // in a list then lands on the wrong row. So: wait until the tablet takes a key quickly (a lone Ctrl
  // tap, as for keep-awake) before keys that matter.
  // gap: pause between taps while the tablet is quick (need x gap = how long it must stay quick).
  async responsive({ fast = 150, need = 3, gap = 0, maxMs = 300000 } = {}) {
    const t0 = Date.now(); let ok = 0, told = false;
    while (ok < need && Date.now() - t0 < maxMs) {
      const s = performance.now();
      await this.do(() => this.wake());
      const ms = performance.now() - s;
      if (ms < fast) { ok++; if (gap) await sleep(gap); }
      else { ok = 0; if (!told) { told = true; this.log(`   the tablet is slow to take keys (${Math.round(ms)} ms): waiting until it's quicker`); } await sleep(1000); }
    }
    if (told) this.log(`   the tablet takes keys quickly again (after ${Math.round((Date.now() - t0) / 1000)}s)`);
  }

  // Returns how long the slowest key was held down (press sent to release sent), in ms.
  async keys(...names) {               // "meta+i", "home", "enter"...
    let held = 0;
    for (const n of names) {
      await this.do(async () => {
        if (CONSUMER[n]) {
          const u = CONSUMER[n];
          await this.send(CONS, [u & 255, u >> 8]); await sleep(50); await this.send(CONS, [0, 0]); await sleep(50);
          return;
        }
        const parts = n.split("+"), k = parts.pop();
        const m = parts.reduce((a, p) => a | MOD[p], 0);
        const t = performance.now();
        await this.send(KBD, [m, 0, keyCode(k), 0, 0, 0, 0, 0]); await sleep(30);
        await this.send(KBD, [0, 0, 0, 0, 0, 0, 0, 0]);
        held = Math.max(held, performance.now() - t); await sleep(30);
      });
      await sleep(400);
    }
    return held;
  }

  async release() {
    this.stopKeepAwake();
    try { for (const id of [KBD, REL, CONS]) await this.ctl(UNREGISTER_HID, id); } catch {}
  }
}
