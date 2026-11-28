<?php
// Sert les statistiques par région calculées par tools/zonal_stats.py — accès LIBRE (aucune connexion requise).
// Mettre STATS_MASK_PREMIUM à true pour masquer à nouveau les grandeurs liées à une couche Premium
// (dans ce cas la connexion redevient utile pour savoir si le compte est Premium, mais n'est jamais exigée).
const STATS_MASK_PREMIUM = false;

header('Content-Type: application/json; charset=utf-8');
header(STATS_MASK_PREMIUM ? 'Cache-Control: private, no-store' : 'Cache-Control: public, max-age=300');

$file = __DIR__ . '/data/stats_data.php';
if (!is_file($file)) {
  http_response_code(404);
  echo json_encode(['error' => "Les statistiques n'ont pas encore été calculées."], JSON_UNESCAPED_UNICODE);
  exit;
}
// Le fichier commence par une ligne de garde PHP : le JSON se trouve après le premier saut de ligne
$raw = (string) file_get_contents($file);
$pos = strpos($raw, "\n");
$data = json_decode($pos === false ? '' : substr($raw, $pos + 1), true);
if (!is_array($data)) $data = [];

$user = null;
if (STATS_MASK_PREMIUM) {
  require __DIR__ . '/auth.php';
  require_once __DIR__ . '/layers.php';
  $user = current_user();   // null si personne n'est connecté : pas d'erreur, juste pas de Premium
}

$out = [];
foreach ($data['indicators'] ?? [] as $ind) {
  $meta = ['id' => $ind['id'], 'label' => $ind['label'], 'unit' => $ind['unit'] ?? ''];
  $allowed = !STATS_MASK_PREMIUM
    || ($user !== null && layer_allowed(implode(',', $ind['layers'] ?? []), $user));
  if ($allowed) {
    $out[] = $meta + ['x' => $ind['x'], 'values' => $ind['values']];
  } else {
    $out[] = $meta + ['locked' => true];
  }
}
echo json_encode(['generated' => $data['generated'] ?? null, 'regions' => $data['regions'] ?? [], 'indicators' => $out],
                 JSON_UNESCAPED_UNICODE);
