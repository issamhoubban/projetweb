<?php
// Usage : php tools\rename_account.php ancien_identifiant nouvel_email
// Change l'identifiant d'un compte créé depuis le site (ex. migrer un ancien identifiant vers une adresse e-mail).
if (PHP_SAPI !== 'cli') { http_response_code(403); exit; }
require __DIR__ . '/../auth.php';

$old = strtolower(trim($argv[1] ?? ''));
$new = normalize_email($argv[2] ?? '');
if ($old === '' || $new === '') exit("Usage : php tools\\rename_account.php ancien_identifiant nouvel_email\n");
if (!valid_email($new)) exit("Adresse e-mail invalide.\n");
if (email_taken($new)) exit("Cette adresse est déjà utilisée.\n");

$ok = mutate_accounts(function (array &$all) use ($old, $new) {
  if (!isset($all[$old])) return false;
  $all[$new] = $all[$old];
  unset($all[$old]);
});
echo $ok ? "OK : « $old » devient « $new ». Reconnecte-toi avec l'e-mail.\n" : "Compte « $old » introuvable dans data/accounts.php.\n";
