// adb in the browser, over WebUSB, with the open-source Tango library (@yume-chan/adb).
// This page has its own adb key (kept in the browser), so the tablet asks "Allow USB debugging?"
// once for this browser, separately from any computer's adb.
import { Adb, AdbDaemonTransport, AdbSignatureAuthenticator, AdbPublicKeyAuthenticator } from "@yume-chan/adb";
import { AdbDaemonWebUsbDeviceManager } from "@yume-chan/adb-daemon-webusb";
import AdbWebCredentialStore from "@yume-chan/adb-credential-web";
import { ReadableStream } from "@yume-chan/stream-extra";
import { within, sleep } from "./aoa.js";

const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
const store = new AdbWebCredentialStore("Decent tablet setup");

// The tablet's adb interface, once USB debugging is on (and this page may use the device).
export async function findAdbDevice(serial) {
  const devs = await manager.getDevices();
  return devs.find((d) => !serial || d.serial === serial);
}

// The tablet shows "Allow USB debugging?" when it gets this page's public key (its signature of a
// known key was refused). Tell onPrompt() right as the key goes out, so it can answer the question.
const promptAware = (onPrompt) => async function* (credentials, getNextRequest) {
  for await (const packet of AdbPublicKeyAuthenticator(credentials, getNextRequest)) {
    setTimeout(() => onPrompt?.(), 0);   // the packet goes out when it's yielded
    yield packet;
  }
};

export class Tablet {
  constructor(adb, serial, log) { this.adb = adb; this.serial = serial; this.log = log; }

  // Connect; waits while the tablet shows "Allow USB debugging?" (resolves once it's allowed).
  // Wait for the tablet's adb and log in. Each try gives up after 45 s (WebUSB calls have no time
  // limit, so a tablet that never answers would hang the page): closing the USB device lets go of the
  // stuck request. onNoAnswer() is told when the tablet hasn't answered (usually the "Allow USB
  // debugging?" prompt is waiting, or its USB has jammed).
  static async connect(serial, log, { timeoutMs = 180000, firstTryMs = 45000, onNoAnswer, onPrompt } = {}) {
    const t0 = Date.now();
    let lastErr = "", tries = 0;
    while (Date.now() - t0 < timeoutMs) {
      const d = await findAdbDevice(serial);
      if (d) {
        let timer;
        try {
          const login = (async () => {
            const connection = await d.connect();
            const transport = await AdbDaemonTransport.authenticate({
              serial: d.serial, connection, credentialStore: store,
              authenticators: [AdbSignatureAuthenticator, promptAware(onPrompt)],
            });
            return new Tablet(new Adb(transport), d.serial, log);
          })();
          const t = await Promise.race([login, new Promise((_, no) => (timer = setTimeout(() => no(new Error("NOANSWER")), tries++ ? 45000 : firstTryMs)))]);
          clearTimeout(timer);
          if ((await within(20000, t.sh("echo ok"), "adb shell didn't answer")) === "ok") return t;
          lastErr = "adb shell not ready";
          await t.close();
        } catch (e) {
          clearTimeout(timer);
          lastErr = e.message || String(e);
          if (lastErr === "NOANSWER") {
            lastErr = "the tablet didn't answer";
            onNoAnswer?.();
            try { await d.raw.close(); } catch {}
          }
          if (/busy|claim|Unable to claim/i.test(lastErr))
            log("! another program has the tablet's adb (e.g. adb on this computer: run 'adb kill-server')");
        }
      }
      await sleep(2000);
    }
    throw new Error("adb didn't connect: " + (lastErr || "no tablet with USB debugging on"));
  }


  async close() { try { await this.adb.close(); } catch {} }

  // Shell command output as text, without carriage returns or the trailing newline.
  // No adb shell command is allowed to hang the page: past 2 minutes it fails (installs and the
  // like that take longer pass their own limit).
  async sh(cmd, ms = 120000) {
    const out = await within(ms, this.adb.subprocess.noneProtocol.spawnWaitText(cmd), `the tablet didn't finish '${cmd.slice(0, 40)}' in ${ms / 1000}s`);
    return out.replace(/\r/g, "").replace(/\n$/, "");
  }
  // Fire and forget (errors only logged).
  async run(cmd) { try { await this.sh(cmd); } catch (e) { this.log(`  (${cmd}: ${e.message})`); } }

  async push(bytes, path) {
    const sync = await this.adb.sync();
    try {
      await sync.write({
        filename: path,
        file: new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }),
      });
    } finally { await sync.dispose(); }
  }

  async install(bytes, name, flags = "-r") {
    const path = `/data/local/tmp/${name}`;
    await this.push(bytes, path);
    const out = await this.sh(`pm install ${flags} ${path}; rm -f ${path}`, 10 * 60000);
    return out.trim().split("\n").pop();
  }

  async reboot() { try { await this.sh("reboot"); } catch {} await this.close(); }
}
