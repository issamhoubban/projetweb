<?php
require_once __DIR__ . '/config.php';

const RESTRICT_FILE = __DIR__ . '/data/restrictions.php';

// Choix de l'admin : [nom de couche => true (restreinte) | false (libre)]. Prime sur config.php.
function restrictions(): array {
  if (!is_file(RESTRICT_FILE)) return [];
  $raw = (string) file_get_contents(RESTRICT_FILE);
  $pos = strpos($raw, "\n");
  $a = json_decode($pos === false ? '' : substr($raw, $pos + 1), true);
  return is_array($a) ? $a : [];
}
function save_restrictions(array $map): bool {
  $fh = fopen(RESTRICT_FILE, 'c+');
  if (!$fh) return false;
  flock($fh, LOCK_EX);
  ftruncate($fh, 0); rewind($fh);
  fwrite($fh, "<?php http_response_code(403); exit; ?>\n" . json_encode($map, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
  fflush($fh); flock($fh, LOCK_UN); fclose($fh);
  return true;
}

// Toutes les couches du portail avec leur état (restreinte ou libre)
function layer_catalog(): array {
  global $THEMES;
  $ov = restrictions();
  $out = [];
  foreach ($THEMES as $t) {
    $items = [];
    if (($t['type'] ?? '') === 'methods') {
      foreach ($t['methods'] as $m) $items[] = [null, $m['layer'], !empty($t['premium']), $m['label']];
    } elseif (($t['type'] ?? '') === 'single') {
      $items[] = [null, $t['layer'], !empty($t['premium'])];
    } else {
      foreach ($t['years'] as $y) {
        $items[] = [$y, str_replace('{y}', (string) $y, $t['pattern']),
                    !empty($t['premium']) || in_array($y, $t['premium_years'] ?? [], true)];
      }
    }
    foreach ($items as $it) {
      [$y, $name, $def] = $it;
      $out[] = ['theme' => $t['id'], 'label' => $t['label'], 'year' => $y, 'name' => $name,
                'sub' => $it[3] ?? null, 'premium' => (bool) ($ov[$name] ?? $def)];
    }
  }
  return $out;
}

function premium_names(): array {
  return array_column(array_filter(layer_catalog(), fn($l) => $l['premium']), 'name');
}

// $layers : valeur du paramètre WMS "layers" (éventuellement plusieurs, séparées par des virgules)
function layer_allowed(string $layers, array $user): bool {
  if (has_premium($user)) return true;
  $prem = premium_names();
  foreach (explode(',', $layers) as $l) {
    $name = substr(strrchr(':' . $l, ':'), 1);
    if (in_array($name, $prem, true)) return false;
  }
  return true;
}

// Liste blanche : le proxy ne sert que les couches déclarées dans config.php (raster ou vecteur)
function known_names(): array {
  global $VECTORS;
  return array_merge(array_column(layer_catalog(), 'name'), array_column($VECTORS ?? [], 'layer'));
}
function layer_known(string $layers): bool {
  $known = known_names();
  foreach (explode(',', $layers) as $l) {
    $name = substr(strrchr(':' . $l, ':'), 1);
    if ($name === '' || !in_array($name, $known, true)) return false;
  }
  return true;
}
