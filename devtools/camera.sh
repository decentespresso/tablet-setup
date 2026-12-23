#!/bin/bash
# The Logitech C930e (046d:0843) by hand, on a Mac, with uvcc (npm install --prefix ~/uvcc uvcc, or CAMTOOL=where-it-is: not a UVCC... name, uvcc reads those itself).
# Its settings are lost when it is unplugged: run "camera.sh set" again after that.
#   camera.sh show                     the settings that matter
#   camera.sh set [EXPOSURE] [FOCUS]   autofocus and auto-exposure off, 50 Hz, no backlight boost,
#                                      exposure 156 and focus 46 unless given (2026-12-23: tablet on a
#                                      stand ~40 cm away, a cover over it against the window's glare)
#   camera.sh sweep CONTROL v1 v2 ...  set each value in turn (8 s apart, for the lens to settle), while
#                                      sweep.py on the frames shows which is sharpest
# Exposure goes in steps: 80 and 120 gave the same picture, so did 160 and 220 (it reads back 156).
# On Linux: v4l2-ctl -d /dev/video0 -c focus_automatic_continuous=0,focus_absolute=46,auto_exposure=1,exposure_time_absolute=156
U="npx --prefix ${CAMTOOL:-$HOME/uvcc} --no-install uvcc --vendor 1133 --product 2115"
case "$1" in
  show) for c in auto_exposure_mode absolute_exposure_time auto_focus absolute_focus power_line_frequency backlight_compensation; do
          echo "$c: $($U get $c 2>&1 | tail -1)"; done ;;
  set) $U set auto_exposure_mode 1; $U set auto_focus 0; $U set power_line_frequency 1; $U set backlight_compensation 0
       $U set absolute_exposure_time "${2:-156}"; $U set absolute_focus "${3:-46}"; "$0" show ;;
  sweep) c=$2; shift 2; for v in "$@"; do $U set "$c" "$v" >/dev/null; echo "$(date +%H%M%S) $c=$v"; sleep 8; done ;;
  *) sed -n 2,11p "$0"; exit 1 ;;
esac
