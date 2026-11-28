<?php
require __DIR__ . '/auth.php';
require_once __DIR__ . '/mail.php';
if (current_user()) { header('Location: index.php'); exit; }

$sent = false; $error = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $email = normalize_email($_POST['email'] ?? '');
  $_SESSION['fp'] = array_filter($_SESSION['fp'] ?? [], fn($t) => $t > time() - 3600);
  $_SESSION['fp'][] = time();

  if (!csrf_ok())                      $error = 'Session expirée, recharge la page.';
  elseif (count($_SESSION['fp']) > 5)  $error = 'Trop de demandes. Réessaie dans une heure.';
  elseif (!valid_email($email))        $error = 'Adresse e-mail invalide.';
  else {
    $sent = true;   // même réponse que le compte existe ou non (pas de fuite d'information)
    if (isset(stored_accounts()[$email])) {
      $token = bin2hex(random_bytes(32));
      $hash = hash('sha256', $token);       // seul le hash est stocké
      $go = mutate_file(RESET_FILE, function (array &$r) use ($email, $hash) {
        foreach ($r as $k => $v) { if ($v['exp'] < time()) unset($r[$k]); }
        foreach ($r as $k => $v) {
          if ($v['email'] === $email) {
            if ($v['at'] > time() - 60) return false;   // une demande par minute et par adresse
            unset($r[$k]);                               // un seul lien valide à la fois
          }
        }
        $r[$hash] = ['email' => $email, 'at' => time(), 'exp' => time() + 3600];
      });
      if ($go) {
        $link = SITE_URL . '/reset.php?token=' . $token;
        send_mail($email, 'Réinitialisation de ton mot de passe – Géoportail du Maroc',
          "Bonjour,\n\nTu as demandé à réinitialiser ton mot de passe.\n"
          . "Clique sur ce lien (valable 1 heure, utilisable une seule fois) :\n\n$link\n\n"
          . "Si tu n'es pas à l'origine de cette demande, ignore ce message : ton mot de passe ne sera pas modifié.\n");
      }
    }
  }
}
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mot de passe oublié – Géoportail du Maroc</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body class="login">
<form method="post" class="card">
  <h1>Mot de passe oublié</h1>
  <p>Reçois un lien pour en choisir un nouveau.</p>
  <?php if ($error): ?><div class="err" role="alert"><?= e($error) ?></div><?php endif; ?>
  <?php if ($sent): ?>
    <div class="ok">Si un compte existe pour cette adresse, un e-mail vient d'être envoyé. Pense à vérifier tes courriers indésirables.</div>
  <?php else: ?>
    <label>E-mail du compte
      <input name="email" type="email" autocomplete="email" required autofocus>
    </label>
    <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
    <button type="submit">Envoyer le lien</button>
  <?php endif; ?>
  <p class="alt"><a href="login.php">← Retour à la connexion</a></p>
</form>
</body>
</html>
