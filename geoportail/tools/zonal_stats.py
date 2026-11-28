#!/usr/bin/env python3
"""
Statistique zonale : moyenne de chaque couche raster pour chaque région du Maroc.
Les rasters sont LUS DEPUIS GEOSERVER (WCS 1.0.0) : plus aucun chemin C:/... à maintenir.
Résultat : data/stats_data.php (lu par stats.php, affiché par l'outil « Statistiques par région »).

Installation (une fois) : pip install geopandas rasterio rasterstats numpy
Utilisation (GeoServer doit être démarré) :
    python tools/zonal_stats.py --check        # vérifie que chaque couche existe dans GeoServer
    python tools/zonal_stats.py                # calcule et écrit data/stats_data.php
    python tools/zonal_stats.py --res 0.005    # grille plus fine (~500 m), plus lent
À relancer chaque fois que les couches GeoServer changent.

Les réglages GeoServer (URL, espace de travail, identifiants) sont lus dans config.php ;
on peut les surcharger avec les variables d'environnement GEOSERVER_URL, GEOSERVER_WS,
GEOSERVER_USER et GEOSERVER_PASS.

Nouveautés de cette version :
  - chaque indicateur porte son unité (t/ha, m³, mm, °C), affichée par les courbes du site ;
  - les projections climatiques ne lisent plus que la bande « température » (tas_C, bande 2)
    du GeoTIFF multibande, au lieu de la bande 1 (précipitations) ou de toutes les bandes.
"""
import argparse
import base64
import datetime
import io
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request

import geopandas as gpd
import numpy as np
import rasterio
from rasterio.io import MemoryFile
from rasterstats import zonal_stats

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
OUT = os.path.join(ROOT, "data", "stats_data.php")


def php_const(name, default=""):
    """Lit const NOM = "valeur"; dans config.php (une seule source de vérité avec le site)."""
    try:
        with open(os.path.join(ROOT, "config.php"), encoding="utf-8") as f:
            txt = f.read()
    except OSError:
        return default
    m = re.search(r'const\s+%s\s*=\s*"([^"]*)"' % re.escape(name), txt)
    return m.group(1) if m else default


GEOSERVER = (os.environ.get("GEOSERVER_URL") or php_const("GEOSERVER", "http://localhost:8080/geoserver")).rstrip("/")
WS = os.environ.get("GEOSERVER_WS") or php_const("WS", "projetweb")
GS_USER = os.environ.get("GEOSERVER_USER") or php_const("GEOSERVER_USER")
GS_PASS = os.environ.get("GEOSERVER_PASS") or php_const("GEOSERVER_PASS")

# ----------------------------------------------------------------------------- À ADAPTER
# Régions : soit un fichier local (shapefile / GeoJSON), soit une couche vecteur GeoServer (WFS).
# Pour lire les régions depuis GeoServer, renseigne REGIONS_LAYER (ex. "projetweb:regions").
REGIONS_PATH = r"C:\Users\admin\Documents\Nouveau dossier (3)\maroc.shp"
REGIONS_LAYER = ""
NAME_FIELD = "name"  # attribut qui contient le nom de la région
NATIONAL_LABEL = "Maroc (ensemble)"

# id : identifiant ; label/unit : affichés dans l'outil (l'unité apparaît sur l'axe, dans l'infobulle
# et dans le CSV) ; x : années ; layer : nom de la couche GeoServer ({x} = année) ;
# time : valeur TIME pour les couches avec dimension Temps ;
# band : numéro de la bande à lire dans le GeoTIFF (1 par défaut).
# Projections : bande 2 = tas_C (température, °C). Les autres bandes (1 = pr_mm_an, 3 = d_pr_pct,
# 4 = d_tas_C) ne sont pas utilisées.
TEMP_BAND = 4
INDICATORS = [
    {"id": "erosion", "label": "Érosion des sols", "unit": "t/ha", "x": list(range(2020, 2027)), "layer": "Erosion_Sol_Maroc_{x}"},
    {"id": "sediment", "label": "Sédiments (EPM)", "unit": "m³", "x": list(range(2020, 2027)), "layer": "EPM_Sediment_Maroc_{x}"},
    {"id": "mce", "label": "Érosion (MCE)","unit": "" , "x": list(range(2020, 2027)), "layer": "MCE_Erosion_Maroc_{x}"},
    {"id": "precip", "label": "Précipitations annuelles", "unit": "mm", "x": list(range(2020, 2026)), "layer": "Precip_annuelle_Maroc_{x}"},
    {"id": "agb_lr", "label": "Biomasse AGB – régression linéaire", "unit": "t/ha", "x": [2020, 2025], "layer": "AGB_LR2", "time": "{x}-01-01"},
    {"id": "agb_rf", "label": "Biomasse AGB – Random Forest", "unit": "t/ha", "x": [2020, 2025], "layer": "AGB_RF", "time": "{x}-01-01"},
    {"id": "proj245", "label": "Température projetée SSP2-4.5", "unit": "°C", "x": [2030, 2050, 2090], "layer": "proj_ssp245", "time": "{x}-01-01", "band": TEMP_BAND},
    {"id": "proj585", "label": "Température projetée SSP5-8.5", "unit": "°C", "x": [2030, 2050, 2090], "layer": "proj_ssp585", "time": "{x}-01-01", "band": TEMP_BAND},
]
DEFAULT_RES = 0.01  # taille de pixel demandée à GeoServer, en degrés (~1 km)
INTERPOLATION = "nearest neighbor"  # ou "bilinear"
MAX_SIDE = 8000  # garde-fou : pixels max par côté
# ---------------------------------------------------------------------------------------


def http_get(url, timeout=300):
    req = urllib.request.Request(url)
    if GS_USER:
        token = base64.b64encode(f"{GS_USER}:{GS_PASS}".encode()).decode()
        req.add_header("Authorization", "Basic " + token)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), r.headers.get("Content-Type", "")


def xml_text(data):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", data.decode("utf-8", "replace"))).strip()[:160]


def coverage_exists(name):
    q = urllib.parse.urlencode({"service": "WCS", "version": "1.0.0", "request": "DescribeCoverage",
                                "coverage": f"{WS}:{name}"})
    try:
        data, _ = http_get(f"{GEOSERVER}/{WS}/wcs?{q}", 60)
    except Exception:
        return False
    return b"CoverageOffering" in data


def read_band(data, band=1):
    """Lit UNE seule bande d'un GeoTIFF (octets) ; renvoie (tableau, transform, nodata)."""
    with MemoryFile(data) as mf:
        with mf.open() as src:
            if band < 1 or band > src.count:
                raise RuntimeError(f"bande {band} absente (le raster n'a que {src.count} bande(s))")
            return src.read(band).astype("float64"), src.transform, src.nodata


def fetch_raster(name, bbox, width, height, time=None, band=1):
    """Télécharge la couche GeoServer (WCS 1.0.0) en GeoTIFF sur l'emprise demandée ;
    renvoie (tableau de la bande demandée, transform, nodata)."""
    q = {"service": "WCS", "version": "1.0.0", "request": "GetCoverage", "coverage": f"{WS}:{name}",
         "crs": "EPSG:4326", "bbox": ",".join(f"{v:.6f}" for v in bbox),
         "width": width, "height": height, "format": "GeoTIFF", "interpolation": INTERPOLATION}
    if time:
        q["time"] = time
    data, ctype = http_get(f"{GEOSERVER}/{WS}/wcs?" + urllib.parse.urlencode(q))
    if data[:1] == b"<" or "xml" in ctype.lower():  # GeoServer renvoie une ServiceException en XML
        raise RuntimeError(xml_text(data) or "réponse XML inattendue")
    return read_band(data, band)


def clean(v):
    return None if v is None or (isinstance(v, float) and math.isnan(v)) else round(float(v), 4)


def load_regions():
    if REGIONS_LAYER:
        q = urllib.parse.urlencode({"service": "WFS", "version": "1.0.0", "request": "GetFeature",
                                    "typeName": REGIONS_LAYER, "outputFormat": "application/json"})
        data, _ = http_get(f"{GEOSERVER}/{WS}/ows?{q}", 120)
        return gpd.read_file(io.BytesIO(data))
    return gpd.read_file(REGIONS_PATH)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="vérifie seulement que les couches existent dans GeoServer")
    ap.add_argument("--res", type=float, default=DEFAULT_RES, help="taille de pixel en degrés (défaut 0.01)")
    args = ap.parse_args()

    print(f"GeoServer : {GEOSERVER} (espace de travail : {WS})")
    regions = load_regions()
    if NAME_FIELD not in regions.columns:
        sys.exit(f"Champ « {NAME_FIELD} » introuvable. Champs disponibles : {list(regions.columns)}")
    regions[NAME_FIELD] = regions[NAME_FIELD].astype(str)
    regions = regions.dissolve(by=NAME_FIELD, as_index=False).to_crs(4326)  # une ligne par région, en EPSG:4326 (comme le WCS)
    names = regions[NAME_FIELD].tolist()
    national = regions.dissolve()
    all_names = names + [NATIONAL_LABEL]

    minx, miny, maxx, maxy = regions.total_bounds
    pad = args.res
    bbox = (minx - pad, miny - pad, maxx + pad, maxy + pad)
    width = min(MAX_SIDE, max(1, math.ceil((bbox[2] - bbox[0]) / args.res)))
    height = min(MAX_SIDE, max(1, math.ceil((bbox[3] - bbox[1]) / args.res)))
    print(f"Grille demandée à GeoServer : {width} x {height} pixels (~{args.res} °/pixel)\n")

    out = []
    for ind in INDICATORS:
        values = {n: [] for n in all_names}
        layers, found = [], 0
        band = ind.get("band", 1)
        for x in ind["x"]:
            name = ind["layer"].format(x=x)
            time = ind["time"].format(x=x) if ind.get("time") else None
            layers.append(name)
            label = f"{WS}:{name}" + (f" (time={time})" if time else "") + (f" [bande {band}]" if band != 1 else "")

            def missing():
                for n in all_names:
                    values[n].append(None)

            if args.check:
                if coverage_exists(name):
                    found += 1
                    print("ok :", label)
                else:
                    print("MANQUANT :", label)
                continue
            try:
                arr, transform, nodata = fetch_raster(name, bbox, width, height, time, band)
            except Exception as e:
                print("MANQUANT :", label, "->", e)
                missing()
                continue
            found += 1
            print("ok :", label)
            r = zonal_stats(regions, arr, affine=transform, stats=["mean"], nodata=nodata)
            n_ = zonal_stats(national, arr, affine=transform, stats=["mean"], nodata=nodata)
            for nm, s in zip(names, r):
                values[nm].append(clean(s["mean"]))
            values[NATIONAL_LABEL].append(clean(n_[0]["mean"]))
        if not args.check:
            if found == 0:
                print(" -> indicateur ignoré :", ind["id"])
                continue
            out.append({"id": ind["id"], "label": ind["label"], "unit": ind["unit"],
                        "x": ind["x"], "layers": layers, "values": values})

    if args.check:
        return
    payload = {"generated": datetime.datetime.now().isoformat(timespec="seconds"),
               "regions": all_names, "indicators": out}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("<?php http_response_code(403); exit; ?>\n")
        json.dump(payload, f, ensure_ascii=False)
    print(f"\nÉcrit : {os.path.normpath(OUT)} ({len(out)} indicateurs, {len(all_names)} zones)")


if __name__ == "__main__":
    main()
