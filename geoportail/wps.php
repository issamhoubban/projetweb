<?php
// Statistiques zonales à la demande via le service WPS de GeoServer (process ras:RasterZonalStatistics).
// Exemples : wps.php?layer=MCE_Erosion_Maroc_2025
//            wps.php?layer=AGB_RF&time=2025-01-01&region=Rabat
// Même contrôle d'accès que proxy.php (connexion + couches Premium). Les paramètres sont validés ici :
// le client n'envoie jamais de XML, ce qui évite d'ouvrir WPS (et ses références d'URL) aux visiteurs.
session_cache_limiter('');
require __DIR__ . '/auth.php';
$user = require_login(true);
require_once __DIR__ . '/layers.php';
set_time_limit(180);

const WPS_BBOX  = [-17.2, 20.6, -0.9, 36.1];   // emprise du Maroc (EPSG:4326) : à ajuster si besoin
const WPS_RES   = 0.01;                        // taille de pixel demandée au WCS (~1 km), comme zonal_stats.py
const WPS_ZONES = 'maroc';                     // couche vecteur des régions (champ « name »)

function wps_fail($code, $msg) {
  http_response_code($code);
  header('Content-Type: application/json; charset=utf-8');
  echo json_encode(['error' => $msg], JSON_UNESCAPED_UNICODE);
  exit;
}
function xe($s) { return htmlspecialchars((string) $s, ENT_XML1 | ENT_QUOTES, 'UTF-8'); }

// --- Paramètres (validés) -------------------------------------------------------------
$layer = $_GET['layer'] ?? '';
if (!preg_match('/^[A-Za-z0-9_]+$/', $layer)) wps_fail(400, 'Couche invalide');
$full = WS . ':' . $layer;
if (!layer_known($full))          wps_fail(403, 'Couche inconnue');
if (!layer_allowed($full, $user)) wps_fail(403, 'Couche réservée aux comptes Premium');

$time = $_GET['time'] ?? '';
if ($time !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $time)) wps_fail(400, 'Date TIME invalide');
$band = (int) ($_GET['band'] ?? 1);
if ($band < 1 || $band > 10) wps_fail(400, 'Bande invalide');
$band0 = $band - 1;   // le process ras:RasterZonalStatistics numérote les bandes à partir de 0
$region = trim($_GET['region'] ?? '');
if (mb_strlen($region) > 80) wps_fail(400, 'Nom de région trop long');

// --- Entrée « data » : le raster, lu par WCS 1.0.0 (comme zonal_stats.py) -------------
[$x0, $y0, $x1, $y1] = WPS_BBOX;
$q = [
  'service' => 'WCS', 'version' => '1.0.0', 'request' => 'GetCoverage', 'coverage' => $full,
  'crs' => 'EPSG:4326', 'bbox' => implode(',', WPS_BBOX),
  'width' => (int) ceil(($x1 - $x0) / WPS_RES), 'height' => (int) ceil(($y1 - $y0) / WPS_RES),
  'format' => 'GeoTIFF',
];
if ($time !== '') $q['time'] = $time;
$wcsHref = xe(GEOSERVER . '/' . WS . '/wcs?' . http_build_query($q));

// --- Entrée « zones » : les régions, lues par WFS (toutes, ou une seule si region est fourni)
$filter = $region === '' ? '' :
  '<ogc:Filter><ogc:PropertyIsEqualTo><ogc:PropertyName>name</ogc:PropertyName><ogc:Literal>'
  . xe($region) . '</ogc:Literal></ogc:PropertyIsEqualTo></ogc:Filter>';
$zones = xe(WS . ':' . WPS_ZONES);

$xml = <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<wps:Execute version="1.0.0" service="WPS"
  xmlns:wps="http://www.opengis.net/wps/1.0.0" xmlns:ows="http://www.opengis.net/ows/1.1"
  xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:wfs="http://www.opengis.net/wfs"
  xmlns:ogc="http://www.opengis.net/ogc">
  <ows:Identifier>ras:RasterZonalStatistics</ows:Identifier>
  <wps:DataInputs>
    <wps:Input>
      <ows:Identifier>data</ows:Identifier>
      <wps:Reference mimeType="image/tiff" xlink:href="{$wcsHref}" method="GET"/>
    </wps:Input>
    <wps:Input>
      <ows:Identifier>band</ows:Identifier>
      <wps:Data><wps:LiteralData>{$band0}</wps:LiteralData></wps:Data>
    </wps:Input>
    <wps:Input>
      <ows:Identifier>zones</ows:Identifier>
      <wps:Reference mimeType="text/xml" xlink:href="http://geoserver/wfs" method="POST">
        <wps:Body>
          <wfs:GetFeature service="WFS" version="1.0.0" outputFormat="GML2">
            <wfs:Query typeName="{$zones}">{$filter}</wfs:Query>
          </wfs:GetFeature>
        </wps:Body>
      </wps:Reference>
    </wps:Input>
  </wps:DataInputs>
  <wps:ResponseForm>
    <wps:RawDataOutput mimeType="application/json">
      <ows:Identifier>statistics</ows:Identifier>
    </wps:RawDataOutput>
  </wps:ResponseForm>
</wps:Execute>
XML;

// --- Appel de GeoServer ---------------------------------------------------------------
$ch = curl_init(GEOSERVER . '/ows?service=WPS');
$opts = [
  CURLOPT_POST => true, CURLOPT_POSTFIELDS => $xml,
  CURLOPT_HTTPHEADER => ['Content-Type: text/xml'],
  CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 150,
];
if (GEOSERVER_USER !== '') $opts[CURLOPT_USERPWD] = GEOSERVER_USER . ':' . GEOSERVER_PASS;
curl_setopt_array($ch, $opts);
$body = curl_exec($ch);
$code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($body === false) wps_fail(502, 'GeoServer injoignable');
if ($code !== 200 || strpos(ltrim($body), '{') !== 0) {
  $txt = trim(preg_replace('/\s+/', ' ', html_entity_decode(html_entity_decode(strip_tags($body)))));
  error_log('WPS : ' . $txt);   // message complet dans le journal PHP / Apache
  wps_fail(502, 'Erreur WPS : ' . mb_substr($txt, 0, 150) . ' [...] ' . mb_substr($txt, -800));   // début + fin (la cause est à la fin)
}
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
echo $body;
