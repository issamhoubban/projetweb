<?php
// Usage (terminal Laragon) : php tools/make_user.php identifiant "Nom affiché" role
if (PHP_SAPI !== 'cli') { http_response_code(403); exit; }
[$s, $login, $name, $role] = $argv + [null, null, 'Utilisateur', 'public'];
if (!$login) exit("Usage : php tools/make_user.php identifiant \"Nom affiché\" role\n");
fwrite(STDERR, "Mot de passe (12 caractères minimum) : ");
$pw = trim(fgets(STDIN));
if (strlen($pw) < 12) exit("Mot de passe trop court.\n");
$h = password_hash($pw, PASSWORD_DEFAULT);
echo "\nAjoute cette ligne dans users.php :\n";
echo '  ' . var_export($login, true) . ' => ["hash" => ' . var_export($h, true) . ', "name" => ' . var_export($name, true) . ', "role" => ' . var_export($role, true) . "],\n";
