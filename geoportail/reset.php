<?php
require __DIR__ . '/auth.php';
header('Referrer-Policy: no-referrer');

$token = (string) ($_GET['token'] ?? $_POST['token'] ?? '');
$hash = hash('sha256', $token);
$rec = null;
if (preg_match('/^[a-f0-9]{64}$/', $token) && is_file(RESET_FILE)) {
  $rec = parse_accounts((string) file_get_contents(RESET_FILE))[$hash] ?? null;
}
$valid = $rec && $rec['exp'] > time();
$error = '';

if ($valid && $_SERVER['REQUEST_METHOD'] === 'POST') {
  $pw = $_POST['password'] ?? '';
  $pw2 = $_POST['password2'] ?? '';
  if (!csrf_ok())            $error = 'Session expirée, recharge la page.';
  elseif (strlen($pw) < 12)  $error = 'Mot de passe : 12 caractères minimum.';
  elseif ($pw !== $pw2)      $error = 'Les deux mots de passe sont différents.';
  else {
    $email = null;
    // 1) consommer le jeton (usage unique)
    $ok = mutate_file(RESET_FILE, function (array &$r) use ($hash, &$email) {
      if (!isset($r[$hash]) || $r[$hash]['exp'] < time()) return false;
      $email = $r[$hash]['email'];
      unset($r[$hash]);
    });
    // 2) changer le mot de passe
    $ok = $ok && mutate_accounts(function (array &$all) use ($email, $pw) {
      if (!isset($all[$email])) return false;
      $all[$email]['hash'] = password_hash($pw, PASSWORD_DEFAULT);
    });
    if ($ok) { header('Location: login.php?reset=1'); exit; }
    $error = 'Ce lien n\'est plus valide. Fais une nouvelle demande.';
    $valid = false;
  }
}
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Nouveau mot de passe – Géoportail du Maroc</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body class="login">
<form method="post" class="card">
  <h1>Nouveau mot de passe</h1>
  <?php if ($error): ?><div class="err" role="alert"><?= e($error) ?></div><?php endif; ?>
  <?php if ($valid): ?>
    <p>Choisis un mot de passe de 12 caractères minimum.</p>
    <label>Nouveau mot de passe
      <input name="password" type="password" minlength="12" autocomplete="new-password" required autofocus>
    </label>
    <label>Confirmer le mot de passe
      <input name="password2" type="password" minlength="12" autocomplete="new-password" required>
    </label>
    <input type="hidden" name="token" value="<?= e($token) ?>">
    <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
    <button type="submit">Enregistrer</button>
  <?php else: ?>
    <?php if (!$error): ?><div class="err">Ce lien est invalide ou a expiré.</div><?php endif; ?>
    <p class="alt"><a href="forgot.php">Demander un nouveau lien</a></p>
  <?php endif; ?>
  <p class="alt"><a href="login.php">← Retour à la connexion</a></p>
</form>
</body>
</html>
