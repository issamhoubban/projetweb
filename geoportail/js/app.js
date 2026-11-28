const map = L.map("map", {center: MAP_START.center, zoom: MAP_START.zoom});
L.control.scale({imperial:false}).addTo(map);

// ---------- Fonds de carte ----------
let base;
const baseSel = document.getElementById("basemap");
Object.keys(BASEMAPS).forEach(k => baseSel.add(new Option(k, k)));
function setBase(k){
  if(base) map.removeLayer(base);
  base = L.tileLayer(BASEMAPS[k][0], {attribution: BASEMAPS[k][1], maxZoom: 18}).addTo(map);
  base.bringToBack();
}
baseSel.onchange = () => setBase(baseSel.value);
setBase(baseSel.value);

// ---------- Rasters : GeoTIFF servis par GitHub, lus et dessinés dans le navigateur ----------
// Petit raster (<= MEM_LIMIT pixels) : chargé en entier en mémoire (rapide, clic et statistiques instantanés).
// Gros raster : lu à la demande par tuiles (requêtes HTTP Range). C'est fluide seulement si le fichier est un
// GeoTIFF « cloud » avec pyramides (voir make_cog.py), sinon chaque tuile oblige à décoder une grande partie du fichier.
const MEM_LIMIT = 15e6;
const rasterCache = new Map();   // url -> Promise<georaster>
const relName = url => url.startsWith(GH_BASE) ? url.slice(GH_BASE.length) : url;

function loadRaster(url){
  let p = rasterCache.get(url);
  if(!p){
    p = (async () => {
      let lazy;
      try{ lazy = await parseGeoraster(url); }                      // en-tête seulement (requêtes Range)
      catch(err){ throw new Error(`Fichier introuvable ou illisible dans GitHub : ${relName(url)}`); }
      if(lazy.projection && lazy.projection !== 4326) throw new Error(`${relName(url)} n'est pas en EPSG:4326 (projection ${lazy.projection})`);
      if(lazy.width * lazy.height > MEM_LIMIT){ lazy.lazy = true; return lazy; }
      const r = await fetch(url);
      if(!r.ok) throw new Error(`Erreur ${r.status} pour ${relName(url)}`);
      return parseGeoraster(await r.arrayBuffer());                 // tout en mémoire
    })();
    p.catch(() => rasterCache.delete(url));
    rasterCache.set(url, p);
    if(rasterCache.size > 10) rasterCache.delete(rasterCache.keys().next().value);   // garde les 10 plus récents
  }
  return p;
}

const isNum = (g, v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e30 && v !== g.noDataValue;

// Valeur d'une bande (numérotée à partir de 1) au point lng/lat ; null si hors raster ou sans donnée
async function valueAt(g, lng, lat, band = 1){
  const col = Math.floor((lng - g.xmin) / g.pixelWidth), row = Math.floor((g.ymax - lat) / Math.abs(g.pixelHeight));
  if(col < 0 || row < 0 || col >= g.width || row >= g.height) return null;
  let v;
  if(g.lazy){
    const r = await g.getValues({left: col, top: row, right: col + 1, bottom: row + 1, width: 1, height: 1, resampleMethod: "nearest"});
    v = r[band - 1][0][0];
  }else{
    v = g.values[band - 1][row][col];
  }
  return isNum(g, v) ? v : null;
}

// Grille de pixels exploitable directement (statistiques, export PNG) : un raster en mémoire tel quel,
// un gros raster relu en résolution réduite (maxPx pixels sur le plus grand côté)
async function asGrid(g, maxPx = 2048){
  if(!g.lazy) return g;
  const k = Math.min(1, maxPx / Math.max(g.width, g.height));
  const w = Math.max(1, Math.round(g.width * k)), h = Math.max(1, Math.round(g.height * k));
  const vals = await g.getValues({left: 0, top: 0, right: g.width, bottom: g.height, width: w, height: h, resampleMethod: "nearest"});
  return {values: vals, width: w, height: h, xmin: g.xmin, ymax: g.ymax,
          pixelWidth: Math.abs(g.pixelWidth) * g.width / w, pixelHeight: Math.abs(g.pixelHeight) * g.height / h,
          noDataValue: g.noDataValue, numberOfRasters: vals.length, reduced: true};
}

// ---------- Styles (rampes de couleurs reprises de GeoServer) ----------
const hexRGB = h => { h = h.replace("#", ""); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
Object.values(STYLES).forEach(s => { s.rgb = s.stops.map(([q, c]) => [q, hexRGB(c)]); });

// Couleur [r, g, b] d'une valeur ; null = transparent (sous la première classe, ou au-dessus si above = "hide")
function colorRGB(style, v){
  const st = style.rgb, n = st.length;
  if(v < st[0][0]) return null;
  if(v >= st[n - 1][0]) return (v > st[n - 1][0] && style.above === "hide") ? null : st[n - 1][1];
  for(let i = 1; i < n; i++){
    if(v <= st[i][0]){
      const [q0, c0] = st[i - 1], [q1, c1] = st[i], f = (v - q0) / (q1 - q0);
      return [Math.round(c0[0] + (c1[0] - c0[0]) * f), Math.round(c0[1] + (c1[1] - c0[1]) * f), Math.round(c0[2] + (c1[2] - c0[2]) * f)];
    }
  }
  return null;
}
function colorFn(style, band, g){
  return vals => {
    const v = vals[band - 1];
    if(!isNum(g, v)) return null;
    const c = colorRGB(style, v);
    return c ? `rgb(${c[0]},${c[1]},${c[2]})` : null;
  };
}

// Couche Leaflet d'un fichier GeoTIFF : se comporte comme une couche normale (addTo, setOpacity, setZIndex, événement « load »)
const RasterLayer = L.Layer.extend({
  initialize(c){ this.c = c; this._op = 1; this._z = 200; this._tok = 0; },
  onAdd(m){
    this._map = m;
    const tok = ++this._tok;
    this.fire("loading");
    loadRaster(this.c.url).then(g => {
      if(tok !== this._tok || this._map !== m || this._inner) return;   // retirée entre-temps
      const style = STYLES[this.c.style];
      this._inner = new GeoRasterLayer({
        georaster: g, opacity: this._op, zIndex: this._z, resolution: 256, resampleMethod: "nearest", keepBuffer: 4,
        pixelValuesToColorFn: colorFn(style, this.c.band, g)
      });
            // Chaque couche doit avoir son propre cache de tuiles (la bibliothèque en partage un seul par défaut)
      this._inner.cache = {};
      this._inner.once("load", () => this.fire("load"));
      this._inner.addTo(m);
    }).catch(err => this.fire("rasterror", {message: err.message}));
  },
  onRemove(m){
    this._tok++;
    if(this._inner){ m.removeLayer(this._inner); this._inner = null; }
    this._map = null;
  },
  setOpacity(o){ this._op = o; if(this._inner) this._inner.setOpacity(o); return this; },
  setZIndex(z){ this._z = z; if(this._inner) this._inner.setZIndex(z); return this; }
});

const methodOf = (t, st) => (t.methods || []).find(m => m.id === st.method);
// Fichier GeoTIFF de la sélection courante : {y} = année, {t} = date AAAAMMJJ
function current(t, st){
  const fill = (p, y, tm) => p.replace("{y}", y ?? "").replace("{t}", tm ? tm.replace(/-/g, "") : "");
  if(t.type === "methods"){ const m = methodOf(t, st); return {name: m.layer, url: GH_BASE + fill(m.file, null, st.time), band: t.band || 1, style: t.style}; }
  if(t.type === "single") return {name: t.layer, url: GH_BASE + fill(t.file, null, st.time), band: t.band || 1, style: t.style};
  return {name: t.pattern.replace("{y}", st.year), url: GH_BASE + fill(t.file, st.year), band: t.band || 1, style: t.style};
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const fmtQ = q => Number(q).toLocaleString("fr-FR", {maximumFractionDigits: 3});
// Légende en spectre continu : le dégradé suit exactement la rampe de couleurs de la carte (position proportionnelle aux valeurs).
// Les extrémités sont toujours étiquetées ; les autres repères le sont s'ils ne se chevauchent pas.
function legendHtml(styleId){
  const s = STYLES[styleId];
  if(!s) return "";
  const H = 190, n = s.stops.length, min = s.stops[0][0], span = (s.stops[n - 1][0] - min) || 1;
  const pos = q => (q - min) / span * H;
  const grad = s.stops.map(([q, c]) => `${esc(c)} ${(100 * (q - min) / span).toFixed(2)}%`).join(", ");
  const kept = [];
  [n - 1, 0, ...Array.from({length: Math.max(0, n - 2)}, (_, i) => i + 1)].forEach(i => {
    if(kept.every(k => Math.abs(pos(s.stops[k][0]) - pos(s.stops[i][0])) >= 15)) kept.push(i);
  });
  const ticks = kept.map(i => `<span class="lgtick" style="bottom:${pos(s.stops[i][0]).toFixed(1)}px">${fmtQ(s.stops[i][0])}${s.unit ? " " + esc(s.unit) : ""}</span>`).join("");
  return `${s.title ? `<small>${esc(s.title)}</small>` : ""}
    <div class="lgcont" style="height:${H}px"><div class="lgramp" style="background:linear-gradient(to top, ${grad})"></div><div class="lgticks">${ticks}</div></div>`;
}
// ---------- État : chaque couche affichée est une « instance » d'un thème ----------
const byId = Object.fromEntries(THEMES.map(t => [t.id, t]));
const state = {};   // uid -> {tid, opacity, visible, year, time, method, layer, cur, stale, msg}
let active = [];    // uid ; le haut de la liste est au-dessus sur la carte
let seq = 0;
const T = uid => byId[state[uid].tid];

const activeEl = document.getElementById("active");
const emptyEl = document.getElementById("empty");
const clearBtn = document.getElementById("clearBtn");
const legendsEl = document.getElementById("legends");

// Libellé court de la sélection (méthode, année)
function suffixParts(t, st){
  const p = [];
  if(t.type === "methods") p.push(methodOf(t, st).label);
  if(t.type === "years") p.push(st.year);
  else if(t.times) p.push(st.time.slice(0, 4));
  return p;
}
const layerTitle = uid => { const t = T(uid), p = suffixParts(t, state[uid]); return t.label + (p.length ? " – " + p.join(" – ") : ""); };

// Combinaisons proposées par défaut (les plus récentes d'abord) ; une nouvelle instance prend la première non utilisée
function defaultOptions(t){
  const yrs = t.years ? [...t.years].reverse().filter(y => !(t.lockedYears||[]).includes(y)) : [null];
  const tms = t.times ? [...t.times].reverse() : [null];
  const mts = t.methods ? t.methods.filter(m => !m.locked).map(m => m.id) : [null];
  const out = [];
  mts.forEach(m => tms.forEach(tm => yrs.forEach(y => out.push({year:y, time:tm, method:m}))));
  return out.length ? out : [{year: t.years ? t.years[t.years.length-1] : null, time: t.times ? t.times[0] : null, method: t.methods ? t.methods[0].id : null}];
}
const keyOf = s => `${s.year}|${s.time}|${s.method}`;
function newState(t){
  const used = new Set(active.filter(u => state[u].tid === t.id).map(u => keyOf(state[u])));
  const opts = defaultOptions(t);
  const pick = opts.find(o => !used.has(keyOf(o))) || opts[0];
  return {tid: t.id, opacity: 0.8, visible: true, layer: null, cur: null, msg: "", ...pick};
}

// Message d'état d'une couche (chargement du fichier, erreur)
function setMsg(uid, msg){
  const st = state[uid];
  if(!st) return;
  st.msg = msg;
  const el = activeEl.querySelector(`.lcard[data-id="${uid}"] .lstat`);
  if(el) el.textContent = msg;
}

// ---------- Cache d'instances Leaflet ----------
// Une couche déjà créée (uid + fichier) est réutilisée au lieu d'être recréée : revenir à une année/méthode
// déjà vue est instantané (le raster reste en mémoire dans rasterCache).
const pool = {};   // uid -> { url -> RasterLayer }

function newRasterLayer(uid, c){
  const l = new RasterLayer(c);
  const mine = () => state[uid] && state[uid].layer === l;
  l.on("loading", () => { if(mine()) setMsg(uid, "⏳ chargement du fichier depuis GitHub…"); });
  l.on("load", () => { if(mine()) setMsg(uid, ""); });
  l.on("rasterror", e => { if(mine()) setMsg(uid, "⚠ " + e.message); });
  return l;
}

function buildLayer(uid){
  const t = T(uid), st = state[uid];
  const old = st.layer;
  const c = st.cur = current(t, st);
  const cache = (pool[uid] ||= {});
  const layer = (cache[c.url] ||= newRasterLayer(uid, c));
  layer.setOpacity(st.opacity);
  st.layer = layer;
  setMsg(uid, "");

  if(old && old !== layer) (st.stale ||= []).push(old);
  if(st.visible){
    if(!map.hasLayer(layer)) layer.addTo(map);
    // L'ancienne couche reste affichée jusqu'à ce que la nouvelle soit chargée (pas d'écran vide)
    if(st.stale && st.stale.length){
      layer.once("load", () => {
        (st.stale || []).forEach(l => { if(l !== st.layer) map.removeLayer(l); });
        st.stale = [];
      });
    }
  } else {
    (st.stale || []).forEach(l => map.removeLayer(l));
    st.stale = [];
  }
  applyOrder();
}
function applyOrder(){
  active.forEach((u, i) => state[u].layer && state[u].layer.setZIndex(200 + active.length - i));
}

// ---------- Actions ----------
function addLayer(tid){
  const uid = "L" + (++seq);
  state[uid] = newState(byId[tid]);
  active.unshift(uid);                 // la dernière ajoutée est au-dessus
  buildLayer(uid);
  render();
}
function removeLayer(uid){
  Object.values(pool[uid] || {}).forEach(l => { if(map.hasLayer(l)) map.removeLayer(l); });
  delete pool[uid];
  active = active.filter(x => x !== uid);
  delete state[uid];
  render();
}
function move(uid, dir){
  const i = active.indexOf(uid), j = i + dir;
  if(j < 0 || j >= active.length) return;
  [active[i], active[j]] = [active[j], active[i]];
  applyOrder();
  render();
}

// ---------- Cartes des couches affichées ----------
function selectHtml(t, st){
  if(t.type === "methods"){
    const ms = `<select class="yr" data-k="method" aria-label="Méthode d'estimation">${t.methods.map(m =>
      `<option value="${m.id}" ${m.id===st.method?"selected":""} ${m.locked?"disabled":""}>${esc(m.label)}${m.locked?" 🔒":""}</option>`).join("")}</select>`;
    const ts = `<select class="yr" data-k="time" aria-label="Année">${t.times.map(v =>
      `<option value="${v}" ${v===st.time?"selected":""}>${v.slice(0,4)}</option>`).join("")}</select>`;
    return ms + ts;
  }
  if(t.type === "years"){
    return `<select class="yr" data-k="year" aria-label="Année">${t.years.map(y => {
      const lk = (t.lockedYears||[]).includes(y);
      return `<option value="${y}" ${y===st.year?"selected":""} ${lk?"disabled":""}>${y}${lk?" 🔒":""}</option>`;
    }).join("")}</select>`;
  }
  if(t.times){
    return `<select class="yr" data-k="time" aria-label="Année">${t.times.map(v =>
      `<option value="${v}" ${v===st.time?"selected":""}>${v.slice(0,4)}</option>`).join("")}</select>`;
  }
  return "";
}

function render(){
  activeEl.querySelectorAll(".lcard").forEach(n => n.remove());
  active.forEach((uid, i) => {
    const t = T(uid), st = state[uid];
    const card = document.createElement("div");
    card.className = "lcard" + (st.visible ? "" : " off");
    card.dataset.id = uid;
    card.innerHTML = `
      <div class="lhead">
        <div class="ltitle"><span class="lname">${esc(t.label)}</span>${selectHtml(t, st)}</div>
        <div class="lbtns">
          <button data-a="dup" title="Ajouter une autre année de cette couche" aria-label="Ajouter une autre année">⧉</button>
          <button data-a="up" title="Monter" ${i===0?"disabled":""}>↑</button>
          <button data-a="down" title="Descendre" ${i===active.length-1?"disabled":""}>↓</button>
          <button data-a="eye" title="${st.visible?"Masquer":"Afficher"}">${st.visible?"👁":"🚫"}</button>
          <button data-a="rm" title="Retirer" aria-label="Retirer">✕</button>
        </div>
      </div>
      <div class="row"><span>Opacité</span><input type="range" min="0" max="1" step="0.05" value="${st.opacity}" data-k="opacity"></div>
      <div class="note lstat">${esc(st.msg || "")}</div>
      <button type="button" class="dlbtn" data-a="dl">⬇ Télécharger (PNG / GeoTIFF)</button>
      ${t.note ? `<div class="note">${esc(t.note)}</div>` : ""}`;
    activeEl.appendChild(card);
  });
  emptyEl.hidden = active.length > 0;
  clearBtn.hidden = active.length < 2;
  drawLegends();
}

activeEl.addEventListener("click", e => {
  const b = e.target.closest("button[data-a]");
  if(!b) return;
  const uid = b.closest(".lcard").dataset.id, a = b.dataset.a, st = state[uid];
  if(a === "rm") removeLayer(uid);
  if(a === "dl") openExport(uid);
  if(a === "dup") addLayer(st.tid);
  if(a === "up") move(uid, -1);
  if(a === "down") move(uid, 1);
  if(a === "eye"){
    st.visible = !st.visible;
    st.visible ? st.layer.addTo(map) : map.removeLayer(st.layer);
    applyOrder();
    render();
  }
});
activeEl.addEventListener("input", e => {
  const el = e.target, k = el.dataset.k;
  if(!k) return;
  const uid = el.closest(".lcard").dataset.id, st = state[uid];
  if(k === "opacity"){ st.opacity = +el.value; st.layer.setOpacity(st.opacity); return; }
  if(k === "year") st.year = +el.value;
  if(k === "method") st.method = el.value;
  if(k === "time") st.time = el.value;
  buildLayer(uid);
  drawLegends();
});
clearBtn.onclick = () => [...active].forEach(removeLayer);

// Une légende par jeu de couleurs : les années d'un même thème partagent la même légende
function drawLegends(){
  const shown = active.filter(u => state[u].visible);
  legendsEl.innerHTML = shown.length ? "" : '<p class="hint">La légende des couches affichées apparaît ici.</p>';
  const seen = new Set();
  shown.forEach(u => {
    const t = T(u), c = state[u].cur;
    const key = t.type === "years" ? t.id : c.name;
    if(seen.has(key)) return;
    seen.add(key);
    const same = shown.filter(x => (t.type === "years" ? state[x].tid === t.id : state[x].cur.name === c.name && state[x].tid === t.id));
    const labels = [...new Set(same.map(x => suffixParts(T(x), state[x]).join(" ")))].filter(Boolean).join(", ");
    const d = document.createElement("div");
    d.className = "legend";
    d.innerHTML = `<b>${esc(t.label)}${labels ? " – " + esc(labels) : ""}</b>${legendHtml(c.style)}`;
    legendsEl.appendChild(d);
  });
}

// ---------- Sélecteur de couche ----------
const picker = document.getElementById("picker");
const pList = document.getElementById("pickerList");
const pSearch = document.getElementById("pickerSearch");
const norm = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function renderPicker(){
  const q = norm(pSearch.value.trim());
  const groups = {};
  THEMES.forEach(t => {
    if(q && !norm(t.label + " " + (t.group || "")).includes(q)) return;
    (groups[t.group || "Autres"] ||= []).push(t);
  });
  const names = Object.keys(groups);
  pList.innerHTML = names.length ? names.map(g => `
    <div class="pgroup">${esc(g)}</div>
    ${groups[g].map(t => {
      const n = active.filter(u => state[u].tid === t.id).length;
      const partial = !t.isPremium && ((t.premiumYears||[]).length || (t.methods||[]).some(m => m.premium)) ? '<span class="ptag">certaines options Premium</span>' : "";
      const meta = t.type === "methods" ? t.methods.map(m => m.label).join(" · ") : t.type === "years" ? `${t.years[0]}–${t.years[t.years.length-1]}` : t.times ? t.times.map(v=>v.slice(0,4)).join(" · ") : "";
      if(t.locked) return `<div class="pitem locked" aria-disabled="true"><span>${esc(t.label)} <span class="badge">Indisponible</span></span><small>Cette couche n’est pas accessible dans la version statique.</small></div>`;
      return `<button type="button" class="pitem" data-id="${t.id}">
        <span>${esc(t.label)}${t.isPremium?' <span class="badge">Premium</span>':""} ${partial}</span>
        <small>${n ? `✓ affichée ${n}× · ajouter une autre année` : esc(meta)}</small></button>`;
    }).join("")}`).join("") : '<p class="hint">Aucune couche trouvée.</p>';
}
function openPicker(){ pSearch.value = ""; renderPicker(); picker.showModal(); pSearch.focus(); }
document.getElementById("addBtn").onclick = openPicker;
document.getElementById("pickerClose").onclick = () => picker.close();
picker.addEventListener("click", e => { if(e.target === picker) picker.close(); });
pSearch.addEventListener("input", renderPicker);
pList.addEventListener("click", e => {
  const b = e.target.closest("button.pitem");
  if(!b) return;
  addLayer(b.dataset.id);
  picker.close();
});

// ---------- Interrogation au clic : valeur de chaque couche visible (comparaison d'années) ----------
const info = document.getElementById("info");
async function queryPoint(uid, e){
  const c = state[uid].cur, s = STYLES[c.style] || {};
  try{
    const g = await loadRaster(c.url);
    const v = await valueAt(g, e.latlng.lng, e.latlng.lat, c.band);
    const txt = v === null ? "Aucune donnée ici." : `Valeur : ${fmtQ(v)}${s.unit ? " " + esc(s.unit) : ""}`;
    return `<b>${esc(layerTitle(uid))}</b>${txt}`;
  }catch(err){
    return `<b>${esc(layerTitle(uid))}</b>Valeur indisponible (${esc(err.message)}).`;
  }
}
map.on("click", async e => {
  const ids = active.filter(u => state[u].visible).slice(0, 5);
  if(!ids.length){ info.hidden = true; return; }
  info.innerHTML = "Interrogation…";
  info.hidden = false;
  const parts = await Promise.all(ids.map(u => queryPoint(u, e)));
  info.innerHTML = parts.join("<hr>") + `<br><span class="note">${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)}</span>`;
});

// ---------- Export PNG / GeoTIFF ----------
const exporter = document.getElementById("exporter");
const expStatus = document.getElementById("expStatus");
const expGo = document.getElementById("expGo");
let expId = null;

// Le GeoTIFF est le fichier d'origine complet : emprise et taille ne s'appliquent qu'au PNG
function syncExp(){
  const tif = document.querySelector('input[name="expfmt"]:checked').value === "tif";
  document.getElementById("expExtent").disabled = tif;
  document.getElementById("expSize").disabled = tif;
}
document.querySelectorAll('input[name="expfmt"]').forEach(r => r.addEventListener("change", syncExp));

function openExport(uid){
  expId = uid;
  document.getElementById("expLayer").textContent = layerTitle(uid);
  expStatus.textContent = "";
  expGo.disabled = false;
  syncExp();
  exporter.showModal();
}
document.getElementById("expClose").onclick = () => exporter.close();
exporter.addEventListener("click", e => { if(e.target === exporter) exporter.close(); });

function saveBlob(blob, name){
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

expGo.onclick = async () => {
  const st = state[expId], c = st.cur;
  const fmt = document.querySelector('input[name="expfmt"]:checked').value;
  expGo.disabled = true;
  try{
    if(fmt === "tif"){
      expStatus.textContent = "Téléchargement du GeoTIFF depuis GitHub… (cela peut prendre quelques secondes)";
      const r = await fetch(c.url);
      if(!r.ok) throw new Error(`Erreur ${r.status}`);
      const blob = await r.blob();
      const name = c.url.split("/").pop();
      saveBlob(blob, name);
      expStatus.textContent = `✓ ${name} téléchargé (${(blob.size/1048576).toFixed(1)} Mo).`;
    }else{
      const ext = document.getElementById("expExtent").value;
      const size = +document.getElementById("expSize").value;
      const mb = map.getBounds();
      const b = ext === "view" ? [mb.getWest(), mb.getSouth(), mb.getEast(), mb.getNorth()] : MAROC_BBOX;
      const dx = b[2] - b[0], dy = b[3] - b[1];
      const w = dx >= dy ? size : Math.max(1, Math.round(size * dx / dy));
      const h = dx >= dy ? Math.max(1, Math.round(size * dy / dx)) : size;
      expStatus.textContent = "Préparation de l'image… (cela peut prendre quelques secondes)";
      const g = await asGrid(await loadRaster(c.url));
      const style = STYLES[c.style], rows = g.values[c.band - 1], ph = Math.abs(g.pixelHeight);
      const cv = document.createElement("canvas");
      cv.width = w; cv.height = h;
      const ctx = cv.getContext("2d"), img = ctx.createImageData(w, h), d = img.data;
      for(let j = 0; j < h; j++){
        const lat = b[3] - (j + 0.5) * dy / h, row = Math.floor((g.ymax - lat) / ph);
        if(row < 0 || row >= g.height) continue;
        const line = rows[row];
        for(let i = 0; i < w; i++){
          const col = Math.floor((b[0] + (i + 0.5) * dx / w - g.xmin) / g.pixelWidth);
          if(col < 0 || col >= g.width) continue;
          const v = line[col];
          if(!isNum(g, v)) continue;
          const rgb = colorRGB(style, v);
          if(!rgb) continue;
          const o = 4 * (j * w + i);
          d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      const blob = await new Promise(res => cv.toBlob(res, "image/png"));
      const name = `${c.name}${T(expId).times ? "_" + st.time.slice(0,4) : ""}_${ext}.png`;
      saveBlob(blob, name);
      expStatus.textContent = `✓ ${name} téléchargé (${(blob.size/1048576).toFixed(1)} Mo).`;
    }
  }catch(err){
    expStatus.textContent = "Échec : " + err.message;
  }
  expGo.disabled = false;
};

// ---------- Couches vecteur (fichiers GeoJSON du dépôt GitHub) ----------
const vecEl = document.getElementById("vectors");
const vec = {};   // id -> {layer, data}

async function loadVector(v){
  if(vec[v.id]) return vec[v.id];
  const r = await fetch(GH_BASE + v.file);
  if(!r.ok) throw new Error(r.status === 404 ? `${v.file} introuvable dans le dépôt GitHub` : `Erreur ${r.status}`);
  const data = await r.json();
  return vec[v.id] = {data, layer: L.geoJSON(data, {style: v.style || {}, interactive: false})};
}
async function toggleVector(v, on, statusEl){
  statusEl.textContent = "";
  try{
    if(on){
      statusEl.textContent = "chargement…";
      const o = await loadVector(v);
      o.layer.addTo(map);
      statusEl.textContent = "";
    }else if(vec[v.id]){
      map.removeLayer(vec[v.id].layer);
    }
  }catch(err){
    statusEl.textContent = "indisponible";
    statusEl.title = err.message;
    const cb = vecEl.querySelector(`input[data-v="${v.id}"]`);
    if(cb) cb.checked = false;
  }
}
VECTORS.forEach(v => {
  const row = document.createElement("div");
  row.className = "vrow";
  row.innerHTML = `<label><input type="checkbox" data-v="${esc(v.id)}"> ${esc(v.label)}</label>
    <span class="note"></span><button type="button" class="linkbtn" title="Télécharger en GeoJSON">GeoJSON ⬇</button>`;
  const cb = row.querySelector("input"), st = row.querySelector(".note");
  cb.onchange = () => toggleVector(v, cb.checked, st);
  row.querySelector("button").onclick = async () => {
    try{
      const o = await loadVector(v);
      saveBlob(new Blob([JSON.stringify(o.data)], {type:"application/geo+json"}), `${v.layer}.geojson`);
    }catch(err){ st.textContent = "indisponible"; st.title = err.message; }
  };
  vecEl.appendChild(row);
  if(v.default){ cb.checked = true; toggleVector(v, true, st); }
});