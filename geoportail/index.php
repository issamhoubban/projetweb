<?php
require __DIR__ . '/auth.php';
$user = require_login();
require_once __DIR__ . '/layers.php';
// Une couche avec "roles" => [...] n'est visible que pour ces rôles (l'admin voit tout)
$THEMES = array_values(array_filter($THEMES, fn($t) =>
  empty($t['roles']) || $user['role'] === 'admin' || in_array($user['role'], $t['roles'], true)));

// Marquage Premium : visible par tous, utilisable seulement avec un accès Premium
$access = has_premium($user);
$prem = [];
foreach (layer_catalog() as $l) { if ($l['premium']) $prem[$l['theme']][] = $l['year']; }
$premNames = premium_names();
foreach ($THEMES as &$t) {
  $p = $prem[$t['id']] ?? [];
  if (($t['type'] ?? '') === 'methods') {
    foreach ($t['methods'] as &$m) {
      $m['premium'] = in_array($m['layer'], $premNames, true);
      $m['locked'] = $m['premium'] && !$access;
    }
    unset($m);
    $t['isPremium'] = !in_array(false, array_column($t['methods'], 'premium'), true);
    $t['premiumYears'] = [];
  } elseif (($t['type'] ?? '') === 'single') {
    $t['isPremium'] = !empty($p);
    $t['premiumYears'] = [];
  } else {
    $t['isPremium'] = count($p) === count($t['years']);   // tout le thème est restreint
    $t['premiumYears'] = $p;
  }
  $t['locked'] = $t['isPremium'] && !$access;
  $t['lockedYears'] = ($t['isPremium'] || $access || ($t['type'] ?? '') === 'methods') ? [] : $p;
  unset($t['premium'], $t['premium_years'], $t['roles']);
}
unset($t);
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Géoportail environnemental et climatique du Maroc</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<link rel="stylesheet" href="css/style.css">
<style>
  .lgcont{position:relative;display:flex;gap:10px;margin:12px 0 10px}
  .lgramp{width:22px;border:1px solid rgba(0,0,0,.3);flex:none}
  .lgticks{position:relative;flex:1}
  .lgtick{position:absolute;left:0;transform:translateY(50%);font-size:.8rem;line-height:1;white-space:nowrap}
  .lgtick::before{content:"";position:absolute;left:-9px;top:50%;width:7px;border-top:1px solid #555}
  .lstat:empty{display:none}
</style>
</head>
<body>
<aside id="panel">
  <header>
    <h1>GeoClim Maroc</h1>
    <p>découvrir l'environnement marocain</p>
    <form method="post" action="logout.php" class="who">
      <span><?= e($user['name']) ?><?php if ($access): ?> <em class="badge">Premium</em><?php endif; ?></span>
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <button type="submit">Déconnexion</button>
    </form>
    <nav class="links">
      <?php if ($user['role'] === 'admin'): ?><a href="admin.php">Administration</a><?php endif; ?>
      <?php if (!$access): ?><a href="upgrade.php">Passer en Premium</a><?php endif; ?>
    </nav>
  </header>
  <section>
    <h2>Couches affichées</h2>
    <button type="button" id="addBtn" class="primary">+ Choisir une couche</button>
    <div id="active">
      <p class="hint" id="empty">Aucune couche pour le moment. Clique sur « Choisir une couche » pour commencer. Tu peux en superposer plusieurs.</p>
    </div>
    <button type="button" id="clearBtn" class="linkbtn" hidden>Tout retirer</button>
  </section>
  <section>
    <h2>Analyse</h2>
    <button type="button" id="statsBtn" class="primary">📈 Statistiques par région</button>
  </section>
  <section>
    <h2>Légendes</h2>
    <div id="legends"><p class="hint">La légende des couches affichées apparaît ici.</p></div>
  </section>
  <section>
    <h2>Limites administratives</h2>
    <div id="vectors"></div>
  </section>
  <section>
    <h2>Fond de carte</h2>
    <select id="basemap"></select>
  </section>
</aside>
<main>
  <div id="map"></div>
  <div id="info" hidden></div>
</main>
<dialog id="picker" aria-labelledby="pickerTitle">
  <div class="phead">
    <h2 id="pickerTitle">Choisir une couche</h2>
    <button type="button" id="pickerClose" class="x" aria-label="Fermer">✕</button>
  </div>
  <input type="search" id="pickerSearch" placeholder="Rechercher (érosion, biomasse…)" autocomplete="off">
  <p class="hint">🔒 <b>Premium</b> : accès réservé · sans cadenas : accès libre</p>
  <div id="pickerList"></div>
</dialog>
<dialog id="exporter" aria-labelledby="expTitle">
  <div class="phead">
    <h2 id="expTitle">Télécharger la couche</h2>
    <button type="button" id="expClose" class="x" aria-label="Fermer">✕</button>
  </div>
  <p class="note" id="expLayer"></p>
  <div class="field">
    <label class="opt"><input type="radio" name="expfmt" value="png" checked>
      <span><b>PNG</b> : image telle qu'affichée (avec les couleurs et la transparence)</span></label>
    <label class="opt"><input type="radio" name="expfmt" value="tif">
      <span><b>GeoTIFF</b> : fichier d'origine complet (données brutes géoréférencées, utilisables dans QGIS)</span></label>
  </div>
  <div class="field">
    <label for="expExtent">Emprise</label>
    <select id="expExtent">
      <option value="view">Vue actuelle de la carte</option>
      <option value="maroc">Maroc entier</option>
    </select>
  </div>
  <div class="field">
    <label for="expSize">Taille (plus grand côté)</label>
    <select id="expSize">
      <option value="1024">1024 px</option>
      <option value="2048" selected>2048 px</option>
      <option value="4096">4096 px (fichier plus lourd)</option>
    </select>
  </div>
  <button type="button" id="expGo" class="primary">Télécharger</button>
  <p class="status" id="expStatus" role="status"></p>
</dialog>
<dialog id="stats" aria-labelledby="statsTitle">
  <div class="phead">
    <h2 id="statsTitle">Statistiques par région</h2>
    <button type="button" id="statsClose" class="x" aria-label="Fermer">✕</button>
  </div>
  <p class="note" id="statsMsg"></p>
  <div class="statsgrid">
    <div class="statsctl">
      <h3>Grandeurs calculées</h3>
      <div id="statsInds"></div>
      <h3>Régions <span class="mini"><button type="button" class="linkbtn" id="regAll">tout</button> · <button type="button" class="linkbtn" id="regNone">aucune</button></span></h3>
      <div id="statsRegs"></div>
      <h3>Type de graphique</h3>
      <label class="opt"><input type="radio" name="stype" value="line" checked> Courbes</label>
      <label class="opt"><input type="radio" name="stype" value="bar"> Barres</label>
    </div>
    <div class="statsview">
      <div class="chartbox"><canvas id="statsChart"></canvas></div>
      <div class="scroll"><table id="statsTable"></table></div>
      <button type="button" id="statsCsv" class="dlbtn">⬇ Télécharger les valeurs (CSV)</button>
    </div>
  </div>
</dialog>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<!-- Lecture et affichage des GeoTIFF directement dans le navigateur (couches servies par GitHub) -->
<script src="https://cdn.jsdelivr.net/npm/georaster@1.6.0/dist/georaster.browser.bundle.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/georaster-layer-for-leaflet@4.1.2/dist/v3/webpack/bundle/georaster-layer-for-leaflet.min.js"></script>
<script>
const GH_BASE = <?= json_encode(GH_BASE) ?>;
const STYLES = <?= json_encode($STYLES, JSON_UNESCAPED_UNICODE) ?>;
const MAROC_BBOX = <?= json_encode(MAROC_BBOX) ?>;
const VECTORS = <?= json_encode($VECTORS, JSON_UNESCAPED_UNICODE) ?>;
const THEMES = <?= json_encode($THEMES, JSON_UNESCAPED_UNICODE) ?>;
const BASEMAPS = <?= json_encode($BASEMAPS, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?>;
const MAP_START = <?= json_encode($MAP_START) ?>;
</script>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.js"></script>
<script src="https://cdn.jsdelivr.net/npm/shp-write@0.4.3/dist/shpwrite.min.js"></script>
<script src="js/app.js"></script>
<script src="js/marker.js"></script>
<script src="js/stats.js"></script>
<script src="js/wps_zonal.js"></script> 
<script src="js/shapefile.js"></script>
<script src="js/sensibilite.js"></script>
</body>
</html>