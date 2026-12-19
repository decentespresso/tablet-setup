# Decent tablet setup

![The page after a finished run](media/screenshot.jpg)

**Use it:** https://decentespresso.github.io/tablet-setup/ in Google Chrome or Microsoft Edge on a computer.

This page sets up a Samsung tablet for a Decent espresso machine over a USB-C cable, with nobody touching the tablet. It takes a factory-fresh tablet, or erases one that has been used, and leaves it with:

- the latest Samsung software
- Decaid and the Decent Help app, alone on the home screen, with the machine's wallpaper
- no lock screen, a long screen timeout, and no unneeded Samsung and Google apps
- the side button's long press opening the power-off menu (not an assistant)

It works in Chrome because Chrome can talk to USB devices (WebUSB). There's nothing to install.

## On Linux

Tested on Ubuntu with Google Chrome (2026-12-18, SM-X210 tablets on Android 15 and 16). Two things
need doing once, by someone who can use `sudo`:

1. Let Chrome use Samsung tablets. Without this rule Chrome lists the tablet but can't open it:

   ```
   echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="04e8", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/51-android.rules
   sudo udevadm control --reload-rules
   ```

   Then unplug the tablet and plug it back in.

2. Stop the desktop from opening the tablet as a phone (GNOME's gvfs MTP service). It takes the
   tablet's USB connection, so the page can't read the tablet's model, and the "Allow USB
   debugging?" step can stall:

   ```
   sudo chmod -x /usr/libexec/gvfsd-mtp /usr/libexec/gvfs-mtp-volume-monitor && pkill -f 'gvfs.*mtp'
   ```

   (Undo: `sudo chmod +x` the same two files.) This stops the file manager from showing phones
   and tablets plugged in over USB.

## Tablets it knows

| Tablet | Models | Samsung software | Machine |
|---|---|---|---|
| Galaxy Tab A9+ | SM-X210, SM-X216 | One UI 8 (Android 16) | Bengle |

Other tablets are refused, because each model and each Samsung software version has its own setup screens, at their own positions. To add one, measure its setup screens and add a profile in `src/probe.js` and `src/clickthrough.js`.

## How it works

1. **Identify:** before anything else, the page reads the tablet's model and Samsung software over USB (MTP), and refuses a tablet it has no profile for.
2. **Erase:** if the tablet has already been set up, the page offers to factory-reset it first. For customers, a reset on
   the tablet itself works better (Settings > General management > Reset > Factory data reset, with the cable unplugged,
   then plug it in on the first setup screen): plugging in a tablet that has finished booting is the cleanest start. The tablet's
   USB can jam when the page talks to it while it boots after the page's own erase.
3. **Setup screens:** the page registers a USB keyboard and mouse on the tablet (Android Open Accessory 2) and answers Samsung's first-start screens with keys (Tab, Enter, arrows), which work whatever language the tablet starts in. Then it turns on USB debugging, which still uses mouse clicks at measured positions (`src/aoa.js`, `src/clickthrough.js`).
4. **Setup steps:** it allows USB debugging for itself and uses adb from the browser ([Tango](https://github.com/yume-chan/ya-webadb)) to run the steps: Wi-Fi, Samsung update, app removal, Decaid, Decent Help, settings, Chrome's first run, home screen (`src/adb.js`, `src/setup.js`, `src/ui.js`).

- **Decaid:** the latest Decaid release comes through Decent's mirror at fast.decentespresso.com, because GitHub's download server doesn't let web pages read its files. Its SHA-256 checksum is checked against the release.
- **Wi-Fi:** the Wi-Fi name and password are kept in the browser and sent only to the tablet.

## Decent Help app

`help-app/` is a tiny Android app: an icon that opens https://decentespresso.com/help, and the wallpaper. `help-app/build.sh` builds and signs it. The signing key (`help-release.jks` + `help-release.pass`) is not in this repository, and updates must be signed with the same key. Copy the built `decent-help.apk` to the top folder, where the page loads it from.

## Working on it

```
npm install
npm run build            # src/ -> dist/app.js (commit dist/app.js: GitHub Pages serves this folder as is)
python3 dev-server.py    # http://127.0.0.1:8790/   add ?dev for a "start at step" menu
```

- **Test server:** `dev-server.py` passes Decaid's release files through from GitHub. If there's a `wifi.conf` next to it (`WIFI_SSID=`, `WIFI_PASS=`, never committed), it uses that Wi-Fi when none is typed in.
- **Mac adb server:** stop it first (`adb kill-server`). If it runs, it holds the tablet and Chrome can't use it. `adb devices` starts it again.
- **Device picker:** the first time, a person must pick the tablet in Chrome's list. Chrome closes that list by itself when a browser extension is driving the tab.
- **Jammed USB:** the tablet's USB can jam: it then refuses every USB request, and only unplugging it clears that (a USB reset from the browser doesn't). It happened when the page talked to the tablet within seconds of it coming back onto USB (while booting after an erase or a restart), and after reloading the page mid-adb. Every jam seen so far was on the first contact within a few minutes of the tablet booting (adb doesn't answer then either), and none on a tablet erased from its own Settings and left a few minutes at its first screen. So the page leaves the tablet alone for a minute after it arrives on USB (also when it was plugged in before the page was opened), gives up on any USB request after 5 seconds, and asks for a replug if the tablet still refuses after 30 s. The tablet also leaves USB and comes back by itself at a few moments (Home on the last setup screen, sometimes twice; USB debugging turned on; an erase), and a request sent during such a drop jammed it, so at those moments the page sends nothing, not even its keep-awake key, until the tablet has stayed on USB for 30 s (a minute after an erase). A cheap USB hub makes jams and slow spells (keys taking a second) much more common: on a Mac with the tablet behind a Terminus FE1.1s hub it jammed on most runs, while a Linux laptop with the tablet plugged straight in finished run after run. The page carries on by itself after the replug.

Licence: GPL-3.0.
