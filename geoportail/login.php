<?php
require __DIR__ . '/auth.php';
if (current_user()) { header('Location: index.php'); exit; }

$error = '';
$ok = isset($_GET['reset']) ? 'Mot de passe modifié. Tu peux te connecter.' : '';
$now = time();
$locked = ($_SESSION['lock_until'] ?? 0) > $now;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  if ($locked) {
    $error = 'Trop de tentatives. Réessaie dans quelques minutes.';
  } elseif (!csrf_ok()) {
    $error = 'Session expirée, recharge la page.';
  } else {
    $login = strtolower(trim($_POST['login'] ?? ''));
    $pw = $_POST['password'] ?? '';
    $users = users();
    $u = $users[$login] ?? null;
    // Vérification systématique pour garder un temps de réponse constant
    $hash = $u['hash'] ?? '$2y$10$usesomesillystringforsaltuQvXJ3o5sZ6c0eVq2m5mEw3nq0f1y';
    if (password_verify($pw, $hash) && $u) {
      session_regenerate_id(true);
      $_SESSION = ['user' => $login, 'name' => $u['name'], 'role' => $u['role'], 'last' => time()];
      header('Location: index.php');
      exit;
    }
    $_SESSION['tries'] = ($_SESSION['tries'] ?? 0) + 1;
    if ($_SESSION['tries'] >= MAX_TRIES) {
      $_SESSION['lock_until'] = $now + LOCK_SECS;
      $_SESSION['tries'] = 0;
    }
    usleep(400000);
    $error = 'Identifiant ou mot de passe incorrect.';
  }
}
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connexion – Géoportail du Maroc</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body class="login">
<form method="post" class="card" autocomplete="on">
  <h1>Veuiller vous connecter</h1>
  <?php if ($ok): ?><div class="ok"><?= e($ok) ?></div><?php endif; ?>
  <?php if ($error): ?><div class="err" role="alert"><?= e($error) ?></div><?php endif; ?>
  <label>E-mail
    <input name="login" type="text" autocomplete="username" required autofocus>
  </label>
  <label>Mot de passe
    <input name="password" type="password" autocomplete="current-password" required>
  </label>
  <input type="hidden" name="csrf" value="<?= e(csrf_token()) ?>">
  <button type="submit">Se connecter</button>
<p class="alt"><a href="forgot.php">Mot de passe oublié ?</a></p>
  <?php if (REGISTRATION_OPEN): ?>
  <p class="alt">Pas encore de compte ? <a href="register.php">Créer un compte</a></p>
  <?php endif; ?>
</form>
</body>
</html>
