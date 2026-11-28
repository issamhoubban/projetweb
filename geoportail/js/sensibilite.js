// Outil « Régions les plus sensibles à l'érosion » : classe les régions du Maroc à partir des statistiques
// régionales déjà calculées pour le site (data/stats.json) et les affiche en classement + carte (3 classes).
// Aucune nouvelle donnée à préparer : il réutilise les couches érosion, sédiments, MCE, précipitations et biomasse.
(function () {
  "use strict";

  // ---------- Réglages ----------
  // ids  : identifiants des indicateurs de data/stats.json (la valeur de la dernière année disponible est utilisée) ;
  // sign : +1 = plus la valeur est forte, plus la région est sensible ; -1 = l'inverse ;
  // w    : poids par défaut (réglable dans la fenêtre) ; hint : remarque affichée sous le critère.
  const CRITERIA = [
    {id: "erosion",  label: "Érosion des sols",                       ids: ["erosion"],          sign: -1, w: 1,
     hint: "Valeurs négatives = perte de sol : plus c'est négatif, plus la région est sensible."},
    {id: "sediment", label: "Sédiments (EPM)",                        ids: ["sediment"],         sign: +1, w: 1},
    {id: "mce",      label: "Érosion (MCE)",                          ids: ["mce"],              sign: +1, w: 1},
    {id: "precip",   label: "Précipitations annuelles",               ids: ["precip"],           sign: +1, w: 2,
     hint: "Agressivité de la pluie : ce critère compte double par défaut."},
    {id: "agb",      label: "Biomasse aérienne (couvert protecteur)", ids: ["agb_lr", "agb_rf"], sign: -1, w: 1},
  ];
  // Couche vecteur (js/config.js > VECTORS) qui contient les RÉGIONS avec leur nom ; sinon la première couche vecteur.
  const VECTOR_ID = "maroc";
  // Si un nom de la couche carte ne correspond pas à celui des statistiques, ajoute-le ici :
  // "nom dans la couche carte": "nom dans les statistiques".
  const ALIASES = {
    // "Fès-Meknès": "Fez-Meknes",
  };
  const CLASSES = [
    {key: "high", label: "Élevée",  color: "#d73027"},
    {key: "mid",  label: "Moyenne", color: "#fdae61"},
    {key: "low",  label: "Faible",  color: "#1a9850"},
  ];

  const $ = id => document.getElementById(id);
  const fmt = v => v === null || v === undefined ? "—" : Number(v).toLocaleString("fr-FR", {maximumFractionDigits: 3});
  const norm = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // Clé de comparaison des noms : sans accents, sans séparateurs, variantes d'orthographe usuelles unifiées
  const canon = s => norm(s).replace(/ /g, "")
    .replace(/fez/g, "fes").replace(/tangier/g, "tanger").replace(/saguia/g, "sakia").replace(/daraa/g, "draa")
    .replace(/tafilalt/g, "tafilalet").replace(/goulmim/g, "guelmim").replace(/khnifra/g, "khenifra").replace(/eddakhla/g, "dakhla");
  const aliasMap = new Map(Object.entries(ALIASES).map(([a, b]) => [canon(a), canon(b)]));
  function lev(a, b) {
    const m = a.length, n = b.length;
    let prev = Array.from({length: n + 1}, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  let DATA = null, RESULT = null, geoLayer = null, legendCtl = null, fitted = false;

  // ---------- Interface : bouton + fenêtre ----------
  const css = document.createElement("style");
  css.textContent = `
    #sens{width:min(1040px,96vw)}
    .sensgrid{display:grid;grid-template-columns:290px 1fr;gap:16px;align-items:start}
    @media(max-width:820px){.sensgrid{grid-template-columns:1fr}}
    .scrit{margin-bottom:8px}
    .scrit .srow{display:flex;gap:6px;margin:2px 0 0 24px}
    .scrit select{font-size:.78rem;padding:2px 4px;max-width:140px}
    #sensTable{width:100%;border-collapse:collapse;font-size:.85rem}
    #sensTable th,#sensTable td{padding:5px 8px;border-bottom:1px solid #ddd;text-align:left;white-space:nowrap}
    .sbar{position:relative;min-width:120px;height:18px;background:#eee;border-radius:3px;overflow:hidden}
    .sbar i{position:absolute;left:0;top:0;bottom:0}
    .sbar span{position:relative;padding-left:6px;font-weight:600;font-size:.78rem;line-height:18px}
    .spill{display:inline-block;padding:1px 8px;border-radius:10px;color:#222;font-weight:600;font-size:.78rem}
    .senslegend{background:#fff;padding:8px 10px;border-radius:6px;box-shadow:0 1px 5px rgba(0,0,0,.35);font-size:.82rem;line-height:1.5}
    .senslegend i{display:inline-block;width:14px;height:14px;margin-right:6px;vertical-align:-2px;border:1px solid #666}
    .senslegend .slinks{margin-top:4px}
  `;
  document.head.appendChild(css);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "sensBtn";
  btn.className = "primary";
  btn.style.marginTop = "8px";
  btn.textContent = "sesnsibilité à l'érosion";
  $("statsBtn").after(btn);

  document.body.insertAdjacentHTML("beforeend", `
  <dialog id="sens" aria-labelledby="sensTitle">
    <div class="phead">
      <h2 id="sensTitle">Régions les plus sensibles à l'érosion</h2>
      <button type="button" id="sensClose" class="x" aria-label="Fermer">✕</button>
    </div>
    <p class="note" id="sensMsg"></p>
    <p class="note" id="sensWarn" style="color:#b45309"></p>
    <div class="sensgrid">
      <div class="statsctl">
        <h3>Critères, poids et sens</h3>
        <div id="sensCrit"></div>
        <p class="note">Chaque critère est ramené entre 0 et 1 sur l'ensemble des régions (1 = la plus sensible selon le sens choisi),
          puis les critères sont moyennés avec leurs poids. L'indice est <b>relatif</b> : il compare les régions entre elles.
          Les classes Élevée / Moyenne / Faible partagent les régions en trois groupes égaux.</p>
        <button type="button" id="sensMap" class="primary">🗺 Afficher sur la carte</button>
      </div>
      <div class="statsview">
        <div class="scroll"><table id="sensTable"></table></div>
        <button type="button" id="sensCsv" class="dlbtn">⬇ Télécharger le classement (CSV)</button>
      </div>
    </div>
  </dialog>`);
  const dlg = $("sens");

  // ---------- Données ----------
  async function load() {
    if (DATA) return true;
    try {
      const r = await fetch("data/stats.json");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Erreur " + r.status);
      DATA = j;
      return true;
    } catch (e) {
      $("sensMsg").textContent = "Statistiques indisponibles : " + e.message;
      return false;
    }
  }

  const realRegions = () => DATA.regions.filter(r => !/\(ensemble\)/i.test(r));
  function lastIndex(ind) {   // dernière année pour laquelle au moins une région a une valeur
    for (let i = ind.x.length - 1; i >= 0; i--) {
      if (DATA.regions.some(r => ind.values && ind.values[r] && ind.values[r][i] !== null && ind.values[r][i] !== undefined)) return i;
    }
    return -1;
  }
  const indicatorsOf = c => c.ids.map(id => DATA.indicators.find(i => i.id === id && !i.locked && i.values)).filter(Boolean);
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  function status(c) {
    const all = c.ids.map(id => DATA.indicators.find(i => i.id === id)).filter(Boolean);
    if (!all.length) return "absent des statistiques";
    if (all.every(i => i.locked)) return "Premium : verrouillé";
    return "";
  }
  const defaultSign = c => c.sign;

  function buildCriteria() {
    $("sensCrit").innerHTML = CRITERIA.map(c => {
      const st = status(c), ok = !st, sg = defaultSign(c);
      return `<div class="scrit"><label class="opt"><input type="checkbox" name="scrit" value="${c.id}" ${ok ? "checked" : "disabled"}> ${esc(c.label)} <small class="sshare" data-c="${c.id}"></small>${ok ? "" : ` <small>(${esc(st)})</small>`}</label>` +
        (ok ? `<div class="srow">
          <select name="swt" data-c="${c.id}" title="Poids du critère">${[0.5, 1, 2, 3].map(w => `<option value="${w}" ${w === c.w ? "selected" : ""}>Poids ${w === 0.5 ? "½" : w}</option>`).join("")}</select>
          <select name="sdir" data-c="${c.id}" title="Sens du critère"><option value="1" ${sg > 0 ? "selected" : ""}>Valeur forte = sensible</option><option value="-1" ${sg < 0 ? "selected" : ""}>Valeur faible = sensible</option></select></div>` : "") +
        (c.hint ? `<div class="note" style="margin-left:24px">${esc(c.hint)}</div>` : "") +
        `</div>`;
    }).join("");
  }
  function settings() {
    const out = {};
    dlg.querySelectorAll('input[name="scrit"]:checked').forEach(i => {
      const id = i.value;
      const w = dlg.querySelector(`select[name="swt"][data-c="${id}"]`), d = dlg.querySelector(`select[name="sdir"][data-c="${id}"]`);
      out[id] = {w: w ? +w.value : 1, sign: d ? +d.value : 1};
    });
    return out;
  }

  function compute() {
    const regs = realRegions(), st = settings();
    const cols = [];
    CRITERIA.filter(c => st[c.id]).forEach(c => {
      const inds = indicatorsOf(c);
      if (!inds.length) return;
      const raw = {}, years = [];
      inds.forEach(ind => { const i = lastIndex(ind); if (i >= 0) years.push(ind.x[i]); });
      regs.forEach(r => {
        const vals = inds.map(ind => {
          const i = lastIndex(ind);
          return i >= 0 && ind.values[r] ? ind.values[r][i] : null;
        }).filter(v => v !== null && v !== undefined);
        raw[r] = vals.length ? mean(vals) : null;
      });
      const nums = Object.values(raw).filter(v => v !== null);
      if (nums.length < 2) return;
      const mn = Math.min(...nums), mx = Math.max(...nums);
      if (mx === mn) return;
      const s = st[c.id].sign, nrm = {};
      regs.forEach(r => {
        const v = raw[r];
        nrm[r] = v === null ? null : (s > 0 ? (v - mn) / (mx - mn) : (mx - v) / (mx - mn));
      });
      cols.push({c, raw, nrm, years, w: st[c.id].w});
    });
    const rows = regs.map(r => {
      let sw = 0, sv = 0, n = 0;
      cols.forEach(col => { const v = col.nrm[r]; if (v !== null) { sw += col.w; sv += col.w * v; n++; } });
      return n ? {region: r, score: 100 * sv / sw, n} : null;
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    const k = Math.max(1, Math.round(rows.length / 3));
    rows.forEach((r, i) => { r.cls = i < k ? CLASSES[0] : (i >= rows.length - k ? CLASSES[2] : CLASSES[1]); });
    const idx = new Map(rows.map(r => [canon(r.region), r]));
    RESULT = {rows, cols, idx};
  }

  function updateShares() {
    const total = RESULT.cols.reduce((a, c) => a + c.w, 0);
    dlg.querySelectorAll(".sshare").forEach(el => {
      const col = RESULT.cols.find(c => c.c.id === el.dataset.c);
      el.textContent = col && total ? "· " + Math.round(100 * col.w / total) + " % de l'indice" : "";
    });
  }

  function render() {
    compute();
    updateShares();
    const t = $("sensTable"), R = RESULT;
    const when = DATA.generated ? " Statistiques calculées le " + new Date(DATA.generated).toLocaleDateString("fr-FR") + "." : "";
    if (!R.rows.length) {
      t.innerHTML = "";
      $("sensMsg").textContent = "Aucun résultat : sélectionne au moins un critère disponible." + when;
      return;
    }
    const partial = R.rows.some(r => r.n < R.cols.length);
    const pc = R.cols.find(c => c.c.id === "precip"), tw = R.cols.reduce((a, c) => a + c.w, 0);
    $("sensMsg").textContent = "Classement des " + R.rows.length + " régions, du plus au moins sensible, d'après " + R.cols.length +
      " critère(s) (moyennes régionales les plus récentes de chaque couche)." +
      (pc ? " Précipitations : " + Math.round(100 * pc.w / tw) + " % de l'indice." : " Les précipitations ne sont pas prises en compte (critère décoché ou indisponible).") +
      (partial ? " Certaines régions n'ont pas toutes les données : leur indice repose sur les critères disponibles." : "") + when;
    t.innerHTML = `<thead><tr><th>#</th><th>Région</th><th>Indice (0–100)</th><th>Sensibilité</th>` +
      R.cols.map(col => `<th title="${esc(col.years.length ? "Année : " + [...new Set(col.years)].join(", ") : "")}">${esc(col.c.label)}</th>`).join("") +
      `</tr></thead><tbody>` +
      R.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.region)}</td>` +
        `<td><div class="sbar"><i style="width:${r.score.toFixed(0)}%;background:${r.cls.color}"></i><span>${r.score.toFixed(1)}</span></div></td>` +
        `<td><span class="spill" style="background:${r.cls.color}">${r.cls.label}</span></td>` +
        R.cols.map(col => `<td>${fmt(col.raw[r.region])}</td>`).join("") + `</tr>`).join("") + `</tbody>`;
    if (geoLayer) showOnMap(false);   // met à jour la carte si elle est déjà affichée
  }

  // ---------- Carte ----------
  function lookup(v, fuzzy) {
    let k = canon(v);
    if (aliasMap.has(k)) k = aliasMap.get(k);
    if (RESULT.idx.has(k)) return RESULT.idx.get(k);
    if (!fuzzy || k.length < 4) return null;
    let best = null, bd = 1e9, second = 1e9;
    for (const [kk, r] of RESULT.idx) {
      const d = lev(k, kk);
      if (d < bd) { second = bd; bd = d; best = r; } else if (d < second) second = d;
    }
    const lim = best ? Math.max(2, Math.round(Math.min(k.length, canon(best.region).length) * 0.2)) : 0;
    return best && bd <= lim && bd < second ? best : null;
  }
  const nameKeys = props => Object.keys(props).filter(k => /(name|nom|region)/i.test(k));
  function rowOf(f) {
    const props = f.properties || {};
    const nk = nameKeys(props);
    for (const k of [...nk, ...Object.keys(props)]) {            // 1) correspondance exacte sur les valeurs texte
      const v = props[k];
      if (typeof v === "string" && v.trim()) { const r = lookup(v, false); if (r) return r; }
    }
    for (const k of nk) {                                         // 2) correspondance approchée sur les attributs « nom »
      const v = props[k];
      if (typeof v === "string" && v.trim()) { const r = lookup(v, true); if (r) return r; }
    }
    return null;
  }
  function labelOf(f) {
    const props = f.properties || {};
    for (const k of nameKeys(props)) if (typeof props[k] === "string" && props[k].trim()) return props[k];
    for (const k of Object.keys(props)) if (typeof props[k] === "string" && props[k].trim()) return props[k];
    return "?";
  }

  function hideMap() {
    if (geoLayer) { map.removeLayer(geoLayer); geoLayer = null; }
    if (legendCtl) { map.removeControl(legendCtl); legendCtl = null; }
    fitted = false;
    $("sensWarn").textContent = "";
    $("sensMap").textContent = "🗺 Afficher sur la carte";
  }

  async function showOnMap(closeDialog) {
    if (!RESULT || !RESULT.rows.length) return;
    const v = VECTORS.find(x => x.id === VECTOR_ID) || VECTORS[0];
    if (!v) { $("sensWarn").textContent = "Aucune couche vecteur de régions n'est configurée (VECTORS dans js/config.js)."; return; }
    let o;
    try { o = await loadVector(v); }
    catch (e) { $("sensWarn").textContent = "Limites des régions indisponibles : " + e.message; return; }
    const feats = (o.data && o.data.features) || [];
    const matched = feats.map(f => rowOf(f));
    if (!matched.some(Boolean)) {
      $("sensWarn").textContent = "Impossible d'associer les régions de la carte aux statistiques : la couche « " + v.layer +
        " » doit contenir un attribut avec le nom de chaque région. Noms vus dans la couche : " +
        [...new Set(feats.map(labelOf))].slice(0, 20).join(", ") + ".";
      return;
    }
    const unmatched = [...new Set(feats.filter((f, i) => !matched[i]).map(labelOf))];
    const used = new Set(matched.filter(Boolean));
    const missing = RESULT.rows.filter(r => !used.has(r)).map(r => r.region);
    $("sensWarn").textContent = (unmatched.length ? "Polygones sans correspondance (en gris) : " + unmatched.join(", ") + ". " : "") +
      (missing.length ? "Régions du classement sans polygone : " + missing.join(", ") + ". " : "") +
      (unmatched.length || missing.length ? "Corrige-le avec ALIASES en haut de sensibilite.js." : "");
    if (geoLayer) map.removeLayer(geoLayer);
    geoLayer = L.geoJSON(o.data, {
      style: f => {
        const r = rowOf(f);
        return r ? {color: "#333", weight: 1, fillColor: r.cls.color, fillOpacity: 0.6}
                 : {color: "#777", weight: 1, fillColor: "#bbb", fillOpacity: 0.15};
      },
      onEachFeature: (f, l) => {
        const r = rowOf(f);
        if (r) l.bindTooltip(`<b>${esc(r.region)}</b><br>Sensibilité : ${r.cls.label}<br>Indice : ${r.score.toFixed(1)} / 100`, {sticky: true});
      }
    }).addTo(map);
    if (!legendCtl) {
      legendCtl = L.control({position: "bottomright"});
      legendCtl.onAdd = () => {
        const d = L.DomUtil.create("div", "senslegend");
        d.innerHTML = `<b>Sensibilité à l'érosion</b>` +
          CLASSES.map(c => `<div><i style="background:${c.color}"></i>${c.label}</div>`).join("") +
          `<div class="slinks"><a href="#" data-a="open">Classement</a> · <a href="#" data-a="hide">Masquer</a></div>`;
        L.DomEvent.disableClickPropagation(d);
        d.addEventListener("click", e => {
          const a = e.target.closest("a[data-a]");
          if (!a) return;
          e.preventDefault();
          if (a.dataset.a === "hide") hideMap(); else dlg.showModal();
        });
        return d;
      };
      legendCtl.addTo(map);
    }
    $("sensMap").textContent = "🗺 Masquer de la carte";
    if (!fitted) { map.fitBounds(geoLayer.getBounds(), {padding: [20, 20]}); fitted = true; }
    if (closeDialog) dlg.close();
  }

  // ---------- Export CSV ----------
  function csv() {
    const R = RESULT;
    if (!R || !R.rows.length) return;
    const q = s => `"${String(s).replace(/"/g, '""')}"`;
    const head = ["Rang", "Région", "Indice (0-100)", "Sensibilité", ...R.cols.map(c => c.c.label)];
    const lines = [head.map(q).join(";"),
      ...R.rows.map((r, i) => [i + 1, q(r.region), r.score.toFixed(1).replace(".", ","), q(r.cls.label),
        ...R.cols.map(c => c.raw[r.region] === null ? "" : String(c.raw[r.region]).replace(".", ","))].join(";"))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], {type: "text/csv;charset=utf-8"}));
    a.download = "regions_sensibles_erosion.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ---------- Événements ----------
  btn.onclick = async () => {
    dlg.showModal();
    if (await load()) {
      if (!$("sensCrit").children.length) buildCriteria();
      render();
    }
  };
  $("sensClose").onclick = () => dlg.close();
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("change", e => { if (DATA && e.target.matches('input[name="scrit"], select[name="swt"], select[name="sdir"]')) render(); });
  $("sensMap").onclick = () => { if (geoLayer) hideMap(); else showOnMap(true); };
  $("sensCsv").onclick = csv;
})();
