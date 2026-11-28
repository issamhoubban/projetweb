<?php
require __DIR__ . '/auth.php';
if (current_user()) { header('Location: index.php'); exit; }
if (!REGISTRATION_OPEN) { header('Location: login.php'); exit; }

$error = '';
$v = ['email' => '', 'name' => ''];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $v['email'] = normalize_email($_POST['email'] ?? '');
  $v['name']  = trim($_POST['name'] ?? '');
  $pw  = $_POST['password'] ?? '';
  $pw2 = $_POST['password2'] ?? '';
  $code = trim($_POST['code'] ?? '');

  // Limite de tentatives par session
  $_SESSION['reg'] = array_filter($_SESSION['reg'] ?? [], fn($t) => $t > time() - 3600);
  $_SESSION['reg'][] = time();

  if (!csrf_ok())                          $error = 'Session expirée, recharge la page.';
  elseif (!empty($_POST['website']))       $error = 'Requête refusée.';   // champ piège pour les robots
  elseif (count($_SESSION['reg']) > 8)     $error = 'Trop de tentatives. Réessaie plus tard.';
  elseif (REGISTER_CODE !== '' && !hash_equals(REGISTER_CODE, $code)) $error = "Code d'invitation incorrect.";
  elseif (!valid_email($v['email']))       $error = 'Adresse e-mail invalide.';
  elseif (mb_strlen($v['name']) < 2 || mb_strlen($v['name']) > 60)  $error = 'Nom : 2 à 60 caractères.';
  elseif (strlen($pw) < 12)                $error = 'Mot de passe : 12 caractères minimum.';
  elseif ($pw !== $pw2)                    $error = 'Les deux mots de passe sont différents.';
  elseif (email_taken($v['email']))        $error = 'Un compte existe déjà avec cette adresse e-mail.';
  elseif (!add_account($v['email'], [
            'hash' => password_hash($pw, PASSWORD_DEFAULT),
            'name' => $v['name'],
            'role' => 'public',
            'created' => date('c'),
          ]))                              $error = 'Un compte existe déjà avec cette adresse e-mail.';
  else {
    session_regenerate_id(true);
    $_SESSION = ['user' => $v['email'], 'name' => $v['name'], 'role' => 'public', 'last' => time()];
    header('Location: index.php');
    exit;
  }
}
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Créer un compte – Géoportail du Maroc</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body class="login">
<form method="post" class="card" autocomplete="on">
  <h1>Créer un compte</h1>
  <p>Géoportail du Maroc</p>
  <?php if ($error): ?><div class="err" role="alert"><?= e($error) ?></div><?php endif; ?>
  <label>Nom affiché
    <input name="name" type="text" value="<?= e($v['name']) ?>" autocomplete="name" required autofocus>
  </label>
  <label>E-mail (ton identifiant de connexion)
    <input name="email" type="email" value="<?= e($v['email']) ?>" autocomplete="email" maxlength="254" required>
  </label>
  <label>Mot de passe (12 caractères minimum)
    <input name="password" type="password" minlength="12" autocomplete="new-password" required>
  </label>
  <label>Confirmer le mot de passe
    <input name="password2" type="password" minlength="12" autocomplete="new-password" required>
  </label>
  <?php if (REGISTER_CODE !== ''): ?>
  <label>Code d'invitation
    <input name="code" type="text" autocomplete="off" required>
  </label>
  <?php endif; ?>
  <div style="position:absolute;left:-9999px" aria-hidden="true">
    <input name="website" type="text" tabindex="-1" autocomplete="off">
  </div>
  <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
  <button type="submit">Créer mon compte</button>
  <p class="alt">Déjà un compte ? <a href="login.php">Se connecter</a></p>
</form>
</body>
</html>
