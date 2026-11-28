// Outil « Statistiques par région » : choix des grandeurs et des régions, courbes ou barres, tableau et export CSV.
(function () {
  const dlg = document.getElementById("stats");
  const $ = id => document.getElementById(id);
  const COLORS = ["#0f5c5c", "#d1495b", "#edae49", "#00798c", "#30638e", "#7b2cbf", "#6a994e", "#bc4749", "#118ab2", "#ef8354", "#5f0f40", "#4f772d"];
  const fmt = v => v === null || v === undefined ? "0" : Number(v).toLocaleString("fr-FR", {maximumFractionDigits: 3});
  let DATA = null, chart = null, current = [];

  async function load() {
    if (DATA) return true;
    try {
      const r = await fetch("stats.php", {credentials: "same-origin"});
      const text = await r.text();
      let j;
      try {
        j = text ? JSON.parse(text) : null;
      } catch {
        const type = (r.headers.get("content-type") || "").toLowerCase();
        if (type.includes("text/html") || text.includes("<!doctype") || text.includes("<html")) {
          throw new Error("Le service de statistiques a renvoyé une page HTML. Vérifie que tu es connecté et que l’URL est bien accessible.");
        }
        throw new Error("Réponse invalide du service de statistiques.");
      }
      if (!r.ok) throw new Error(j && j.error ? j.error : "Erreur " + r.status);
      DATA = j;
      return true;
    } catch (e) {
      $("statsMsg").textContent = e.message;
      return false;
    }
  }

  function buildControls() {
    $("statsInds").innerHTML = DATA.indicators.map(i => i.locked
      ? `<div class="opt locked">🔒 ${esc(i.label)} <a href="upgrade.php">Premium</a></div>`
      : `<label class="opt"><input type="checkbox" name="sind" value="${esc(i.id)}"> <span>${esc(i.label)}${i.unit ? ` <small>(${esc(i.unit)})</small>` : ""}</span></label>`).join("");
    $("statsRegs").innerHTML = DATA.regions.map((r, k) =>
      `<label class="opt"><input type="checkbox" name="sreg" value="${esc(r)}" ${k === DATA.regions.length - 1 ? "checked" : ""}> ${esc(r)}</label>`).join("");
    const first = $("statsInds").querySelector('input[name="sind"]');
    if (first) first.checked = true;
    $("statsMsg").textContent = DATA.generated ? "Moyennes par région, calculées le " + new Date(DATA.generated).toLocaleDateString("fr-FR") + "." : "";
  }

  const checked = name => [...dlg.querySelectorAll(`input[name="${name}"]:checked`)].map(i => i.value);

  function draw() {
    const inds = DATA.indicators.filter(i => !i.locked && checked("sind").includes(i.id));
    const regs = checked("sreg");
    const type = dlg.querySelector('input[name="stype"]:checked').value;
    const labels = [...new Set(inds.flatMap(i => i.x))].sort((a, b) => a - b);

    // Au plus 2 échelles (axes) : une par unité, ou par grandeur si l'unité n'est pas renseignée
    const axisKeys = [];
    const sets = [];
    let skipped = false;
    inds.forEach(ind => {
      const key = ind.unit || ind.id;
      if (!axisKeys.includes(key)) axisKeys.push(key);
      if (axisKeys.indexOf(key) > 1) { skipped = true; return; }
      regs.forEach(reg => {
        const idx = sets.length;
        sets.push({
          label: `${ind.label} – ${reg}`, axis: axisKeys.indexOf(key), unit: ind.unit, name: key,
          data: labels.map(x => {
            const i = ind.x.indexOf(x);
            if (i < 0) return 0;
            const v = ind.values && ind.values[reg] ? ind.values[reg][i] : null;
            return v === null || v === undefined || Number.isNaN(Number(v)) ? 0 : Number(v);
          }),
          borderColor: COLORS[idx % COLORS.length], backgroundColor: COLORS[idx % COLORS.length] + (type === "bar" ? "cc" : "33"),
          yAxisID: axisKeys.indexOf(key) === 0 ? "y" : "y1", spanGaps: true, tension: 0.2, pointRadius: 4, borderWidth: 2
        });
      });
    });
    current = {labels, sets};
    $("statsMsg").textContent = skipped ? "Au plus 2 unités différentes sur un même graphique : les grandeurs en trop ne sont pas tracées." : (DATA.generated ? "Moyennes par région, calculées le " + new Date(DATA.generated).toLocaleDateString("fr-FR") + "." : "");

    if (chart) chart.destroy();
    const axisTitle = i => { const s = sets.find(x => x.axis === i); return s && s.unit ? s.unit : ""; };
    chart = new Chart($("statsChart"), {
      type: type,
      data: {labels, datasets: sets},
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: {mode: "nearest", intersect: false},
        plugins: {legend: {position: "bottom"}, tooltip: {callbacks: {label: c => `${c.dataset.label} : ${fmt(c.parsed.y)}${c.dataset.unit ? " " + c.dataset.unit : ""}`}}},
        scales: {
          y: {position: "left", title: {display: !!axisTitle(0), text: axisTitle(0)}},
          ...(axisKeys.length > 1 ? {y1: {position: "right", grid: {drawOnChartArea: false}, title: {display: !!axisTitle(1), text: axisTitle(1)}}} : {})
        }
      }
    });

    const t = $("statsTable");
    t.innerHTML = sets.length
      ? `<thead><tr><th>Série</th>${labels.map(l => `<th>${l}</th>`).join("")}</tr></thead><tbody>` +
        sets.map(s => `<tr><td>${esc(s.label)}</td>${s.data.map(v => `<td>${fmt(v)}</td>`).join("")}</tr>`).join("") + "</tbody>"
      : "";
    $("statsCsv").hidden = !sets.length;
  }

  function csv() {
    const {labels, sets} = current;
    const q = s => `"${String(s).replace(/"/g, '""')}"`;
    const lines = [["Série", ...labels].map(q).join(";"),
      ...sets.map(s => [q(s.label + (s.unit ? " (" + s.unit + ")" : "")), ...s.data.map(v => v === null ? "" : String(v).replace(".", ","))].join(";"))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], {type: "text/csv;charset=utf-8"}));
    a.download = "statistiques_regions.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  $("statsBtn").onclick = async () => {
    dlg.showModal();
    if (await load()) { if (!$("statsInds").children.length) buildControls(); draw(); }
  };
  $("statsClose").onclick = () => dlg.close();
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("change", e => { if (DATA && e.target.matches("input")) draw(); });
  $("regAll").onclick = () => { dlg.querySelectorAll('input[name="sreg"]').forEach(i => i.checked = true); draw(); };
  $("regNone").onclick = () => { dlg.querySelectorAll('input[name="sreg"]').forEach(i => i.checked = false); draw(); };
  $("statsCsv").onclick = csv;
})();
