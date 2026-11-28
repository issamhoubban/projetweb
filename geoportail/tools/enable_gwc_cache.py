#!/usr/bin/env python3
"""
Active le cache de tuiles GeoWebCache (GWC) sur TOUTES les couches raster de l'espace de travail GeoServer,
en une seule commande (au lieu de cocher couche par couche dans l'interface).

Pour chaque couche raster :
  - le cache de tuiles est activé (format image/png, grille EPSG:900913 = celle de Leaflet) ;
  - pour les couches avec dimension Temps (AGB, projections, SPI), un filtre de paramètre TIME est ajouté,
    sans lequel GWC ne met pas en cache les requêtes qui contiennent « time= ».
Option --seed : pré-calcule les tuiles (zooms 5 à 9 par défaut) pour que même le premier affichage soit rapide.

Aucune dépendance à installer (bibliothèque standard uniquement). GeoServer doit être démarré.

Utilisation :
    python tools/enable_gwc_cache.py --dry-run     # montre ce qui serait modifié, sans rien changer
    python tools/enable_gwc_cache.py               # active le cache sur toutes les couches raster
    python tools/enable_gwc_cache.py --seed        # + pré-calcul des tuiles (zooms 5 à 9)
    python tools/enable_gwc_cache.py --seed --zmin 5 --zmax 8

Compte administrateur GeoServer requis : --user / --password, ou variables GEOSERVER_ADMIN_USER et
GEOSERVER_ADMIN_PASS ; sinon le mot de passe est demandé au clavier.
"""
import argparse
import base64
import getpass
import json
import os
import re
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")


def php_const(name, default=""):
    """Lit  const NOM = "valeur";  dans config.php (même source que le site)."""
    try:
        with open(os.path.join(ROOT, "config.php"), encoding="utf-8") as f:
            txt = f.read()
    except OSError:
        return default
    m = re.search(r'const\s+%s\s*=\s*"([^"]*)"' % re.escape(name), txt)
    return m.group(1) if m else default


GEOSERVER = (os.environ.get("GEOSERVER_URL") or php_const("GEOSERVER", "http://localhost:8080/geoserver")).rstrip("/")
WS = os.environ.get("GEOSERVER_WS") or php_const("WS", "projetweb")

GRIDSET = "EPSG:900913"          # grille Web Mercator, alignée sur Leaflet (EPSG:3857)
FORMATS = ["image/png"]
TIME_REGEX = r"^\d{4}-\d{2}-\d{2}.*$"

# Couches avec dimension Temps et valeurs de TIME envoyées par le site (doit correspondre à config.php).
TIME_LAYERS = {
    "AGB_LR2":     ["2020-01-01", "2025-01-01"],
    "AGB_RF":      ["2020-01-01", "2025-01-01"],
    "proj_ssp245": ["2030-01-01", "2050-01-01", "2090-01-01"],
    "proj_ssp585": ["2030-01-01", "2050-01-01", "2090-01-01"],
    "spi_ssp245":  ["2030-01-01", "2050-01-01", "2090-01-01"],
    "spi_ssp585":  ["2030-01-01", "2050-01-01", "2090-01-01"],
}


class Api:
    def __init__(self, user, password):
        self.auth = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()

    def request(self, method, url, body=None):
        req = urllib.request.Request(url, data=body, method=method)
        req.add_header("Authorization", self.auth)
        if body is not None:
            req.add_header("Content-Type", "text/xml")
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()
        except urllib.error.URLError as e:
            sys.exit(f"GeoServer injoignable ({GEOSERVER}) : {e.reason}")


def short(data):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", data.decode("utf-8", "replace"))).strip()[:200]


def list_layers(api):
    st, data = api.request("GET", f"{GEOSERVER}/rest/workspaces/{WS}/layers.json")
    if st == 401:
        sys.exit("Identifiants administrateur refusés par GeoServer (401).")
    if st != 200:
        sys.exit(f"Impossible de lister les couches de « {WS} » (HTTP {st}) : {short(data)}")
    layers = json.loads(data).get("layers")
    if not layers:
        return []
    items = layers.get("layer", [])
    if isinstance(items, dict):
        items = [items]
    return [i["name"] for i in items]


def is_raster(api, name):
    st, data = api.request("GET", f"{GEOSERVER}/rest/layers/{WS}:{name}.json")
    if st != 200:
        return True      # doute : on tente quand même
    return str(json.loads(data).get("layer", {}).get("type", "RASTER")).upper() == "RASTER"


def child(parent, tag):
    el = parent.find(tag)
    return el if el is not None else ET.SubElement(parent, tag)


def ensure_config(root, time_layer):
    """Complète la configuration GWC d'une couche ; renvoie la liste des changements effectués."""
    changes = []
    en = child(root, "enabled")
    if (en.text or "").strip().lower() != "true":
        en.text = "true"
        changes.append("cache activé")
    mf = child(root, "mimeFormats")
    have = [(s.text or "").strip() for s in mf.findall("string")]
    for fmt in FORMATS:
        if fmt not in have:
            ET.SubElement(mf, "string").text = fmt
            changes.append(f"format {fmt}")
    gs = child(root, "gridSubsets")
    names = [(g.findtext("gridSetName") or "").strip() for g in gs.findall("gridSubset")]
    if GRIDSET not in names:
        g = ET.SubElement(gs, "gridSubset")
        ET.SubElement(g, "gridSetName").text = GRIDSET
        changes.append(f"grille {GRIDSET}")
    if time_layer:
        pf = child(root, "parameterFilters")
        keys = [(k.findtext("key") or "").strip().upper() for k in list(pf)]
        if "TIME" not in keys:
            f = ET.SubElement(pf, "regexParameterFilter")
            ET.SubElement(f, "key").text = "TIME"
            ET.SubElement(f, "defaultValue").text = ""
            ET.SubElement(f, "regex").text = TIME_REGEX
            changes.append("filtre TIME")
    return changes


def new_config(name, time_layer):
    root = ET.Element("GeoServerLayer")
    ET.SubElement(root, "enabled").text = "true"
    ET.SubElement(root, "name").text = f"{WS}:{name}"
    mf = ET.SubElement(root, "mimeFormats")
    for fmt in FORMATS:
        ET.SubElement(mf, "string").text = fmt
    gs = ET.SubElement(root, "gridSubsets")
    ET.SubElement(ET.SubElement(gs, "gridSubset"), "gridSetName").text = GRIDSET
    mw = ET.SubElement(root, "metaWidthHeight")
    ET.SubElement(mw, "int").text = "4"
    ET.SubElement(mw, "int").text = "4"
    ET.SubElement(root, "expireCache").text = "0"
    ET.SubElement(root, "expireClients").text = "0"
    if time_layer:
        ensure_config(root, True)
    return root


def seed(api, name, time, zmin, zmax):
    params = (f"<parameters><entry><string>TIME</string><string>{time}</string></entry></parameters>"
              if time else "")
    xml = (f"<seedRequest><name>{WS}:{name}</name><gridSetId>{GRIDSET}</gridSetId>"
           f"<zoomStart>{zmin}</zoomStart><zoomStop>{zmax}</zoomStop><format>image/png</format>"
           f"<type>seed</type><threadCount>2</threadCount>{params}</seedRequest>")
    st, data = api.request("POST", f"{GEOSERVER}/gwc/rest/seed/{WS}:{name}.xml", xml.encode("utf-8"))
    return st in (200, 201, 202), st, short(data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="affiche ce qui serait modifié sans rien changer")
    ap.add_argument("--seed", action="store_true", help="pré-calcule les tuiles après activation")
    ap.add_argument("--zmin", type=int, default=5)
    ap.add_argument("--zmax", type=int, default=9)
    ap.add_argument("--user", default=os.environ.get("GEOSERVER_ADMIN_USER", "admin"))
    ap.add_argument("--password", default=os.environ.get("GEOSERVER_ADMIN_PASS"))
    args = ap.parse_args()

    password = args.password if args.password is not None else getpass.getpass(f"Mot de passe GeoServer de « {args.user} » : ")
    api = Api(args.user, password)

    print(f"GeoServer : {GEOSERVER}  (espace de travail : {WS})")
    names = list_layers(api)
    print(f"{len(names)} couche(s) trouvée(s)\n")

    ok = failed = skipped = 0
    for name in sorted(names):
        if not is_raster(api, name):
            print(f"ignorée  : {name} (vecteur)")
            skipped += 1
            continue
        tl = name in TIME_LAYERS
        url = f"{GEOSERVER}/gwc/rest/layers/{WS}:{name}.xml"
        st, data = api.request("GET", url)
        if st == 200:
            root = ET.fromstring(data)
            changes = ensure_config(root, tl)
            created = False
        else:
            root = new_config(name, tl)
            changes = ["création de la configuration de cache"]
            created = True
        if not changes:
            print(f"déjà ok  : {name}")
            ok += 1
        elif args.dry_run:
            print(f"à faire  : {name} -> {', '.join(changes)}")
            continue
        else:
            body = ET.tostring(root, encoding="utf-8")
            st2, data2 = api.request("PUT", url, body)
            if st2 in (200, 201):
                print(f"activée  : {name} -> {', '.join(changes)}")
                ok += 1
            else:
                print(f"ÉCHEC    : {name} (HTTP {st2}) {short(data2)}")
                failed += 1
                continue

        if args.seed and not args.dry_run:
            for t in (TIME_LAYERS.get(name) or [None]):
                good, code, msg = seed(api, name, t, args.zmin, args.zmax)
                label = f"{name}" + (f" time={t}" if t else "")
                print(f"  seeding {'lancé' if good else 'ÉCHEC (HTTP %d) %s' % (code, msg)} : {label}")

    print(f"\nTerminé : {ok} ok, {failed} échec(s), {skipped} ignorée(s).")
    if args.dry_run:
        print("(simulation : rien n'a été modifié)")
    elif args.seed:
        print("Le pré-calcul tourne en arrière-plan : suivi dans GeoServer > Tile Caching > Tile Layers > Seed/Truncate.")


if __name__ == "__main__":
    main()
