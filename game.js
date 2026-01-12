// GCT Departures v6
const canvas = document.getElementById("world");
const ctx = canvas.getContext("2d");

const timeLabel = document.getElementById("timeLabel");
const trainList = document.getElementById("trainList");
const departedList = document.getElementById("departedList");
const audioStatus = document.getElementById("audioStatus");

const selectedNone = document.getElementById("selectedNone");
const doorPanel = document.getElementById("doorPanel");
const selName = document.getElementById("selName");
const selLine = document.getElementById("selLine");
const selTrack = document.getElementById("selTrack");
const selSched = document.getElementById("selSched");
const selNow = document.getElementById("selNow");
const selDoor = document.getElementById("selDoor");
const selBuzz = document.getElementById("selBuzz");

const btnOpen = document.getElementById("btnOpen");
const btnClose = document.getElementById("btnClose");
const btnBuzz = document.getElementById("btnBuzz");

const toast = document.getElementById("toast");

function showToast(msg, ms=1500){
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(()=>toast.classList.add("hidden"), ms);
}

// ---------- Audio ----------
const SOUND_URLS = {
  "M8": ["audio/M8.mp3","audio/m8.mp3"],
  "M7A": ["audio/M7A.mp3","audio/m7a.mp3"],
  "M3A": ["audio/M3A.mp3","audio/m3a.mp3"],
  "DIESEL": ["audio/DIESEL.mp3","audio/diesel.mp3"],
};
let audioUnlocked = false;

async function tryPlay(url){
  const a = new Audio(url);
  a.volume = 1.0;
  await a.play();
  return a;
}

async function playDoorBeep(trainType){
  const candidates = SOUND_URLS[trainType] || SOUND_URLS["M7A"];
  let lastErr = null;
  for(const url of candidates){
    try{
      const a = await tryPlay(url);
      return a;
    }catch(e){
      lastErr = e;
    }
  }
  const msg = (lastErr && lastErr.name) ? `${lastErr.name}: tap the map once, then try again` : "Audio blocked: tap the map once";
  showToast(msg, 2200);
  throw lastErr || new Error("Audio blocked");
}

function unlockAudioOnce(){
  if(audioUnlocked) return;
  audioUnlocked = true;
  if(audioStatus) audioStatus.textContent = "unlocked";
  // attempt a tiny unlock play
  playDoorBeep("M7A").then(a=>{
    a.pause(); a.currentTime = 0;
  }).catch(()=>{});
  showToast("Audio unlocked");
}

document.querySelectorAll(".snd").forEach(btn=>{
  btn.addEventListener("click", async ()=>{
    unlockAudioOnce();
    await playDoorBeep(btn.dataset.tt);
  });
});

// ---------- Helpers ----------
function rnd(arr){ return arr[Math.floor(Math.random()*arr.length)]; }
function clamp(v,a,b){ return Math.max(a, Math.min(b,v)); }
function fmtTime(sec){
  const m = Math.floor(sec/60);
  const s = sec%60;
  const si = Math.floor(s);
  const tenths = Math.floor((s - si)*10 + 1e-6);
  return `${String(m).padStart(2,"0")}:${String(si).padStart(2,"0")}.${tenths}`;
}
function fmtTimeNoTenths(sec){
  const m = Math.floor(sec/60);
  const r = Math.floor(sec%60);
  return `${String(m).padStart(2,"0")}:${String(r).padStart(2,"0")}`;
}
function fmtDelta(d){
  const sign = d >= 0 ? "+" : "−";
  const v = Math.abs(d);
  return `${sign}${v.toFixed(1)}s`;
}

// ---------- World ----------
const WORLD = { w: 3000, h: 640, cameraX: 0 };
const TRACK_COUNT = 18;
const trackY0 = 110;
const trackGap = 28;

const TRACKS = [];
for(let i=0;i<TRACK_COUNT;i++) TRACKS.push({ index: i+1, y: trackY0 + i*trackGap });

const PLATFORMS = [];
for(let i=0;i<TRACKS.length-1;i++){
  const yMid = (TRACKS[i].y + TRACKS[i+1].y)/2;
  if(i % 2 === 0) PLATFORMS.push({ y: yMid, h: trackGap-6 });
}
function pickPlatformForTrack(trackIndex){
  let best = PLATFORMS[0], bestD = Infinity;
  const ty = TRACKS[trackIndex-1].y;
  for(const p of PLATFORMS){
    const d = Math.abs(p.y - ty);
    if(d < bestD){ bestD = d; best = p; }
  }
  return best;
}

// ---------- Destination -> equipment rules ----------
const HUDSON = ["Poughkeepsie","Croton-Harmon","Tarrytown","Yonkers"];
const HARLEM = ["White Plains","North White Plains","Mount Kisco","Southeast","Wassaic"];
const NEW_HAVEN = ["Stamford","Greenwich","Bridgeport","New Haven","Danbury"];

const LINES = [
  {name:"Hudson", destPool: HUDSON, weights: [0.22,0.18,0.32,0.28]},
  {name:"Harlem", destPool: HARLEM, weights: [0.22,0.22,0.16,0.30,0.10]},
  {name:"New Haven", destPool: NEW_HAVEN, weights: [0.40,0.15,0.10,0.27,0.08]},
];

function pickWeighted(pool, weights){
  const sum = weights.reduce((a,b)=>a+b,0);
  let r = Math.random()*sum;
  for(let i=0;i<pool.length;i++){
    r -= weights[i];
    if(r <= 0) return pool[i];
  }
  return pool[pool.length-1];
}

function pickTypeFor(line, dest){
  if(line === "Hudson"){
    if(dest === "Poughkeepsie") return "DIESEL";
    if(dest === "Croton-Harmon"){
      const r = Math.random();
      if(r < 0.08) return "M8";
      return rnd(["M3A","M7A","DIESEL"]);
    }
    return rnd(["M3A","M7A"]);
  }
  if(line === "New Haven"){
    if(dest === "Danbury") return "DIESEL";
    const r = Math.random();
    if(r < 0.88) return "M8";
    if(r < 0.95) return "M7A";
    return "DIESEL";
  }
  if(line === "Harlem"){
    if(dest === "Wassaic") return "DIESEL";
    const r = Math.random();
    if(r < 0.12) return "M8";
    if(r < 0.16) return "DIESEL";
    return rnd(["M7A","M3A"]);
  }
  return rnd(["M7A","M8","M3A","DIESEL"]);
}

// ---------- Simulation ----------
let startTime = performance.now();
let nowSec = 0;

let nextTrainId = 600;
const trains = [];
const departed = [];
const people = [];

const CLOSE_DURATION = 1.25;
const DEPART_ACCEL = 220;
const DEPART_MAX = 470;

function makeDoors(){
  const rel = [0.20, 0.40, 0.60, 0.80];
  return rel.map((r,i)=>({ index:i, rel:r, state:"open", t:0, flash:0, lastObstruct: -999 }));
}
function doorWorldX(t, d){ return t.x + t.w * d.rel; }

function trackIsClear(trackIndex){
  const spawnX = 220;
  for(const t of trains){
    if(t.state==="gone") continue;
    if(t.track !== trackIndex) continue;
    if(Math.abs(t.x - spawnX) < 320) return false;
  }
  return true;
}
function pickClearTrack(){
  const shuffled = TRACKS.map(t=>t.index).sort(()=>Math.random()-0.5);
  for(const ti of shuffled){
    if(trackIsClear(ti)) return ti;
  }
  return null;
}

function spawnTrain(){
  const track = pickClearTrack();
  if(track === null) return;

  const lineObj = rnd(LINES);
  const dest = pickWeighted(lineObj.destPool, lineObj.weights);
  const line = lineObj.name;
  const type = pickTypeFor(line, dest);

  const t = {
    id: nextTrainId++,
    line, dest, type,
    track,
    x: 220,
    y: TRACKS[track-1].y,
    w: 270,
    h: 16,
    doors: makeDoors(),
    platform: pickPlatformForTrack(track),
    state: "boarding",
    schedAt: nowSec + (65 + Math.random()*95),
    buzzed: false,
    departSpeed: 0,
  };
  trains.push(t);

  const initial = 7 + Math.floor(Math.random()*10);
  for(let i=0;i<initial;i++) spawnPassenger(t, false);
}

function spawnPassenger(t, runner=false, forcedDoor=null){
  const p = t.platform;
  const px = 20 + Math.random()*110;
  const py = p.y + (Math.random()*p.h - p.h/2);
  const speed = runner ? (95 + Math.random()*80) : (24 + Math.random()*20);

  let best = 0, bestDist = Infinity;
  for(const d of t.doors){
    const dx = (doorWorldX(t,d) - px);
    if(Math.abs(dx) < bestDist){ bestDist = Math.abs(dx); best = d.index; }
  }
  if(forcedDoor !== null) best = forcedDoor;

  people.push({
    x: px, y: py,
    speed,
    targetTrainId: t.id,
    doorIndex: best,
    state: "toTrain",
    laneY: p.y + (Math.random()*10 - 5),
    jitter: Math.random()*9999,
    fade: 1,
  });
}

function getTrainById(id){ return trains.find(t=>t.id===id) || null; }

let selectedTrainId = null;

function overallDoorStatus(t){
  const states = t.doors.map(d=>d.state);
  const allOpen = states.every(s=>s==="open");
  const allClosed = states.every(s=>s==="closed");
  const anyClosing = states.some(s=>s==="closing");
  if(allOpen) return "OPEN";
  if(allClosed) return "CLOSED";
  if(anyClosing) return "CLOSING";
  return "MIXED";
}

function setSelected(t){
  selectedTrainId = t ? t.id : null;
  if(!t){
    selectedNone.classList.remove("hidden");
    doorPanel.classList.add("hidden");
    return;
  }
  selectedNone.classList.add("hidden");
  doorPanel.classList.remove("hidden");
  updateDoorPanel(t);
}

function updateDoorPanel(t){
  selName.textContent = `${t.type} • ${t.dest}`;
  selLine.textContent = t.line;
  selTrack.textContent = `Track ${t.track}`;
  selSched.textContent = fmtTime(t.schedAt);
  selNow.textContent = fmtTime(nowSec);
  selDoor.textContent = overallDoorStatus(t);
  selBuzz.textContent = t.buzzed ? "ON" : "OFF";
}

btnOpen.addEventListener("click", ()=>{
  const t = getTrainById(selectedTrainId);
  if(!t || t.state!=="boarding") return;
  unlockAudioOnce();
  t.buzzed = false;
  for(const d of t.doors){ d.state="open"; d.t=0; }
  showToast("Doors OPEN");
});

btnClose.addEventListener("click", async ()=>{
  const t = getTrainById(selectedTrainId);
  if(!t || t.state!=="boarding") return;
  unlockAudioOnce();

  const anyOpen = t.doors.some(d=>d.state==="open");
  if(!anyOpen){
    showToast("Doors already closing/closed");
    return;
  }
  for(const d of t.doors){
    if(d.state==="open"){
      d.state="closing";
      d.t=CLOSE_DURATION;
    }
  }
  for(const p of people){
    if(p.targetTrainId===t.id && p.state==="toTrain"){
      if(Math.random() < 0.18) p.speed = Math.max(p.speed, 120 + Math.random()*70);
    }
  }
  try { await playDoorBeep(t.type); } catch(e) {}
  showToast("Doors CLOSING…");
});

btnBuzz.addEventListener("click", ()=>{
  const t = getTrainById(selectedTrainId);
  if(!t || t.state!=="boarding") return;
  t.buzzed = true;
  showToast("BUZZ — depart when closed");
});

// ---------- Input ----------
let dragging=false, dragStartX=0, camStartX=0;

canvas.addEventListener("pointerdown",(e)=>{
  canvas.setPointerCapture(e.pointerId);
  dragging=true;
  dragStartX=e.clientX;
  camStartX=WORLD.cameraX;
  unlockAudioOnce();
});
canvas.addEventListener("pointermove",(e)=>{
  if(!dragging) return;
  const dx=e.clientX-dragStartX;
  WORLD.cameraX = clamp(camStartX - dx, 0, WORLD.w - canvas.width);
});
canvas.addEventListener("pointerup",(e)=>{
  dragging=false;
  const moved = Math.abs(e.clientX - dragStartX);
  if(moved < 6){
    const rect = canvas.getBoundingClientRect();
    const mx = (e.clientX-rect.left) * (canvas.width/rect.width);
    const my = (e.clientY-rect.top)  * (canvas.height/rect.height);
    const wx = mx + WORLD.cameraX;
    const wy = my;

    const hit = trains.filter(t=>t.state!=="gone")
      .find(t=> wx>=t.x && wx<=t.x+t.w && wy>=t.y-12 && wy<=t.y+12);
    if(hit){
      setSelected(hit);
      camToTrain(hit);
    }
  }
});

// ---------- Spawn behavior ----------
function spawnRateFor(t){
  const until = t.schedAt - nowSec;
  const lateBy = nowSec - t.schedAt;
  const doors = overallDoorStatus(t);
  if(doors !== "OPEN") return 0;

  if(until > 70) return 0.08;
  if(until > 30) return 0.18;
  if(until > 10) return 0.28;
  if(until >= 0) return 0.38;
  if(lateBy > 12) return 0.00;
  if(lateBy > 6) return 0.03;
  return 0.06;
}

function obstructionChance(t){
  const until = t.schedAt - nowSec;
  const lateBy = nowSec - t.schedAt;
  if(lateBy > 10) return 0.005;
  if(lateBy > 4) return 0.015;
  if(until <= 7 && until >= -0.8) return 0.075;
  if(until <= 18) return 0.045;
  return 0.015;
}

let spawnCooldown = 0;

function update(dt){
  nowSec = (performance.now() - startTime)/1000;
  timeLabel.textContent = fmtTime(nowSec);

  spawnCooldown -= dt;
  if(spawnCooldown <= 0){
    const active = trains.filter(t=>t.state!=="gone").length;
    if(active < 7) spawnTrain();
    spawnCooldown = 11 + Math.random()*10;
  }

  for(const t of trains){
    if(t.state!=="boarding") continue;
    const rate = spawnRateFor(t);
    if(rate <= 0) continue;
    t._spawnAcc = (t._spawnAcc || 0) + rate * dt;
    while(t._spawnAcc >= 1.0){
      t._spawnAcc -= 1.0;
      const runner = Math.random() < 0.10;
      let forcedDoor = null;
      if(runner && Math.random() < 0.65) forcedDoor = 0;
      spawnPassenger(t, runner, forcedDoor);
    }
  }

  for(const t of trains){
    if(t.state !== "boarding") continue;
    for(const d of t.doors){
      if(d.flash > 0) d.flash = Math.max(0, d.flash - dt);
      if(d.state === "closing"){
        d.t -= dt;
        if(d.t <= 0){
          d.state = "closed";
          d.t = 0;
        }
      }
    }
  }

  for(const t of trains){
    if(t.state==="gone") continue;

    if(t.state==="boarding"){
      const allClosed = t.doors.every(d=>d.state==="closed");
      if(t.buzzed && allClosed){
        t.state = "departing";
        t.departSpeed = 18;

        departed.unshift({
          id: t.id,
          line: t.line, dest: t.dest, type: t.type,
          track: t.track,
          schedAt: t.schedAt,
          actualAt: nowSec
        });

        for(const p of people){
          if(p.targetTrainId === t.id && p.state === "toTrain"){
            p.state = (Math.random()<0.55) ? "missedRun" : "missedWait";
            p._missT = 0.8 + Math.random()*1.2;
          }
        }
        showToast("Departing!");
      }
    } else if(t.state==="departing"){
      t.departSpeed = Math.min(470, t.departSpeed + 220*dt);
      t.x += t.departSpeed * dt;
      t.y = TRACKS[t.track-1].y;
      if(t.x - WORLD.cameraX > canvas.width + 320){
        t.state = "gone";
      }
    }
  }

  for(const p of people){
    if(p.state === "boarded") continue;

    const t = getTrainById(p.targetTrainId);

    if(p.state === "missedRun"){
      p._missT -= dt;
      p.x += (85 + 30*Math.sin(p.jitter + nowSec*2)) * dt;
      p.y += (Math.random()*2 - 1) * 10 * dt;
      if(p._missT <= 0){
        p.state = "disperse";
      }
      continue;
    }
    if(p.state === "missedWait"){
      p.fade -= dt*0.12;
      if(p.fade <= 0.1) p.state = "disperse";
      continue;
    }
    if(p.state === "disperse"){
      p.fade -= dt*0.20;
      if(p.fade <= 0) p._gone = true;
      continue;
    }

    if(!t || t.state!=="boarding"){
      p.state = "disperse";
      continue;
    }

    const d = t.doors[p.doorIndex] || t.doors[0];
    const doorX = doorWorldX(t, d);
    const doorY = t.platform.y;

    const laneTargetX = t.x - 40;
    const laneTargetY = p.laneY;
    const toLane = Math.abs(p.y - laneTargetY) > 6 || p.x < laneTargetX - 12;

    let tx, ty;
    if(toLane){ tx = laneTargetX; ty = laneTargetY; }
    else { tx = doorX; ty = doorY; }

    const dx = tx - p.x;
    const dy = ty - p.y;
    const dist = Math.hypot(dx,dy);
    if(dist > 0.001){
      const step = p.speed * dt;
      p.x += (dx/dist) * Math.min(step, dist);
      p.y += (dy/dist) * Math.min(step, dist);
    }

    const nearDoor = Math.hypot(p.x-doorX, p.y-doorY) < 9;
    if(nearDoor){
      if(d.state === "open"){
        p.state = "boarded";
      } else if(d.state === "closing"){
        const canObstructNow = d.t < 0.33;
        const cdOk = (nowSec - d.lastObstruct) > 1.35;
        if(canObstructNow && cdOk && Math.random() < obstructionChance(t)){
          d.state = "open";
          d.t = 0;
          d.flash = 0.7;
          d.lastObstruct = nowSec;
          p.state = "boarded";
          showToast("Door obstructed — reopening");
        } else {
          p.x = clamp(p.x, doorX-14, doorX-6);
        }
      } else {
        p.x = clamp(p.x, doorX-14, doorX-6);
      }
    }
  }

  for(let i=people.length-1;i>=0;i--){
    if(people[i]._gone) people.splice(i,1);
  }

  const sel = getTrainById(selectedTrainId);
  if(sel) updateDoorPanel(sel);
  rebuildLists();
}

function camToTrain(t){
  WORLD.cameraX = clamp(t.x - canvas.width*0.35, 0, WORLD.w - canvas.width);
}

function rebuildLists(){
  const upcoming = trains.filter(t=>t.state!=="gone")
    .sort((a,b)=>a.schedAt-b.schedAt)
    .slice(0, 14);

  trainList.innerHTML = "";
  for(const t of upcoming){
    const card = document.createElement("div");
    card.className = "trainCard";
    card.addEventListener("click", ()=>{
      setSelected(t);
      camToTrain(t);
    });

    const ds = overallDoorStatus(t);
    const eta = t.schedAt - nowSec;
    const tagClass = ds==="OPEN" ? "open" : (ds==="CLOSED" ? "closed" : "closing");
    const rare = (t.line==="Harlem" && t.type==="M8") ? " • (rare M8 sub)" : "";

    card.innerHTML = `
      <div class="top">
        <div><b>${t.line}</b> → ${t.dest}</div>
        <div class="tag ${tagClass}">${ds}</div>
      </div>
      <div class="small">Track ${t.track} • ${t.type}${rare} • sched ${fmtTimeNoTenths(t.schedAt)} • in ${Math.max(0,Math.floor(eta))}s</div>
    `;
    trainList.appendChild(card);
  }

  departedList.innerHTML = "";
  for(const d of departed.slice(0, 12)){
    const delta = d.actualAt - d.schedAt;
    const onTime = Math.abs(delta) <= 5.0;
    const tag = onTime ? ["ON TIME","good"] : ["LATE","bad"];

    const card = document.createElement("div");
    card.className = "trainCard";
    card.innerHTML = `
      <div class="top">
        <div><b>${d.line}</b> → ${d.dest}</div>
        <div class="tag ${tag[1]}">${tag[0]}</div>
      </div>
      <div class="small">Track ${d.track} • ${d.type} • actual ${fmtTime(d.actualAt)} • ${fmtDelta(delta)}</div>
    `;
    departedList.appendChild(card);
  }
}

// ---------- Drawing ----------
function drawPerson(p, ox){
  const alpha = clamp(p.fade ?? 1, 0, 1);
  ctx.fillStyle = `rgba(255,255,255,${0.78*alpha})`;
  ctx.beginPath();
  ctx.arc(ox+p.x, p.y-3, 2.2, 0, Math.PI*2);
  ctx.fill();
  ctx.fillRect(ox+p.x-1.2, p.y-2, 2.4, 6);
}

function drawDoorMarker(t, d, ox){
  const x = ox + doorWorldX(t, d);
  const y = t.y - 8;
  const h = t.h;

  let gap = 10;
  if(d.state === "closed") gap = 2;
  if(d.state === "closing"){
    const p = clamp(d.t / 1.25, 0, 1);
    gap = 2 + 8*p;
  }

  if(d.flash > 0){
    ctx.fillStyle = "rgba(239,68,68,0.88)";
    ctx.fillRect(x-7, y, 14, h);
  }

  ctx.fillStyle = "rgba(0,0,0,0.50)";
  ctx.fillRect(x-gap/2, y, gap, h);
}

function draw(){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const ox = -WORLD.cameraX;

  ctx.fillStyle = "#06101a";
  ctx.fillRect(0,0,canvas.width,canvas.height);

  const sel = trains.find(t=>t.id===selectedTrainId && t.state!=="gone");
  if(sel){
    const y = TRACKS[sel.track-1].y;
    ctx.fillStyle = "rgba(96,165,250,0.08)";
    ctx.fillRect(0, y-16, canvas.width, 32);
  }

  for(const p of PLATFORMS){
    const y = p.y - p.h/2;
    ctx.fillStyle = "rgba(255,255,255,0.05)";
    ctx.fillRect(ox+0, y, WORLD.w, p.h);
  }

  for(const tr of TRACKS){
    const y = tr.y;
    ctx.strokeStyle = "rgba(180,210,255,0.16)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ox+0, y);
    ctx.lineTo(ox+WORLD.w, y);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for(let x=0; x<WORLD.w; x+=70){
      ctx.beginPath();
      ctx.moveTo(ox+x, y-5);
      ctx.lineTo(ox+x+18, y+5);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.font = "12px system-ui";
    ctx.fillText("Track "+tr.index, 12, y-10);
  }

  for(const p of people){
    if(p.state==="boarded" || p._gone) continue;
    drawPerson(p, ox);
  }

  for(const t of trains){
    if(t.state==="gone") continue;
    t.y = TRACKS[t.track-1].y;

    let fill = "rgba(148,163,184,0.86)";
    const ds = overallDoorStatus(t);
    if(ds==="OPEN") fill = "rgba(34,197,94,0.78)";
    if(ds==="CLOSING") fill = "rgba(250,204,21,0.80)";
    if(t.state==="departing") fill = "rgba(96,165,250,0.88)";
    if(t.id === selectedTrainId) fill = "rgba(96,165,250,0.92)";

    ctx.fillStyle = fill;
    ctx.fillRect(ox+t.x, t.y-8, t.w, t.h);

    for(const d of t.doors) drawDoorMarker(t, d, ox);

    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(ox+t.x, t.y-28, 190, 16);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.font = "12px system-ui";
    ctx.fillText(`Tr ${t.track} • ${t.type} • ${t.dest}`, ox+t.x+6, t.y-16);
  }

  const ratio = canvas.width / WORLD.w;
  const barW = Math.max(50, canvas.width * ratio);
  const maxCam = (WORLD.w - canvas.width) || 1;
  const barX = (WORLD.cameraX / maxCam) * (canvas.width - barW);

  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(10, canvas.height-18, canvas.width-20, 8);
  ctx.fillStyle = "rgba(96,165,250,0.55)";
  ctx.fillRect(10+barX, canvas.height-18, barW, 8);
}

let last = performance.now();
function loop(){
  const now = performance.now();
  const dt = Math.min(0.05, (now-last)/1000);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}

// Start
for(let i=0;i<5;i++) spawnTrain();
rebuildLists();
loop();
