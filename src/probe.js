// Which tablet is this, and do we know how to set it up?
//
// Before USB debugging there is no adb, but the tablet's file-transfer interface (MTP, USB class 6)
// answers GetDeviceInfo with its model and Samsung firmware build, e.g. SM-X210 / X210XXSEEZK3.
// The setup screens are clicked blind, at positions measured on one firmware, so a firmware we
// haven't measured is refused rather than guessed at.

// Samsung firmware build: <model><region 2><U|S><bootloader><One UI letter><year><month><rev>,
// e.g. X210 XX S E E Z K 3. The One UI letter changes with each major Android update.
export function firmwareParts(fw) {
  const m = /^([A-Z0-9]+?)([A-Z]{2})([US])([0-9A-Z])([A-Z])([A-Z])([A-L])([0-9A-Z])$/.exec(fw || "");
  return m ? { region: m[2], bootloader: m[4], osLetter: m[5], year: m[6], month: m[7], rev: m[8] } : null;
}

// Known tablets. wizard: firmware One UI letters whose setup screens were measured (clicked blind);
// android: Android versions whose adb steps were tested.
export const PROFILES = [
  {
    id: "tab-a9plus-bengle",
    name: "Galaxy Tab A9+ for the Bengle",
    models: ["SM-X210", "SM-X216"],
    screen: "1920x1200",
    // X210XXSEEZK3 (One UI 8, Android 16, retail), measured 2026-12-17;
    // X210XXS6CYB2 (One UI 6, Android 14, the OEM tablets), measured 2026-12-21;
    // X210XXU6DYD9 (One UI 7, Android 15: the OEM tablets after the setup's OS update), 2026-12-21;
    // X210XXUDEZGF (One UI 8, Android 16, a tablet set up by hand, "Block USB connections while
    // locked" on: see Setup.prepare), 2026-12-23
    wizard: ["E", "D", "C"],
    android: ["16", "15", "14"],
    // The newest Samsung build seen for this model. The setup freezes OS updates only once a tablet has
    // it. OEM tablets go CYB2 > CYC8 > DYD9 > DYJ5 > EYL4 > EZK3, and Samsung said "up to date" on
    // EZK3 (2026-12-22). When Samsung ships a newer one, the setup simply finds it and passes this.
    latest: "X210XXSEEZK3",
  },
  // DE1 8" tablet: to be measured with John (different wallpaper).
];

export const profileFor = (model) => PROFILES.find((p) => p.models.includes(model));

// A Samsung build as a string that sorts by age. X210XXSEEZK3 ends in bootloader E, One UI letter E,
// year Z (2026), month K (Nov), build 3. The year letter starts again at A in 2027, so letters
// before S count after Z.
export function buildKey(build) {
  const m = /([0-9A-Z])([A-Z])([A-Z])([A-L])([0-9A-Z])$/.exec((build || "").trim().split(".").pop());
  if (!m) return "";
  const year = m[3] < "S" ? String.fromCharCode(m[3].charCodeAt(0) + 26) : m[3];
  return m[1] + m[2] + year + m[4] + m[5];
}

// MTP GetDeviceInfo over WebUSB. Returns {manufacturer, model, firmware, mtpSerial} or null.
// Every MTP transfer gets a time limit: WebUSB has none, and a read the tablet never answers (its
// response container, once) left the page waiting for ever right after "USB keyboard and mouse
// connected" (three cards, 2026-12-22, Linux).
const limit = (ms, p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("no answer over MTP")), ms))]);
export async function mtpInfo(dev) {
  const iface = dev.configuration?.interfaces.find((i) => i.alternate.interfaceClass === 6);
  if (!iface) return null;
  const alt = iface.alternate;
  const epIn = alt.endpoints.find((e) => e.direction === "in" && e.type === "bulk")?.endpointNumber;
  const epOut = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk")?.endpointNumber;
  if (!epIn || !epOut) return null;
  if (!dev.opened) await dev.open();
  try {
    await limit(5000, dev.claimInterface(iface.interfaceNumber));
    const cmd = new DataView(new ArrayBuffer(12));
    cmd.setUint32(0, 12, true); cmd.setUint16(4, 1, true); cmd.setUint16(6, 0x1001, true); cmd.setUint32(8, 1, true);
    await limit(5000, dev.transferOut(epOut, cmd.buffer));
    let buf = new Uint8Array(0);
    for (let i = 0; i < 8; i++) {
      const r = await limit(5000, dev.transferIn(epIn, 16384));
      const b = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
      const n = new Uint8Array(buf.length + b.length); n.set(buf); n.set(b, buf.length); buf = n;
      if (buf.length >= 12 && buf.length >= new DataView(buf.buffer).getUint32(0, true)) break;
    }
    const dv = new DataView(buf.buffer);
    if (dv.getUint16(4, true) !== 2) return null;           // not a data container
    let o = 12;
    const u16 = () => { const v = dv.getUint16(o, true); o += 2; return v; };
    const u32 = () => { const v = dv.getUint32(o, true); o += 4; return v; };
    const str = () => { const n = dv.getUint8(o); o += 1; let s = ""; for (let i = 0; i < n; i++) { const c = u16(); if (c) s += String.fromCharCode(c); } return s; };
    const arr = () => { const n = u32(); o += 2 * n; };
    u16(); u32(); u16(); str(); u16(); arr(); arr(); arr(); arr(); arr();
    const info = { manufacturer: str(), model: str(), firmware: str(), mtpSerial: str() };
    try { await limit(2000, dev.transferIn(epIn, 512)); } catch {}       // the response container
    return info;
  } catch (e) {
    mtpInfo.lastError = e.message || String(e);
    return null;
  } finally {
    try { await limit(3000, dev.releaseInterface(iface.interfaceNumber)); } catch {}
  }
}

// Verdict before the blind click-through. {ok, profile, reason}
export function judgeBeforeWizard(info) {
  if (!info) return { ok: false, reason: "couldn't read the tablet's model over USB (is it unlocked and on its first setup screen?)" };
  const profile = profileFor(info.model);
  if (!profile) return { ok: false, reason: `this is a ${info.model}: no setup is known for it` };
  const fw = firmwareParts(info.firmware);
  if (!fw || !profile.wizard.includes(fw.osLetter))
    return { ok: false, profile, reason: `${info.model} with Samsung software ${info.firmware}: its setup screens haven't been measured yet, so they can't be clicked through safely` };
  return { ok: true, profile };
}

// Which set of setup-screen steps (and mouse speed) fits this Samsung software: "oneui6" for One UI 6
// (letter C), "oneui8" otherwise (letter E, and the default when the software can't be read).
export function variantFor(info) {
  const fw = firmwareParts(info?.firmware);
  return fw?.osLetter === "C" ? "oneui6" : "oneui8";
}

// When the software can't be read over USB (a phone service on the computer holds the interface), the
// page used to take One UI 8, and a One UI 6 tablet got the One UI 8 keys: its screens come in another
// order and the run went wrong (2026-12-24, R9TY403P9DJ). Remember each tablet's software, and the last
// one read (tablets from one box share it), and guess from those. [variant, why]
const VARIANTS = "variants";
export function rememberVariant(serial, variant) {
  try {
    const m = JSON.parse(localStorage.getItem(VARIANTS) || "{}");
    m[serial] = variant; m._last = variant;
    localStorage.setItem(VARIANTS, JSON.stringify(m));
  } catch {}
}
export function guessVariant(serial) {
  let m = {};
  try { m = JSON.parse(localStorage.getItem(VARIANTS) || "{}"); } catch {}
  if (m[serial]) return [m[serial], "what this tablet had last time"];
  if (m._last) return [m._last, "what the last tablet had"];
  return ["oneui8", "no tablet read yet in this browser"];
}
export const variantName = (v) => (v === "oneui6" ? "One UI 6 (Android 14)" : "One UI 8 (Android 16)");
