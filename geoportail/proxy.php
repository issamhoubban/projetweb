<?php
// Relais vers GeoServer (WMS et WCS) : contrôle l'accès aux couches Premium et limite la taille des exports.
session_cache_limiter('');   // PHP n'envoie plus Pragma: no-cache / Expires dans le passé (cache navigateur actif)
require __DIR__ . '/auth.php';
$user = require_login(true);
require_once __DIR__ . '/layers.php';
set_time_limit(180);

$params = array_change_key_case($_GET, CASE_LOWER);   // GeoServer ignore la casse des paramètres
$ws = $params['ws'] ?? '';
if (!preg_match('/^[A-Za-z0-9_-]+$/', $ws)) { http_response_code(400); exit('Espace de travail invalide'); }
unset($params['ws']);

$service = strtolower($params['service'] ?? 'wms');
$req = strtolower($params['request'] ?? '');
$allowed = ['wms' => ['getmap', 'getfeatureinfo', 'getlegendgraphic'], 'wcs' => ['getcoverage'], 'wfs' => ['getfeature']];
if (!isset($allowed[$service]) || !in_array($req, $allowed[$service], true)) { http_response_code(403); exit('Requête non autorisée'); }
if (in_array($service, ['wcs', 'wfs'], true) && ($params['version'] ?? '') !== '1.0.0') { http_response_code(400); exit('Version non prise en charge'); }
if ($service === 'wfs') {
  if (strtolower($params['outputformat'] ?? '') !== 'application/json') { http_response_code(400); exit('Format non autorisé'); }
  $params['maxfeatures'] = min((int) ($params['maxfeatures'] ?? 5000), 5000);   // limite le volume renvoyé
}

foreach ($params as $k => $_) {
  if (strpos($k, 'sld') === 0) { http_response_code(403); exit('Paramètre non autorisé'); }
}
// Taille maximale d'image : 4096 px par côté
foreach (['width', 'height'] as $k) {
  if (isset($params[$k]) && (!ctype_digit((string) $params[$k]) || (int) $params[$k] < 1 || (int) $params[$k] > 4096)) {
    http_response_code(400); exit('Taille d\'image invalide (4096 px maximum)');
  }
}
// Contrôle d'accès Premium sur tous les paramètres qui désignent une couche
foreach (['layers', 'layer', 'query_layers', 'coverage', 'coverageid', 'identifiers', 'identifier', 'typename', 'typenames'] as $k) {
  if (!isset($params[$k])) continue;
  $v = str_replace('__', ':', (string) $params[$k]);
  if (!layer_known($v))          { http_response_code(403); exit('Couche inconnue'); }
  if (!layer_allowed($v, $user)) { http_response_code(403); exit('Couche réservée aux comptes Premium'); }
}

$url = GEOSERVER . "/$ws/" . $service . '?' . http_build_query($params);
$ch = curl_init($url);
$code = 200; $type = 'application/octet-stream'; $started = false; $gwc = [];
$opts = [
  CURLOPT_TIMEOUT => $req === 'getcoverage' ? 150 : 30,
  CURLOPT_HEADERFUNCTION => function ($ch, $h) use (&$code, &$type, &$gwc) {
    if (preg_match('#^HTTP/\S+\s+(\d+)#', $h, $m)) $code = (int) $m[1];
    if (stripos($h, 'content-type:') === 0) $type = trim(substr($h, 13));
    if (stripos($h, 'geowebcache-') === 0) $gwc[] = trim($h);   // diagnostic : HIT / MISS du cache de tuiles
    return strlen($h);
  },
  // Diffusion par morceaux : évite de charger un gros GeoTIFF en mémoire
  CURLOPT_WRITEFUNCTION => function ($ch, $data) use (&$code, &$type, &$started, &$gwc, $req) {
    if (!$started) {
      http_response_code($code);
      header("Content-Type: $type");
      foreach ($gwc as $line) header($line);   // renvoie geowebcache-cache-result au navigateur
      // Cache navigateur : 1 jour pour les tuiles/légendes/interrogations (les exports ne sont jamais mis en cache)
      header($req === 'getcoverage' ? 'Cache-Control: no-store' : 'Cache-Control: private, max-age=86400');
      $started = true;
    }
    echo $data;
    return strlen($data);
  },
];
if (GEOSERVER_USER !== '') $opts[CURLOPT_USERPWD] = GEOSERVER_USER . ':' . GEOSERVER_PASS;
curl_setopt_array($ch, $opts);
curl_exec($ch);
curl_close($ch);
if (!$started) { http_response_code(502); exit('GeoServer injoignable'); }
