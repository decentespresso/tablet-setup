// Samsung's setup wizard (USB keyboard), then Developer options and USB debugging (USB mouse: port of
// clickthrough.py). Nothing can see the screen at this point, so every step is keys or a click at a
// position measured on an SM-X210 (landscape 1920x1200, Android 15 and 16), then a generous wait.
import { sleep } from "./aoa.js";
import { Tablet, findAdbDevice } from "./adb.js";

const LEFT_PANE = [220, 640], RIGHT_PANE = [1300, 700], PANE_GAP = [800, 300];
const LAST_LEFT_ROW = [220, 1040];
// SOFTWARE_INFO, BUILD_NUMBER: with About tablet scrolled to the bottom (its rows above move: tablet
// name, phone rows). One UI 8 now gets to Build number by search (below), BUILD_NUMBER still applies.
const SOFTWARE_INFO = [1044, 700], BUILD_NUMBER = [989, 675];
const STAY_AWAKE = [1786, 668], DEV_SCROLL = 14;   // DEV_SCROLL: One UI 6
// USB debugging, found by Settings search too: opening the result scrolls Developer options until
// the row is the last one above the taskbar. Scrolling there ourselves put it in a different place
// on each firmware, and a click on the "Debugging" heading above it left no question to answer, so
// the Tab Tab Enter for that question switched Developer options off (2026-12-22, camera).
// Measured with the pointer on the camera: y 1035 is the row's top edge, 1120 the taskbar.
const USB_DEBUG_FOUND = [1004, 1060];
// Settings search, for Build number: the rows of About tablet differ between tablets (the OEM ones
// have a Samsung Care+ row at the bottom, so a click for Software information opened that instead,
// 2026-12-22), but a search for "build number" always has one result, in the same place.
// SEARCH: the magnifier of a freshly opened Settings (title still large). KBD_DENY: "Permissions for
// Samsung Keyboard" (Link to Contacts), asked the first time anything is typed: Deny. An empty spot
// when it isn't asked. FIRST_RESULT: the one result. Measured with a camera on two OEM SM-X210s.
const SEARCH = [700, 375], KBD_DENY = [780, 1029], FIRST_RESULT = [1000, 330];
// The "Allow development settings?" and "Allow USB debugging?" pop-ups sit next to the row, in a
// different place on each Android version: Tab Tab Enter is OK on both (Tab: Cancel, Tab: OK).

// variant: "oneui8" (Android 16, measured first) or "oneui6" (Android 14, the OEM tablets).
export function steps(p, ui, variant = "oneui8") {
  const wait = async (s, why) => { if (why) ui.log(`  waiting ${s}s ${why}`); await sleep(s * 1000); };
  // "For your review": licence and privacy ticked, diagnostics not, whatever an earlier try left.
  // Space on a row toggles it, so ticking the two rows unticked them on a tablet whose setup had been
  // started before, and Agree stayed grey (2026-12-24, R9TY403P9DJ). "Agree to all" ticks every row
  // from any mix; then untick the optional diagnostics row (nothing is sent to Samsung). Focus starts
  // on the licence row; Tab goes licence, Details, privacy, Details, diagnostics, Details, Agree to
  // all, Agree. Leaves the focus on the diagnostics row. (All three ticked beforehand, which only a
  // person does, would end with only diagnostics ticked.)
  const tickTerms = async () => {
    await k("tab*6 space"); await wait(1);               // Agree to all: every row ticked
    await k("shift+tab shift+tab space"); await wait(1); // diagnostics off
  };
  // The screen goes dark after a minute without keys (the USB waits send none), and then the first
  // key only wakes it: two wake taps first, so the step's first key isn't lost (2026-12-19).
  // Then past the "Swipe to open" lock screen (and Home, in case the swipe opened the app list).
  const wakeUp = async () => {
    await p.do(() => p.wake()); await sleep(800); await p.do(() => p.wake()); await sleep(1500);
    await p.swipeUp(); await p.keys("home"); await sleep(1500);
  };
  // Settings on its main list, whatever an earlier try left open: Settings reopens on its last page
  // (About tablet, or a question box), where the clicks below land on the wrong rows (three tablets,
  // 2026-12-22). Back out of it completely, then open it again.
  const freshSettings = async () => {
    await p.keys("meta+i"); await wait(4);
    for (let i = 0; i < 6; i++) { await p.keys("back"); await sleep(700); }
    await p.keys("home"); await wait(2);
    await p.keys("meta+i"); await wait(5, "for Settings");
  };
  // The wizard is answered with keys, not clicks: keys don't depend on where a button is drawn, and
  // they work in any language. "up*40" = Up 40 times. Worked out 2026-12-18 on an SM-X210 erased on
  // Android 16, X210XXSEEZK3 (it came up in Traditional Chinese), and from German. Two things to know: on the
  // two-pane screens the first Shift+Tab lands on the left title panel and the second on the
  // bottom-right button (Next / Skip / More), so Shift+Tab is used to reach it whatever the list
  // above holds (Wi-Fi networks); and the language list is walked from its top, so where it starts
  // doesn't matter.
  // Screens can take a while to appear (Protect your tablet once took over 9 s): keys sent before a
  // screen is up go to the old one, and every later step lands on the wrong screen. So the waits
  // between screens are generous.
  // Android repeats a key held for 400 ms or more; above 300 ms a key may have been repeated.
  const SLOW = 300;
  const k = async (spec) => {
    await p.responsive();
    const held = await p.keys(...spec.split(" ").flatMap((t) => { const [n, c] = t.split("*"); return Array(Number(c || 1)).fill(n); }));
    if (held > SLOW) ui.log(`   ! a key took ${Math.round(held)} ms to let go: the tablet may have repeated it`);
    return held;
  };
  if (variant === "oneui6") return oneUi6(p, ui, { wait, wakeUp, k, SLOW });
  // USB debugging off and on again, for a tablet that asks "Allow USB debugging?" but shows no such
  // question. It shows the question only for the first request after USB debugging starts: once
  // that one is missed (asked while the screen was locked or dark, or closed by a key), it asks
  // again silently, until USB debugging restarts. Unplugging the tablet did the same. Seen with a
  // camera, 2026-12-22.
  // Nothing here can see the screen, but adbOn() says whether the tablet offers adb, so every click
  // is checked by it, and a click that didn't take is tried again. A camera on 2026-12-23 showed
  // why: while the page waited with no keys the screen went dark (Stay awake was off), the tablet
  // asked while it was dark, and the blind answer (Tab Space Tab Tab Enter) then landed on Developer
  // options' own switch and turned Developer options off, so a search for "USB debugging" found
  // nothing. So: search again after every wait (the screen may have locked), and with adb off use
  // the first-time steps (Build number, then Developer options), which work whether Developer
  // options is on or off. connectAndAllow goes to the home screen before it asks again.
  // Not one of the steps: connectAndAllow calls it when needed (steps(...).usbRestart).
  const usbDebugRow = async () => {                     // Developer options, USB debugging at the bottom
    await wakeUp();
    await freshSettings();
    await p.click(PANE_GAP); await wait(2);
    await p.click(SEARCH); await wait(3);
    await k("u s b space d e b u g g i n g"); await wait(5);
    await p.click(KBD_DENY); await wait(2);
    await p.click(FIRST_RESULT); await wait(4);
  };
  // Click and wait until the tablet is back on USB (it leaves when USB debugging changes), sending
  // no keys meanwhile (a key in that drop jammed its USB keyboard, 2026-12-19). keys: what to press
  // right after the click (the "Allow USB debugging?" OK when turning it on).
  const clickAndSettle = async (keys) => {
    p.quiet(150000);
    const t = Date.now();
    await p.click(USB_DEBUG_FOUND); await wait(3);
    if (keys) await k(keys);
    await wait(5);
    ui.log("   waiting until the tablet has stayed on USB for 30s");
    await p.waitForQuietUsb(30000, 120000);
    if (p.changedSince(t)) await p.reconnect({ onReplug: ui.replug });
    p.quiet(0);
  };
  const settled = async (want) => { for (let i = 0; i < 10; i++) { if ((await adbOn()) === want) return true; await sleep(1500); } return false; };
  let adbOn = async () => true;
  const usbRestart = async (isOn) => {
    if (isOn) adbOn = async () => !!(await isOn());
    // Off at the start: Developer options may be off too, and then the search result clicked is
    // another one ("USB tethering"): go straight to the first-time steps.
    const wasOn = await adbOn();
    if (wasOn) {
      for (let i = 0; i < 2 && (await adbOn()); i++) {
        ui.log(i ? "   USB debugging is still on: once more" : "   USB debugging off");
        await usbDebugRow();
        await clickAndSettle(null);
        await settled(false);
      }
    }
    if (await adbOn()) ui.log("   ! USB debugging didn't go off");
    else {
      for (let i = 0; wasOn && i < 2 && !(await adbOn()); i++) {
        ui.log(i ? "   USB debugging is still off: once more" : "   USB debugging on");
        await usbDebugRow();
        await clickAndSettle("tab tab enter");          // "Allow USB debugging?": OK
        await settled(true);
      }
      // Still off: Developer options itself may be off (see above). The first-time steps.
      if (!(await adbOn())) {
        ui.log("   USB debugging is still off: Build number and Developer options again");
        for (const name of ["settings", "usb_debugging"]) await list.find(([n]) => n === name)[2]();
        await settled(true);
      }
    }
    ui.replugDone();
  };
  const list = [
    ["welcome", "First page: language English (United States), then Start", async () => {
      // Tab = the language box, Enter opens the list (at the language in use); English (United
      // States) counted from the bottom (below); Enter picks it; from Cancel, Tab is OK.
      // After an erase the tablet has slow spells for ten minutes or so (every key ~1 s, so keys
      // repeat), with quick gaps of 30-90 s between them: a spell starting halfway through the
      // language list picked the wrong language. Start only once it has stayed quick for a minute.
      ui.log("   waiting until the tablet has taken keys quickly for a minute");
      await p.responsive({ need: 60, gap: 1000, maxMs: 30 * 60000 });
      // Back twice: out of the hidden QR-code scanner that taps on Welcome open (it held a tablet for a
      // whole run, 2026-12-22), or back from a later page. On Welcome itself Back does nothing.
      await k("back"); await wait(2); await k("back"); await wait(2);
      // A click on an empty spot (above "Welcome") puts Android in touch mode, which clears the
      // keyboard focus: the keys below assume a fresh screen, and someone may have tapped around
      // (once the focus was left on Accessibility and every later key landed one place off).
      await p.click([960, 120]); await wait(1);
      await k("tab enter"); await wait(2);
      // Counted from the bottom of the list: its top changes. The factory list has suggested languages
      // at the top (English (United States) 23 rows down); once another language has been picked they
      // are gone (17 rows down), and a run that started from a later page had turned a tablet French
      // (2026-12-24, R9TY403P9DJ). The bottom stays: Down x150 leaves the list for Cancel, and English
      // (United States) is 74 rows up from there (measured on the camera from French (Canada)).
      // A repeated Up picks the wrong language: walk it again until every Up went through quickly.
      // (A repeated Down does no harm: it stops at Cancel.)
      for (let i = 0; i < 5; i++) {
        await k("down*150");
        if (await k("up*74") <= SLOW) break;
        ui.log("   walking the language list again");
      }
      await k("enter"); await wait(1);
      await k("down*150 tab enter"); await wait(4);        // Cancel, Tab: OK
      // the list closes with the focus back on the language box: clear it, so Tab Tab is Start
      // (not Accessibility, where two runs ended up)
      await p.click([960, 120]); await wait(1);
      await k("tab tab enter"); await wait(12, "for the terms page");     // language box, Start
    }],
    ["terms", "For your review: licence and privacy ticked, Agree", async () => {
      await tickTerms();
      await k("tab tab tab enter"); await wait(20, "for Easy setup");    // diagnostics row > Agree
    }],
    ["easy_setup", "Easy setup with another device: Set up manually", async () => {
      await k("tab*3 enter"); await wait(20, "for the Wi-Fi list");
    }],
    ["wifi", "Wi-Fi: Skip (joined later over adb)", async () => {
      await k("shift+tab shift+tab enter"); await wait(4);
      await k("tab enter"); await wait(20, "for Date & time");            // "Skip Wi-Fi setup?" Skip
    }],
    ["date_time", "Date & time: Next", async () => { await k("shift+tab shift+tab enter"); await wait(20, "for Protect your tablet"); }],
    ["protect", "Protect your tablet: Skip, Skip anyway", async () => {
      await k("shift+tab shift+tab enter"); await wait(4);
      await k("tab enter"); await wait(20, "for Google services");
    }],
    ["google", "Google services: More, More, Accept", async () => {
      // three stops here: the left text holds a Privacy Policy link
      await k("shift+tab*3 enter"); await wait(4);
      await k("enter"); await wait(4);
      await k("enter"); await wait(20, "for Samsung services");
    }],
    ["samsung", "Samsung services: Auto Blocker off (it blocks USB commands), extras off, Agree", async () => {
      await k("space tab space tab space"); await wait(2);              // the three cards, top one has the focus
      await k("tab enter"); await wait(20, "for Display mode");
    }],
    ["display", "Display mode: Light, Next", async () => { await k("shift+tab shift+tab enter"); await wait(22, "for 'You're all set up'"); }],
    ["done", "You're all set up: Home (the tablet drops off USB and comes back)", async () => {
      p.quiet(180000);                                                   // no keep-awake taps while USB comes and goes
      await k("tab tab enter");                                          // the picture, then Home
      await wait(20, "for the tablet to drop off USB and come back");
      ui.log("   waiting until the tablet has stayed on USB for 30s");
      if (!(await p.waitForQuietUsb())) ui.log("   (the tablet keeps leaving USB: carrying on)");
      await p.reconnect({ onReplug: ui.replug });
      p.quiet(0);
      ui.replugDone();
    }],
    ["settings", "Settings: About tablet > Software information > Build number x8", async () => {
      await wakeUp();
      await freshSettings();
      await p.click(PANE_GAP); await wait(2);            // closes the "Show multiple apps together" hint
      await p.click(SEARCH); await wait(3);
      await k("b u i l d space n u m b e r"); await wait(4);
      await p.click(KBD_DENY); await wait(2);
      await p.click(FIRST_RESULT); await wait(4);        // About tablet > Software information
      await p.click(BUILD_NUMBER, { times: 8, gap: 450 }); await wait(2);
      await k("tab tab enter"); await wait(3);           // "Allow development settings?": OK
    }],
    ["usb_debugging", "Developer options: Stay awake on, USB debugging on", async () => {
      await wakeUp();
      await freshSettings();
      await p.wheel(LEFT_PANE, -40); await wait(3);      // Developer options is now the last row
      await p.click(LAST_LEFT_ROW); await wait(4);
      await p.click(STAY_AWAKE); await wait(2);
      await freshSettings();
      await p.click(PANE_GAP); await wait(2);
      await p.click(SEARCH); await wait(3);
      await k("u s b space d e b u g g i n g"); await wait(5);
      await p.click(KBD_DENY); await wait(2);
      await p.click(FIRST_RESULT); await wait(4);        // Developer options, USB debugging at the bottom
      await p.click(USB_DEBUG_FOUND); await wait(3);
      // With USB debugging on, the tablet leaves USB and comes back with its adb connection: send
      // nothing (no keep-awake tap either) until it has stayed on USB for 30 s. A key in that drop
      // jammed its USB keyboard (2026-12-19, Mac, through a USB hub).
      // Reconnect only if it did leave: setting up a working USB keyboard again for nothing jammed it
      // (2026-12-19, Mac, the tablet stayed on USB).
      p.quiet(150000);
      const t = Date.now();
      await k("tab tab enter");                          // "Allow USB debugging?": OK
      await wait(5);
      ui.log("   waiting until the tablet has stayed on USB for 30s");
      await p.waitForQuietUsb(30000, 120000);
      if (p.changedSince(t)) await p.reconnect({ onReplug: ui.replug });
      p.quiet(0);
      ui.replugDone();
    }],
  ];
  list.usbRestart = usbRestart;
  return list;
}

// One UI 6 (Android 14, X210XXS6CYB2: the OEM tablets), worked out 2026-12-21 with a camera on an
// SM-X210. Differences from One UI 8: the mouse moves half as far (Pad.gain); English (United States)
// is 21 rows down the factory language list; the Wi-Fi screen has
// an extra button; Protect your tablet comes after Google services; no Auto Blocker card; the last
// screen has a Finish button; no "Allow development settings?" question; USB debugging sits higher in
// Developer options. On the two-pane screens the button at the bottom right (Agree, Skip, Next, More)
// is clicked, not reached by keys: Tab wandered into the lists here.
const BR = [1720, 1100];                         // the bottom-right button of every two-pane screen
export const ONEUI6 = {
  finish: [960, 1045], wifiSkipOk: [1141, 1048], protectSkipOk: [1091, 1048],
  // Aimed a little below each row's centre: with three tablets on one computer the pointer went ~5%
  // short downwards (a click for Software information opened Legal information, 2026-12-21, Linux).
  softwareInfo: [1064, 690], buildNumber: [989, 700], stayAwake: [1799, 705], usbDebugRow: [1042, 545],
  usbDebugOk: [1499, 1046],
  // "Allow USB debugging?" for this browser: "Always allow" and Allow (keys pressed Cancel here)
  allowAlways: [742, 973], allow: [1090, 1046],
};
function oneUi6(p, ui, { wait, wakeUp, k, SLOW }) {
  const P = ONEUI6;
  // A click on a sleeping screen only wakes it: wake it first (an empty key report does nothing else).
  const tap = async (xy) => { await p.do(() => p.wake()); await wait(0.5); await p.click(xy); };
  const br = () => tap(BR);
  return [
    ["welcome", "First page: language English (United States), then Start", async () => {
      ui.log("   waiting until the tablet has taken keys quickly for a minute");
      await p.responsive({ need: 60, gap: 1000, maxMs: 30 * 60000 });
      await p.click([960, 120]); await wait(1);
      await k("tab enter"); await wait(2);
      for (let i = 0; i < 5; i++) {
        await k("up*40");
        if (await k("down*21") <= SLOW) break;   // from the factory list (Chinese, Hong Kong at the top)
        ui.log("   walking the language list again");
      }
      await k("enter"); await wait(1);
      await k("up*40 shift+tab enter"); await wait(4);
      await p.click([960, 120]); await wait(1);
      await k("tab tab enter"); await wait(12, "for the terms page");
    }],
    ["terms", "For your review: tick licence and privacy, Agree", async () => {
      await tickTerms();
      await br(); await wait(20, "for Easy setup");
    }],
    ["easy_setup", "Easy setup with another device: Set up manually", async () => {
      await k("tab*3 enter"); await wait(20, "for the Wi-Fi list");
    }],
    ["wifi", "Wi-Fi: Skip (joined later over adb)", async () => {
      await br(); await wait(4);
      await tap(P.wifiSkipOk); await wait(20, "for Date & time");    // "Skip Wi-Fi setup?" Skip
    }],
    ["date_time", "Date & time: Next", async () => { await br(); await wait(20, "for Google services"); }],
    ["google", "Google services: More, Accept", async () => {
      await br(); await wait(4);
      await br(); await wait(20, "for Protect your tablet");
    }],
    ["protect", "Protect your tablet: Skip, Skip anyway", async () => {
      await br(); await wait(4);
      await tap(P.protectSkipOk); await wait(20, "for Samsung services");
    }],
    ["samsung", "Samsung service permissions: Agree (extras left off)", async () => {
      await br(); await wait(20, "for Display mode");
    }],
    ["display", "Display mode: Light, Next", async () => { await br(); await wait(22, "for 'You're all set up'"); }],
    ["done", "You're all set up: Finish (the tablet drops off USB and comes back)", async () => {
      p.quiet(180000);
      await tap(P.finish);
      await wait(20, "for the tablet to drop off USB and come back");
      ui.log("   waiting until the tablet has stayed on USB for 30s");
      if (!(await p.waitForQuietUsb())) ui.log("   (the tablet keeps leaving USB: carrying on)");
      await p.reconnect({ onReplug: ui.replug });
      p.quiet(0);
      ui.replugDone();
    }],
    ["settings", "Settings: About tablet > Software information > Build number x8", async () => {
      await wakeUp();
      await freshSettings();
      await p.click(PANE_GAP); await wait(2);
      await p.wheel(LEFT_PANE, -40); await wait(3);
      await p.click(LAST_LEFT_ROW); await wait(3);       // About tablet
      await p.wheel(RIGHT_PANE, -40); await wait(3);
      await p.click(P.softwareInfo); await wait(3);
      await p.click(P.buildNumber, { times: 8, gap: 450 }); await wait(3);   // no question on One UI 6
    }],
    ["usb_debugging", "Developer options: Stay awake on, USB debugging on", async () => {
      await wakeUp();
      await freshSettings();
      await p.wheel(LEFT_PANE, -40); await wait(3);
      await p.click(LAST_LEFT_ROW); await wait(4);       // Developer options
      await p.click(P.stayAwake); await wait(2);
      await p.wheel(RIGHT_PANE, -DEV_SCROLL); await wait(4);
      await p.click(P.usbDebugRow); await wait(3);
      p.quiet(150000);
      const t = Date.now();
      await p.click(P.usbDebugOk);                       // "Allow USB debugging?": OK
      await wait(5);
      ui.log("   waiting until the tablet has stayed on USB for 30s");
      await p.waitForQuietUsb(30000, 120000);
      if (p.changedSince(t)) await p.reconnect({ onReplug: ui.replug });
      p.quiet(0);
      ui.replugDone();
    }],
  ];
}

// Connect adb from this page, answering the tablet's "Allow USB debugging?" prompt with the USB
// keyboard while it waits. Returns the Tablet.
// quick: give up after ~15 s when the tablet never even asks (a freshly erased tablet offers adb on
// USB while its setup screens show, but adb doesn't answer until they're done).
export async function connectAndAllow(p, serial, ui, { quick = false, redo = null, restart = null, variant = "oneui8" } = {}) {
  let tablet = null, err = null;
  // The prompt is answered with keys, not clicks: its position depends on the app in front (it sits
  // lower over a full-screen app like Decaid), its keyboard order doesn't. See answer() in connectRound.
  await p.do(() => p.wake()); await sleep(800); await p.do(() => p.wake()); await sleep(1500);
  // Past the lock screen, but not before the setup screens (quick): there a few taps on Welcome open
  // a hidden QR-code scanner, and every key after that went nowhere (2026-12-22, camera).
  if (!quick) await p.swipeUp();
  await p.keys("home"); await sleep(1500);
  // The clicks that turn USB debugging on were measured on one Samsung software version; on another
  // they can miss. Then the tablet never offers adb: say so at once and wait for the person to turn
  // it on, rather than click "Allow" on a screen that doesn't have it.
  const adbOn = async () => !!(await findAdbDevice(serial).catch(() => null));
  for (let i = 0; i < 20 && !(await adbOn()); i++) await sleep(1500);
  // Again by itself first: a USB jam right at an OK, cleared by a replug, leaves it off. redo is a list
  // of attempts, safest first: the page can't see the screen, so the Developer options steps go first
  // (they work only if it exists), then Build number and Developer options (Developer options missing).
  for (const [why, attempt] of redo || []) {
    if (await adbOn()) break;
    ui.log(`   USB debugging is still off: ${why}`);
    await attempt(); await p.keys("home"); await sleep(1500);
    for (let i = 0; i < 20 && !(await adbOn()); i++) await sleep(1500);
  }
  if (!(await adbOn())) {
    ui.stuck("USB debugging didn't turn on. On the tablet: Settings \u203a Developer options \u203a USB debugging on. " +
      "No Developer options? Settings \u203a About tablet \u203a Software information: tap Build number 7 times first. The page carries on by itself.");
    ui.allowQuiet(30 * 60000);
    for (let i = 0; i < 900 && !(await adbOn()); i++) await sleep(2000);
    if (!(await adbOn())) throw new Error("USB debugging is still off");
    ui.replugDone(); ui.log("   USB debugging is on");
    await p.keys("home"); await sleep(1500);
  }
  // Answer the question each time the tablet asks (after a retry it asks again), two seconds after
  // this page's key goes out: earlier, the keys can reach the tablet before the question is up.
  // Up to three rounds: when the tablet asked but the answer didn't take, the question most likely
  // never came up on its screen (see usbRestart): USB debugging off and on, and ask again.
  const rounds = restart ? 3 : 1;
  for (let round = 0; ; round++) {
    const last = round >= rounds - 1;
    const r = await connectRound(p, serial, ui, { quick, variant, last });
    if (r.tablet) return r.tablet;
    if (!r.asked || last) { r.err.asked = r.asked; throw r.err; }
    ui.log("   the tablet asks, but its question didn't come up on the screen: USB debugging off and on again");
    quick = false;
    await restart(adbOn);
    // Ask again from the home screen, awake: if the question is missed once more, the blind answer
    // lands there, not on a Developer options switch (2026-12-23, camera).
    await p.do(() => p.wake()); await sleep(800); await p.do(() => p.wake()); await sleep(1500);
    await p.swipeUp(); await p.keys("home"); await sleep(1500);
  }
}

async function connectRound(p, serial, ui, { quick, variant, last }) {
  let tablet = null, err = null;
  let asked = 0, noAnswers = 0;
  const answer = async () => {
    const n = ++asked;
    await sleep(2500);
    if (tablet || err || n !== asked) return;
    ui.log("  allowing USB debugging for this browser");
    // The screen may have gone dark while adb waited: then the first key only wakes it, and every key
    // after it lands one place off (Tab Space Tab Tab Enter pressed Cancel). Wake it first.
    await p.do(() => p.wake()).catch(() => {}); await sleep(800); await p.do(() => p.wake()).catch(() => {}); await sleep(1200);
    if (tablet || err || n !== asked) return;
    if (variant === "oneui6") {
      await p.click(ONEUI6.allowAlways).catch((e) => ui.log("  click failed: " + e.message)); await sleep(600);
      await p.click(ONEUI6.allow).catch((e) => ui.log("  click failed: " + e.message));
    } else {
      // Not Tab Space Tab Tab Enter: how many Tabs reach Allow depends on whether the question has
      // had a key before (its first key only shows the focus), so Enter often landed on Cancel or on
      // nothing, the question stayed up, and the page took it for a question that never showed.
      // Arrows end in the same place wherever the focus starts (2026-12-23, camera, X210XXSEEZK3):
      // Up x3 = the "Always allow" row; Space ticks it (only the first time this round: a second Space
      // unticked it); Down = the buttons; Right x2 = Allow (it doesn't wrap); Enter.
      const tick = n === 1 ? ["space"] : [];
      await p.keys("up", "up", "up", ...tick, "down", "right", "right", "enter").catch((e) => ui.log("  keys failed: " + e.message));
    }
  };
  const pending = Tablet.connect(serial, ui.log, {
    // quick: with USB debugging off the tablet never answers at all; on, it answers or asks "Allow?"
    // within a second or two. So 15 s of silence means off (it was 100 s).
    // Not the last round: one retry, then USB debugging off and on.
    timeoutMs: quick ? 20000 : last ? 10 * 60000 : 100000, firstTryMs: quick ? 15000 : 45000,
    onPrompt: () => { answer(); },
    // The first try often runs out while the keys are still answering (twice in two full runs, both
    // allowed on the retry a few seconds later): ask the person only when a retry has run out too.
    onNoAnswer: () => {
      if (quick && !asked) return;
      if (++noAnswers < 2) { ui.log("   no answer yet: asking again"); return; }
      if (!last) return;
      ui.stuck("On the tablet: tick \u201cAlways allow from this computer\u201d and tap Allow. No such question on the tablet? Unplug it and plug it back in.");
    },
  }).then((t) => (tablet = t), (e) => (err = e));
  await pending;
  ui.replugDone();
  return { tablet, err, asked };
}
