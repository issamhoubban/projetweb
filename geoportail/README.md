# GeoClim Maroc — version statique (GitHub Pages)

Plus de PHP, plus de GeoServer : tout tourne dans le navigateur.

## Contenu à publier
- `index.html`, `.nojekyll`
- `css/style.css` (ton fichier existant)
- `js/` : config.js, app.js, marker.js, stats.js, wps_zonal.js, shapefile.js, sensibilite.js
- `data/stats.json` (statistiques régionales, remplace stats.php + stats_data.php)

## À NE PAS publier (dépôt public)
`config.php`, `auth.php`, `data/accounts.php`, `data/outbox.php`, `data/resets.php`, `data/restrictions.php`,
`lib/PHPMailer`, `tools/*.php`, tous les `*.php` et le `.bak`.
Ils contiennent des comptes, des jetons de réinitialisation et des réglages SMTP.

## Mise à jour des statistiques
`python tools/zonal_stats.py` produisait `data/stats_data.php` : il faut maintenant exporter
le même contenu en `data/stats.json` (sans la ligne de garde PHP).

## Activer GitHub Pages
Dépôt → Settings → Pages → Deploy from a branch → `main` / racine.
