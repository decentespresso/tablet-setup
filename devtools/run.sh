#!/bin/bash
# The setup page on the test Chrome, from a shell (through lx.mjs). PAGE=http://127.0.0.1:8791 by default.
#   run.sh start STEP          close every box on the page, start a run from STEP (welcome, settings, s:prepare...)
#   run.sh log [N]             the last N lines (20) of every tablet's box
#   run.sh watch SERIAL RE SEC wait up to SEC seconds until that box's last lines match the regex RE
#   run.sh stop                press Stop on every box
#   run.sh keys SERIAL K...    a USB keyboard and mouse of this shell's own, kept in the page as window.KQ:
#                              wake | waitN | click:x,y | wheel:x,y,n | swipe | any key name the page knows
#                              (home, back, enter, tab, "meta+i"...). Not while the page runs that tablet:
#                              two keyboards on one tablet get in each other's way.
#   run.sh release SERIAL      let go of that keyboard (do it before a run)
cd "$(dirname "$0")"
PAGE=${PAGE:-http://127.0.0.1:8791}
ev() { timeout "${T:-60}" node lx.mjs eval "$PAGE" "$1"; }
case "$1" in
  start) ev "(async()=>{ document.querySelectorAll('.tablet .close').forEach(b=>b.click()); await new Promise(r=>setTimeout(r,1500));
           document.getElementById('from').value='$2'; document.getElementById('start').click(); await new Promise(r=>setTimeout(r,8000));
           return 'from='+document.getElementById('from').value+' boxes: '+[...document.querySelectorAll('.tablet')].map(c=>c.dataset.serial).join(','); })()" ;;
  log) ev "[...document.querySelectorAll('.tablet')].map(c=>'## '+c.dataset.serial+'\n'+c.innerText.split('\n').slice(-${2:-20}).join('\n')).join('\n')" ;;
  watch) end=$((SECONDS+$4))
     while [ $SECONDS -lt $end ]; do
       o=$(T=30 ev "[...document.querySelectorAll('.tablet')].filter(c=>c.dataset.serial=='$2').map(c=>c.innerText.split('\n').slice(-10).join('\n')).join('')" 2>/dev/null)
       echo "$o" | grep -qE "$3" && break; sleep 15
     done; echo "$o" ;;
  stop) ev "[...document.querySelectorAll('.tablet button')].filter(b=>b.innerText==='Stop').map(b=>(b.click(),1)).length+' stopped'" ;;
  keys) S=$2; shift 2
     ARGS=$(python3 -c 'import json,sys;print(json.dumps(sys.argv[1:]))' "$@")
     T=170 ev "(async()=>{ window.KQ=window.KQ||{}; let P=KQ['$S']; if(!P){ P=new __dev.Pad(m=>console.log(m)); P.serial='$S'; await P.connect(); P.gain=2.0414; KQ['$S']=P; }
       for (const k of $ARGS) { if (k.startsWith('wait')) await new Promise(r=>setTimeout(r, +k.slice(4)*1000)); else if (k==='wake') await P.do(()=>P.wake());
         else if (k==='swipe') await P.swipeUp(); else if (k.startsWith('click:')) await P.click(k.slice(6).split(',').map(Number));
         else if (k.startsWith('wheel:')) { const [x,y,n]=k.slice(6).split(',').map(Number); await P.wheel([x,y],n); } else await P.keys(k); }
       return 'ok'; })().catch(e=>'ERR '+e.message)" ;;
  release) ev "(async()=>{ const P=(window.KQ||{})['$2']; if(!P) return 'none'; await P.release?.().catch(()=>{}); delete KQ['$2']; return 'released' })()" ;;
  *) sed -n 2,12p "$0"; exit 1 ;;
esac
