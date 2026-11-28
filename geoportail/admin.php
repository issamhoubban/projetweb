<?php
require __DIR__ . '/auth.php';
$me = require_login();
if ($me['role'] !== 'admin') { http_response_code(403); exit("Accès réservé à l'administrateur"); }
require_once __DIR__ . '/layers.php';

$msg = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST' && csrf_ok() && ($_POST['action'] ?? '') !== 'save_layers') {
  $login = (string) ($_POST['login'] ?? '');
  $act = (string) ($_POST['action'] ?? '');
  $days = max(1, min(3650, (int) ($_POST['days'] ?? PREMIUM_DAYS)));
  $done = mutate_accounts(function (array &$all) use ($login, $act, $days) {
    if (!isset($all[$login])) return false;
    if ($act === 'grant') {
      $cur = !empty($all[$login]['premium_until']) ? strtotime($all[$login]['premium_until']) : 0;
      $all[$login]['premium_until'] = date('c', max(time(), $cur) + $days * 86400);
      unset($all[$login]['request']);
    } elseif ($act === 'revoke') {
      unset($all[$login]['premium_until'], $all[$login]['request']);
    } elseif ($act === 'delete') {
      unset($all[$login]);
    } else return false;
  });
  $msg = $done ? 'Modification enregistrée.' : 'Action impossible.';
}

// Enregistrement des restrictions de couches
if ($_SERVER['REQUEST_METHOD'] === 'POST' && csrf_ok() && ($_POST['action'] ?? '') === 'save_layers') {
  $known = array_column(layer_catalog(), 'name');
  $shown = array_values(array_intersect((array) ($_POST['all'] ?? []), $known));
  $chosen = array_values(array_intersect((array) ($_POST['restricted'] ?? []), $shown));
  $map = restrictions();
  foreach ($shown as $n) $map[$n] = in_array($n, $chosen, true);
  $msg = save_restrictions($map) ? 'Accès aux couches enregistré.' : "Impossible d'écrire data/restrictions.php.";
}
$byTheme = [];
foreach (layer_catalog() as $l) $byTheme[$l['label']][] = $l;

$static = require __DIR__ . '/users.php';
$rows = [];
foreach ($static as $l => $a) $rows[] = ['login' => $l, 'src' => 'users.php'] + $a;
foreach (stored_accounts() as $l => $a) $rows[] = ['login' => $l, 'src' => 'site'] + $a;
usort($rows, fn($x, $y) => !empty($y['request']) <=> !empty($x['request']));   // demandes en attente d'abord

function fmt(?string $d): string { return $d ? date('d/m/Y', strtotime($d)) : '—'; }
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Administration – Géoportail du Maroc</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body class="page">
<div class="wrap">
  <h1>Administration des comptes</h1>
  <p><a href="index.php">← Retour à la carte</a></p>
  <?php if ($msg): ?><div class="ok"><?= e($msg) ?></div><?php endif; ?>
  <div class="scroll">
  <table>
    <thead><tr><th>Compte</th><th>Rôle</th><th>Premium jusqu'au</th><th>Demande de paiement</th><th>Actions</th></tr></thead>
    <tbody>
    <?php foreach ($rows as $r):
      $active = $r['role'] === 'admin' || (!empty($r['premium_until']) && strtotime($r['premium_until']) > time()); ?>
      <tr class="<?= !empty($r['request']) ? 'pending' : '' ?>">
        <td><strong><?= e($r['login']) ?></strong><br><span class="note"><?= e($r['name']) ?></span></td>
        <td><?= e($r['role']) ?></td>
        <td><?= $r['role'] === 'admin' ? 'toujours' : e(fmt($r['premium_until'] ?? null)) . ($active ? ' ✅' : '') ?></td>
        <td><?php if (!empty($r['request'])): ?><?= e($r['request']['ref'] ?? '') ?><br><span class="note"><?= e(fmt($r['request']['at'] ?? null)) ?></span><?php else: ?>—<?php endif; ?></td>
        <td>
          <?php if ($r['src'] === 'users.php'): ?>
            <span class="note">géré dans users.php</span>
          <?php else: ?>
          <form method="post" class="inline">
            <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
            <input type="hidden" name="login" value="<?= e($r['login']) ?>">
            <input type="number" name="days" value="<?= (int) PREMIUM_DAYS ?>" min="1" max="3650" title="Jours">
            <button name="action" value="grant">Activer / prolonger</button>
            <button name="action" value="revoke">Retirer</button>
            <button name="action" value="delete" onclick="return confirm('Supprimer ce compte ?')">Supprimer</button>
          </form>
          <?php endif; ?>
        </td>
      </tr>
    <?php endforeach; ?>
    </tbody>
  </table>
  </div>

  <h2>Accès aux couches</h2>
  <p class="note">Coche une couche pour la réserver aux comptes Premium et à l'admin. Les autres restent en accès libre. Tous les utilisateurs voient l'état (🔒) de chaque couche.</p>
  <form method="post">
    <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
    <input type="hidden" name="action" value="save_layers">
    <div class="scroll">
    <table>
      <thead><tr><th>Thème</th><th>Couches restreintes</th></tr></thead>
      <tbody>
      <?php foreach ($byTheme as $label => $ls): ?>
        <tr>
          <td><strong><?= e($label) ?></strong><br>
            <label class="note"><input type="checkbox" class="all-theme"> Tout le thème</label></td>
          <td>
            <?php foreach ($ls as $l): ?>
              <label class="chip">
                <input type="hidden" name="all[]" value="<?= e($l['name']) ?>">
                <input type="checkbox" name="restricted[]" value="<?= e($l['name']) ?>" <?= $l['premium'] ? 'checked' : '' ?>>
                <?= e($l['sub'] ?? ($l['year'] !== null ? (string) $l['year'] : 'Couche unique')) ?>
              </label>
            <?php endforeach; ?>
          </td>
        </tr>
      <?php endforeach; ?>
      </tbody>
    </table>
    </div>
    <p><button type="submit" class="save">Enregistrer les accès</button></p>
  </form>
</div>
<script>
document.querySelectorAll('.all-theme').forEach(cb => cb.addEventListener('change', () =>
  cb.closest('tr').querySelectorAll('input[name="restricted[]"]').forEach(i => i.checked = cb.checked)));
</script>
</body>
</html>
