<?php
// Session et fonctions d'authentification, à inclure en tête de chaque page protégée.
const SESSION_TTL = 1800;   // déconnexion après 30 min d'inactivité
const MAX_TRIES   = 5;      // tentatives avant blocage
const LOCK_SECS   = 300;    // durée du blocage (5 min)

session_name('geoportail');
session_set_cookie_params([
  'lifetime' => 0, 'path' => '/', 'httponly' => true,
  'samesite' => 'Lax', 'secure' => !empty($_SERVER['HTTPS']),
]);
session_start();

if (isset($_SESSION['user']) && time() - ($_SESSION['last'] ?? 0) > SESSION_TTL) {
  $_SESSION = [];
  session_destroy();
  session_start();
}
if (isset($_SESSION['user'])) $_SESSION['last'] = time();

const REGISTRATION_OPEN = true;   // false : ferme la création de comptes
const REGISTER_CODE     = '';     // code d'invitation à fournir à l'inscription ('' = aucun)
const DATA_FILE         = __DIR__ . '/data/accounts.php';
const RESET_FILE        = __DIR__ . '/data/resets.php';

// Comptes de users.php (prioritaires) + comptes créés depuis le site
function users(): array { return (require __DIR__ . '/users.php') + stored_accounts(); }

function parse_accounts(string $raw): array {
  $pos = strpos($raw, "\n");
  $a = json_decode($pos === false ? '' : substr($raw, $pos + 1), true);
  return is_array($a) ? $a : [];
}
function stored_accounts(): array {
  return is_file(DATA_FILE) ? parse_accounts((string) file_get_contents(DATA_FILE)) : [];
}
// Ajoute un compte de façon atomique ; false si l'identifiant existe déjà
function add_account(string $login, array $acc): bool {
  $fh = fopen(DATA_FILE, 'c+');
  if (!$fh) return false;
  flock($fh, LOCK_EX);
  $all = parse_accounts((string) stream_get_contents($fh));
  $c = canonical_email($login);
  $dup = false;
  foreach (array_merge(array_keys($all), array_keys(require __DIR__ . '/users.php')) as $k) {
    if ($k === $login || canonical_email((string) $k) === $c) { $dup = true; break; }
  }
  if ($dup) {
    flock($fh, LOCK_UN); fclose($fh); return false;
  }
  $all[$login] = $acc;
  ftruncate($fh, 0); rewind($fh);
  fwrite($fh, "<?php http_response_code(403); exit; ?>\n" . json_encode($all, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
  fflush($fh); flock($fh, LOCK_UN); fclose($fh);
  return true;
}

function current_user(): ?array {
  if (empty($_SESSION['user'])) return null;
  $acc = users()[$_SESSION['user']] ?? null;
  if (!$acc) { $_SESSION = []; return null; }   // compte supprimé
  return [
    'login' => $_SESSION['user'], 'name' => $acc['name'], 'role' => $acc['role'],
    'premium_until' => $acc['premium_until'] ?? null, 'request' => $acc['request'] ?? null,
  ];
}

// Admin = toujours ; sinon abonnement Premium non expiré
function has_premium(array $u): bool {
  if ($u['role'] === 'admin') return true;
  return !empty($u['premium_until']) && strtotime($u['premium_until']) > time();
}

// Modifie un fichier JSON « gardé » de façon atomique. $fn reçoit le tableau par référence ; false = ne rien écrire.
function mutate_file(string $file, callable $fn): bool {
  $fh = fopen($file, 'c+');
  if (!$fh) return false;
  flock($fh, LOCK_EX);
  $all = parse_accounts((string) stream_get_contents($fh));
  $ok = $fn($all) !== false;
  if ($ok) {
    ftruncate($fh, 0); rewind($fh);
    fwrite($fh, "<?php http_response_code(403); exit; ?>\n" . json_encode($all, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
    fflush($fh);
  }
  flock($fh, LOCK_UN); fclose($fh);
  return $ok;
}
// Modifie les comptes créés depuis le site.
function mutate_accounts(callable $fn): bool { return mutate_file(DATA_FILE, $fn); }

// ---- E-mail : l'adresse sert d'identifiant unique ----
function normalize_email(string $e): string { return strtolower(trim($e)); }
function valid_email(string $e): bool { return strlen($e) <= 254 && filter_var($e, FILTER_VALIDATE_EMAIL) !== false; }
// Forme canonique : pour Gmail, les points et le suffixe +xxx ne créent pas une autre adresse
function canonical_email(string $e): string {
  $e = normalize_email($e);
  if (strpos($e, '@') === false) return $e;
  [$local, $domain] = explode('@', $e, 2);
  if ($domain === 'googlemail.com') $domain = 'gmail.com';
  if ($domain === 'gmail.com') $local = str_replace('.', '', explode('+', $local, 2)[0]);
  return $local . '@' . $domain;
}
function email_taken(string $email): bool {
  $c = canonical_email($email);
  foreach (users() as $key => $_) {
    if ($key === $email || canonical_email((string) $key) === $c) return true;
  }
  return false;
}

function require_login(bool $api = false): array {
  $u = current_user();
  if ($u) return $u;
  if ($api) {
    http_response_code(401);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'Authentification requise'], JSON_UNESCAPED_UNICODE);
    exit;
  }
  header('Location: login.php');
  exit;
}

function csrf_token(): string {
  if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
  return $_SESSION['csrf'];
}
function csrf_ok(): bool {
  return isset($_POST['csrf'], $_SESSION['csrf']) && hash_equals($_SESSION['csrf'], $_POST['csrf']);
}
function e(string $s): string { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
