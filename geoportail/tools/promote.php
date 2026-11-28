<?php
// Usage (terminal Laragon) : php tools\promote.php identifiant [role]
// Donne le rôle (admin par défaut) à un compte créé depuis le site. Exécutable uniquement en ligne de commande.
if (PHP_SAPI !== 'cli') { http_response_code(403); exit; }

$login = strtolower(trim($argv[1] ?? ''));
$role  = $argv[2] ?? 'admin';
if ($login === '') exit("Usage : php tools\\promote.php identifiant [admin|chercheur|public]\n");
if (!in_array($role, ['admin', 'chercheur', 'public'], true)) exit("Rôle invalide.\n");

$file = __DIR__ . '/../data/accounts.php';
$fh = fopen($file, 'c+');
if (!$fh) exit("Impossible d'ouvrir data/accounts.php\n");
flock($fh, LOCK_EX);
$raw = stream_get_contents($fh);
$pos = strpos($raw, "\n");
$all = json_decode($pos === false ? '' : substr($raw, $pos + 1), true) ?: [];

if (!isset($all[$login])) {
  flock($fh, LOCK_UN); fclose($fh);
  exit("Compte « $login » introuvable. Comptes existants : " . (implode(', ', array_keys($all)) ?: 'aucun') . "\n");
}
$all[$login]['role'] = $role;
ftruncate($fh, 0); rewind($fh);
fwrite($fh, "<?php http_response_code(403); exit; ?>\n" . json_encode($all, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
fflush($fh); flock($fh, LOCK_UN); fclose($fh);
echo "OK : « $login » est maintenant $role. Déconnecte-toi puis reconnecte-toi.\n";
