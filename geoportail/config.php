<?php
// Configuration du géoportail : modifier ici pour ajouter ou retirer des couches.

// --- Source des données : dépôt GitHub (plus de GeoServer) ---
// Les couches raster sont des fichiers GeoTIFF lus directement par le navigateur depuis ce dépôt.
// Dépôt PUBLIC requis. Format : https://raw.githubusercontent.com/<compte>/<dépôt>/<branche>/  (barre finale obligatoire)
const GH_BASE = "https://raw.githubusercontent.com/issamhoubban/projetweb/main/";

// --- E-mails (mot de passe oublié) ---
// URL publique du site, SANS barre finale : utilisée dans les liens envoyés par e-mail.
const SITE_URL = "http://localhost/geoportail";
// Serveur SMTP. Exemple Gmail : smtp.gmail.com, port 587, secure "tls", identifiant = ton adresse,
// mot de passe = « mot de passe d'application » (compte Google avec validation en 2 étapes).
// Laisser MAIL_HOST vide en développement : les e-mails sont alors écrits dans data/outbox.php.
const MAIL_HOST = "";
const MAIL_PORT = 587;
const MAIL_SECURE = "tls";            // "tls" (587) ou "ssl" (465)
const MAIL_USER = "";
const MAIL_PASS = "";
const MAIL_FROM = "no-reply@localhost";
const MAIL_FROM_NAME = "Géoportail du Maroc";

// --- Offre Premium ---
const PREMIUM_PRICE = "Prix à définir";   // texte affiché sur la page d'abonnement
const PREMIUM_DAYS  = 30;                 // durée par défaut d'un abonnement (jours)
const PAYMENT_INSTRUCTIONS = "Modalités de paiement à définir (virement, PayPal, CMI...). Indique la référence de ton paiement ci-dessous.";

// Valeurs PAR DÉFAUT des restrictions. Une fois enregistré depuis la page Administration,
// le choix de l'admin prime sur ces valeurs.
// "type"=>"methods" : une même grandeur estimée par plusieurs méthodes (mosaïques avec Temps) ; l'utilisateur choisit la méthode.
// "times"=>[...] : couche ImageMosaic avec dimension Temps (un sélecteur d'année est affiché).
// Restreindre des couches : ajouter  "premium"=>true  (tout le thème)
// ou  "premium_years"=>[2025, 2026]  (seulement ces années d'un thème annuel).

// type "years"  : un fichier GeoTIFF par année ; "pattern" = identifiant de la couche (utilisé par l'administration Premium),
//                 "file" = chemin du fichier dans le dépôt GitHub ({y} = année)
// type "single" : un fichier par date ({t} = date AAAAMMJJ, issue de "times")
// type "methods": une même grandeur estimée par plusieurs méthodes ; "file" par méthode
// "band"  : numéro de la bande à afficher (1 par défaut) ; "style" : clé de $STYLES (rampe de couleurs + légende)
$THEMES = [
  ["id"=>"erosion", "group"=>"Érosion et sédiments",  "label"=>"Érosion des sols",    "type"=>"years", "pattern"=>"Erosion_Sol_Maroc_{y}",  "file"=>"Erosion_Sol_Maroc_{y}.tif",  "style"=>"erosion",  "years"=>range(2020, 2026)],
  ["id"=>"sediment", "group"=>"Érosion et sédiments", "label"=>"Sédiments (EPM)",     "type"=>"years", "pattern"=>"EPM_Sediment_Maroc_{y}", "file"=>"EPM_Sediment_Maroc_{y}.tif", "style"=>"sediment", "years"=>range(2020, 2026)],
  ["id"=>"mce", "group"=>"Érosion et sédiments",      "label"=>"Érosion (MCE)",       "type"=>"years", "pattern"=>"MCE_Erosion_Maroc_{y}",  "file"=>"MCE_Erosion_Maroc_{y}.tif",  "style"=>"mce",      "years"=>range(2020, 2026)],
  ["id"=>"agb", "group"=>"Biomasse (AGB)", "label"=>"Biomasse aérienne (AGB)", "type"=>"methods", "style"=>"agb",
     "methods"=>[["id"=>"lr", "label"=>"Régression linéaire", "layer"=>"AGB_LR2", "file"=>"AGB_RL/AGB_LR2_{t}.tif"],
                 ["id"=>"rf", "label"=>"Random Forest",       "layer"=>"AGB_RF",  "file"=>"AGB_RF/AGB_RF_{t}.tif"]],
     "times"=>["2020-01-01", "2025-01-01"]],
  ["id"=>"precip", "group"=>"Climat",   "label"=>"Précipitations annuelles", "type"=>"years", "pattern"=>"Precip_annuelle_Maroc_{y}", "file"=>"Precip_annuelle_Maroc_{y}.tif", "style"=>"precip", "years"=>range(2020, 2025)],
  ["id"=>"proj245", "group"=>"Climat",  "label"=>"Projection climatique SSP2-4.5", "type"=>"single", "layer"=>"proj_ssp245", "file"=>"proj_ssp245/proj_ssp245_{t}.tif", "band"=>4, "style"=>"proj", "times"=>["2030-01-01", "2050-01-01", "2090-01-01"]],
  ["id"=>"proj585", "group"=>"Climat",  "label"=>"Projection climatique SSP5-8.5", "type"=>"single", "layer"=>"proj_ssp585", "file"=>"proj_ssp585/proj_ssp585_{t}.tif", "band"=>4, "style"=>"proj", "times"=>["2030-01-01", "2050-01-01", "2090-01-01"], "premium"=>true],
];

// Rampes de couleurs (reprises de tes styles GeoServer, style.txt) : "stops" = [valeur, couleur], interpolation linéaire.
// Sous la première valeur : transparent ; au-dessus de la dernière : couleur de la dernière classe
// (sauf "above"=>"hide" : transparent). "unit" est ajoutée aux valeurs dans la légende et au clic.
$STYLES = [
  "erosion"  => ["unit"=>"t/ha", "stops"=>[[-2000,"#30123b"],[-1000,"#467590"],[-500,"#2aca6e"],[-250,"#fbb41a"],[-100,"#f1605d"],[-50,"#c92434"],[-1,"#7a0403"]]],
  "sediment" => ["unit"=>"",     "stops"=>[[1,"#313695"],[500,"#74add1"],[1000,"#ffffbf"],[2000,"#f46d43"],[3000,"#a50026"]]],
  "mce"      => ["unit"=>"",     "stops"=>[[0.1,"#313695"],[0.2,"#74add1"],[0.3,"#ffffbf"],[0.4,"#f46d43"],[0.5,"#a50026"]]],
  "agb"      => ["unit"=>"Mg/ha","stops"=>[[0,"#ffffff"],[1,"#49eb73"],[50,"#2fc255"],[100,"#269944"],[200,"#1c7032"],[275,"#124720"]]],
  "precip"   => ["unit"=>"mm",   "stops"=>[[1,"#7a0403"],[100,"#c92434"],[200,"#f1605d"],[300,"#fbb41a"],[400,"#79eb33"],[500,"#2aca6e"],[600,"#467590"],[700,"#414582"],[800,"#30123b"]]],
  "proj"     => ["unit"=>"°C",   "title"=>"Réchauffement (ΔT)", "stops"=>[[0,"#FFFFB2"],[1,"#FECC5C"],[2,"#FD8D3C"],[3,"#F03B20"],[5,"#BD0026"]]],
];

$BASEMAPS = [
  "Clair (Carto)"    => ["https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=cb1_4mjz_1_361c8fc7f3ba9a7a99fb2c93", "© OpenStreetMap, © CARTO"],
  "OpenStreetMap"    => ["https://tile.openstreetmap.org/{z}/{x}/{y}.png", "© OpenStreetMap"],
  "Satellite (Esri)" => ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", "© Esri"],
];

// Emprise « Maroc entier » pour l'export [ouest, sud, est, nord] en degrés (EPSG:4326). À ajuster à tes données.
const MAROC_BBOX = [-17.5, 20.5, -0.5, 36.0];

$MAP_START = ["center" => [29.5, -8.5], "zoom" => 5];

// Couches vecteur (GeoJSON) lues depuis le dépôt GitHub : limites, régions...
// "file" : chemin du fichier GeoJSON (EPSG:4326) dans le dépôt. "default"=>true : cochée au chargement.
// "style" : style Leaflet (couleur, épaisseur, remplissage).
$VECTORS = [
  ["id"=>"maroc", "label"=>"Limite du Maroc", "layer"=>"maroc", "file"=>"maroc.geojson", "default"=>true,
   "style"=>["color"=>"#0f5c5c", "weight"=>2, "fillOpacity"=>0]],
];