// Calcul à la demande : statistique zonale (par région) d'un GeoTIFF du dépôt GitHub, calculée dans le navigateur.
// Remplace l'ancien appel WPS à GeoServer (wps.php). Un bouton dans « Statistiques par région » ouvre une fenêtre
// à part ; elle charge le raster (loadRaster, app.js) et les régions (loadVector, app.js) puis affiche le tableau.
(function () {
  const root = typeof window !== "undefined" ? window : globalThis;

  // ---------- Calcul : remplissage par lignes de balayage (règle pair/impair, trous et multi-polygones gérés) ----------
  const valid = (g, v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e30 && v !== g.noDataValue;

  function ringsOf(geom) {
    if (!geom) return [];
    const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
    const out = [];
    polys.forEach(p => p.forEach(r => { if (r.length >= 4) out.push(r); }));
    return out;
  }

  // g : georaster (values[bande][ligne][colonne], EPSG:4326) ; features : Features GeoJSON ; band : numéro de bande (1, 2, 3…)
  function zonalStats(g, features, band, nameOf) {
    const rows = g.values[(band || 1) - 1];
    const dx = Math.abs(g.pixelWidth), dy = Math.abs(g.pixelHeight);
    return features.map((f, k) => {
      const rings = ringsOf(f.geometry);
      let n = 0, sum = 0, sum2 = 0, mn = Infinity, mx = -Infinity;
      if (rings.length) {
        let ymin = Infinity, ymax = -Infinity;
        rings.forEach(r => r.forEach(q => { if (q[1] < ymin) ymin = q[1]; if (q[1] > ymax) ymax = q[1]; }));
        const r0 = Math.max(0, Math.floor((g.ymax - ymax) / dy)), r1 = Math.min(g.height - 1, Math.floor((g.ymax - ymin) / dy));
        for (let row = r0; row <= r1; row++) {
          const y = g.ymax - (row + 0.5) * dy, xs = [];
          for (const r of rings) {
            for (let i = 0; i < r.length - 1; i++) {
              const a = r[i], b = r[i + 1];
              if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
            }
          }
          xs.sort((p, q) => p - q);
          const line = rows[row];
          for (let i = 0; i + 1 < xs.length; i += 2) {
            const c0 = Math.max(0, Math.ceil((xs[i] - g.xmin) / dx - 0.5)), c1 = Math.min(g.width - 1, Math.floor((xs[i + 1] - g.xmin) / dx - 0.5));
            for (let c = c0; c <= c1; c++) {
              const v = line[c];
              if (!valid(g, v)) continue;
              n++; sum += v; sum2 += v * v;
              if (v < mn) mn = v;
              if (v > mx) mx = v;
            }
          }
        }
      }
      const avg = n ? sum / n : null;
      return {properties: {
        z_name: nameOf(f, k), count: n, min: n ? mn : null, max: n ? mx : null, sum: n ? sum : null,
        avg, stddev: n ? Math.sqrt(Math.max(0, sum2 / n - avg * avg)) : null
      }};
    });
  }
  root._zonalStats = zonalStats;   // pour les tests

  if (typeof document === "undefined") return;
  const stats = document.getElementById("stats");
  if (!stats) return;
  const host = stats.querySelector(".statsctl") || stats;

  // ---------- À adapter : couches proposées (file = chemin dans le dépôt GitHub ; band = numéro de bande, 1 par défaut) ----------
  const CHOIX = [
    {label: "Érosion des sols 2025",        file: "Erosion_Sol_Maroc_2025.tif"},
    {label: "Sédiments (EPM) 2025",         file: "EPM_Sediment_Maroc_2025.tif"},
    {label: "Érosion MCE 2025",             file: "MCE_Erosion_Maroc_2025.tif"},
    {label: "Précipitations 2025",          file: "Precip_annuelle_Maroc_2025.tif"},
    {label: "Température SSP2-4.5 en 2050", file: "proj_ssp245/proj_ssp245_20500101.tif", band: 4},
  ];
  const ZONES = "maroc";   // couche vecteur des régions (VECTORS dans js/config.js) ; champ « name »
  const MASQUER = ["z_source"];
  const LIBELLES = {z_id: "Code", z_name: "Région", count: "Pixels", min: "Min", max: "Max",
                    sum: "Somme", avg: "Moyenne", stddev: "Écart-type"};

  const norm = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  function nameOf(f, k) {
    const p = f.properties || {};
    for (const key of ["name", "NAME", "nom", "NOM", "region", "Region"]) if (typeof p[key] === "string" && p[key].trim()) return p[key];
    for (const key of Object.keys(p)) if (typeof p[key] === "string" && p[key].trim()) return p[key];
    return "Zone " + (k + 1);
  }

  const style = document.createElement("style");
  style.textContent = `
    dialog#wpsDlg{border:0;border-radius:10px;padding:18px;width:min(900px,96vw);max-height:84vh;
      box-shadow:0 12px 40px rgba(0,0,0,.35);color:var(--ink)}
    dialog#wpsDlg[open]{display:flex;flex-direction:column;gap:10px}
    dialog#wpsDlg::backdrop{background:rgba(10,30,30,.45)}
    dialog#wpsDlg .wpsbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    dialog#wpsDlg .wpsbar select{width:auto;flex:1;min-width:200px}
    dialog#wpsDlg .wpsbar input{flex:1;min-width:160px;padding:6px 8px;border:1px solid var(--line);border-radius:4px;font:inherit}
    dialog#wpsDlg .wpsbar button.primary{width:auto}
    dialog#wpsDlg .wpsres{overflow:auto;min-height:0}
    dialog#wpsDlg td,dialog#wpsDlg th{white-space:nowrap;padding:6px 10px;font-size:.85rem}`;
  document.head.append(style);

  const dlg = document.createElement("dialog");
  dlg.id = "wpsDlg";
  const head = document.createElement("div");
  head.className = "phead";
  const h = document.createElement("h2");
  h.textContent = "Calcul à la demande (statistique zonale)";
  const close = document.createElement("button");
  close.type = "button"; close.className = "x"; close.textContent = "✕"; close.title = "Fermer";
  head.append(h, close);

  const bar = document.createElement("div");
  bar.className = "wpsbar";
  const sel = document.createElement("select");
  CHOIX.forEach(c => sel.add(new Option(c.label)));
  const reg = document.createElement("input");
  reg.placeholder = "Région (vide = toutes)";
  const run = document.createElement("button");
  run.type = "button"; run.className = "primary"; run.textContent = "Calculer";
  bar.append(sel, reg, run);

  const msg = document.createElement("p");
  msg.className = "note";
  const res = document.createElement("div");
  res.className = "wpsres";
  const table = document.createElement("table");
  res.append(table);
  dlg.append(head, bar, msg, res);
  document.body.append(dlg);

  // Bouton d'ouverture dans la colonne de gauche de « Statistiques par région »
  const t = document.createElement("h3");
  t.textContent = "Calcul à la demande";
  const open = document.createElement("button");
  open.type = "button"; open.className = "dlbtn"; open.textContent = "Statistique zonale (calcul dans le navigateur)";
  host.append(t, open);

  open.onclick = () => { msg.textContent = ""; dlg.showModal(); };
  close.onclick = () => dlg.close();
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });

  const fmt = v => typeof v === "number" ? v.toLocaleString("fr-FR", {maximumFractionDigits: 3}) : String(v ?? "");

  function afficher(features, note) {
    table.replaceChildren();
    if (!features.length) { msg.textContent = "Aucun résultat."; return; }
    const cols = Object.keys(features[0].properties || {}).filter(c => !MASQUER.includes(c));
    const hr = table.createTHead().insertRow();
    cols.forEach(c => { const th = document.createElement("th"); th.textContent = LIBELLES[c] || c; hr.append(th); });
    const body = table.createTBody();
    features.forEach(f => {
      const row = body.insertRow();
      cols.forEach(c => row.insertCell().textContent = fmt(f.properties[c]));
    });
    msg.textContent = note;
  }

  run.onclick = async () => {
    const c = CHOIX[sel.selectedIndex];
    run.disabled = true;
    table.replaceChildren();
    try {
      msg.textContent = "Chargement du raster depuis GitHub…";
      const raw = await loadRaster(GH_BASE + c.file);
      const g = await asGrid(raw, 2048);
      const v = VECTORS.find(x => x.id === ZONES) || VECTORS[0];
      if (!v) throw new Error("Aucune couche vecteur de régions n'est configurée (VECTORS dans js/config.js).");
      const o = await loadVector(v);
      let feats = (o.data && o.data.features) || [];
      const q = norm(reg.value);
      if (q) feats = feats.filter((f, k) => norm(nameOf(f, k)).includes(q));
      if (!feats.length) throw new Error("Aucune région ne correspond à « " + reg.value.trim() + " ».");
      msg.textContent = "Calcul en cours…";
      await new Promise(r => setTimeout(r, 30));   // laisse le navigateur afficher le message
      const rows = zonalStats(g, feats, c.band || 1, nameOf);
      const res = g.reduced ? " Raster très volumineux : lu en résolution réduite (≈ " + Math.round(g.pixelWidth * 111) + " km par pixel)." : "";
      afficher(rows, "Calculé dans le navigateur à partir du GeoTIFF du dépôt GitHub." + res);
    } catch (e) {
      table.replaceChildren();
      msg.textContent = e.message;
    } finally {
      run.disabled = false;
    }
  };
})();