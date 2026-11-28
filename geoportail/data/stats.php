<?php
// Sert les statistiques par région calculées par tools/zonal_stats.py (réservé aux utilisateurs connectés).
require __DIR__ . '/../auth.php';
$user = require_login(true);
require_once __DIR__ . '/../layers.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');

$file = __DIR__ . '/stats_data.php';
if (!is_file($file)) {
  http_response_code(404);
  echo json_encode(['error' => "Les statistiques n'ont pas encore été calculées."]);
  exit;
}
$data = parse_accounts((string) file_get_contents($file));   // lit le JSON après la ligne de garde

// Les grandeurs liées à une couche Premium sont masquées (valeurs retirées) pour les autres comptes
$out = [];
foreach ($data['indicators'] ?? [] as $ind) {
  $meta = ['id' => $ind['id'], 'label' => $ind['label'], 'unit' => $ind['unit'] ?? ''];
  if (layer_allowed(implode(',', $ind['layers'] ?? []), $user)) {
    $out[] = $meta + ['x' => $ind['x'], 'values' => $ind['values']];
  } else {
    $out[] = $meta + ['locked' => true];
  }
}
echo json_encode(['generated' => $data['generated'] ?? null, 'regions' => $data['regions'] ?? [], 'indicators' => $out],
                 JSON_UNESCAPED_UNICODE);
