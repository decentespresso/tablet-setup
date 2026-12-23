# Test bench

What Claude used to test the page on real tablets without anyone at the keyboard: a Linux laptop
with the tablets plugged in runs the page in Chrome; a Mac drives that Chrome over its DevTools
port and watches the tablet with a USB camera. None of this is needed to use the page.

## The Linux laptop (tablets plugged in here)

One-time, as root (the person runs these, not a script):

```bash
# USB access for the logged-in user
echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="04e8", MODE="0660", TAG+="uaccess"' > /etc/udev/rules.d/51-android.rules
# Chrome may use Samsung tablets from the local test page without the "pick a device" list
mkdir -p /etc/opt/chrome/policies/managed
echo '{"WebUsbAllowDevicesForUrls":[{"devices":[{"vendor_id":1256}],"urls":["http://127.0.0.1:8791"]}]}' > /etc/opt/chrome/policies/managed/decent-webusb.json
# the laptop must not sleep, and GNOME must not grab the tablet's MTP
systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
chmod -x /usr/libexec/gvfsd-mtp /usr/libexec/gvfs-mtp-volume-monitor
```

Undo: remove the two files, `systemctl unmask` the same targets, `chmod +x` the two gvfs files.

Then, as the user, a Chrome that can be driven from outside (its own profile):

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir=$HOME/.config/chrome-tablet http://127.0.0.1:8791/?dev
```

## The Mac

```bash
# the page, served from this checkout on :8791 (wifi.conf next to it: WIFI_SSID=... / WIFI_PASS=..., never committed)
python3 dev-server.py 8791
# Chrome's DevTools port on :9223, and the laptop reaching this Mac's :8791 as its own 127.0.0.1:8791
ssh -N -L 9223:127.0.0.1:9222 -R 8791:127.0.0.1:8791 user@laptop
```

`?dev` on the page adds the step list ("from") and `window.__dev`.

- `node devtools/lx.mjs list | open URL | new URL | eval PREFIX JS | dialog`: the laptop's Chrome.
  `new` replaces a tab that hangs (reloading the page mid-run leaves a "Leave site?" box that
  blocks it; `dialog` accepts such a box).
- `devtools/run.sh start settings`, `run.sh log`, `run.sh watch SERIAL "== Done|stopped|!!" 5400`,
  `run.sh stop`: a run, from a shell. `run.sh keys SERIAL wake home ...`: a keyboard and mouse of
  the shell's own, for looking around by hand (release it, and stop any run on that tablet, first:
  two keyboards on one tablet get in each other's way).

## The camera (Mac, Logitech C930e)

```bash
cd devtools && python3 -m http.server 8777 --bind 127.0.0.1 &   # then open http://127.0.0.1:8777/camera.html in Chrome
python3 devtools/frames.py &                                     # saves the frames to devtools/frames/
devtools/camera.sh set                                           # manual focus and exposure (again after every unplug)
python3 devtools/frames-sheet.py 092135 092310 sheet.jpg         # what it saw between two times
```

Point it at the tablet in landscape, close enough to read the status bar, with something over it
against reflections. To find the focus: `camera.sh sweep absolute_focus 30 40 46 52 60` and
`frames-sheet.py --sharp X Y W H frames/r*.jpg` on a patch with text (the screen must be on: keep
it awake with `run.sh keys SERIAL wake` every few seconds, from the home screen, not the lock screen,
which goes dark sooner).
