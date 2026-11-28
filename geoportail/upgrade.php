<?php
require __DIR__ . '/auth.php';
$user = require_login();
require_once __DIR__ . '/config.php';
$access = has_premium($user);
$msg = ''; $err = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $ref = trim($_POST['ref'] ?? '');
  if (!csrf_ok()) $err = 'Session expirée, recharge la page.';
  elseif (mb_strlen($ref) < 3 || mb_strlen($ref) > 200) $err = 'Indique la référence de ton paiement (3 à 200 caractères).';
  else {
    $ok = mutate_accounts(function (array &$all) use ($user, $ref) {
      if (!isset($all[$user['login']])) return false;
      $all[$user['login']]['request'] = ['at' => date('c'), 'ref' => $ref];
    });
    if ($ok) { $msg = "Demande envoyée. L'administrateur activera ton accès après vérification du paiement."; $user['request'] = ['ref' => $ref]; }
    else $err = "Ce compte est géré par l'administrateur : contacte-le directement.";
  }
}
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Premium – Géoportail du Maroc</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body class="login">
<div class="card">
  <h1>Accès Premium</h1>
  <p>Débloque les couches réservées (projections et indicateurs avancés).</p>
  <?php if ($msg): ?><div class="ok"><?= e($msg) ?></div><?php endif; ?>
  <?php if ($err): ?><div class="err" role="alert"><?= e($err) ?></div><?php endif; ?>

  <?php if ($access): ?>
    <div class="ok">Ton accès Premium est actif<?= $user['role'] === 'admin' ? ' (administrateur)' : ' jusqu\'au ' . e(date('d/m/Y', strtotime($user['premium_until']))) ?>.</div>
  <?php else: ?>
    <p><strong>Tarif :</strong> <?= e(PREMIUM_PRICE) ?> pour <?= (int) PREMIUM_DAYS ?> jours</p>
    <p><?= nl2br(e(PAYMENT_INSTRUCTIONS)) ?></p>
    <?php if (!empty($user['request'])): ?>
      <div class="ok">Une demande est en attente de validation (réf. : <?= e($user['request']['ref'] ?? '') ?>).</div>
    <?php endif; ?>
    <form method="post">
      <label>Référence du paiement
        <input name="ref" type="text" maxlength="200" required>
      </label>
      <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
      <button type="submit">J'ai payé : envoyer ma demande</button>
    </form>
  <?php endif; ?>
  <p class="alt"><a href="index.php">← Retour à la carte</a></p>
</div>
</body>
</html>
