<?php
// Plata Amigos - API JSON. Un solo endpoint: api.php?a=<accion>
declare(strict_types=1);
date_default_timezone_set('America/Bogota');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

$after = [];
function out($data, int $code = 200): void {
  global $after;
  http_response_code($code);
  $body = json_encode($data, JSON_UNESCAPED_UNICODE);
  if ($after) { header('Content-Length: ' . strlen($body)); header('Connection: close'); }
  echo $body;
  if ($after) {
    ignore_user_abort(true);
    if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
    elseif (function_exists('litespeed_finish_request')) litespeed_finish_request();
    else { @ob_end_flush(); @flush(); }
    foreach ($after as $fn) { try { $fn(); } catch (Throwable $e) { error_log('plata-amigos after: ' . $e->getMessage()); } }
  }
  exit;
}
function fail(string $msg, int $code = 400): void { out(['error' => $msg], $code); }

$cfgFile = __DIR__ . '/config.php';
if (!is_file($cfgFile)) fail('Falta config.php en el servidor.', 500);
$cfg = require $cfgFile;
define('PLATA', 1);
require __DIR__ . '/push.php';

try {
  $db = new PDO(
    "mysql:host={$cfg['db_host']};dbname={$cfg['db_name']};charset=utf8mb4",
    $cfg['db_user'], $cfg['db_pass'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
     PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
     PDO::ATTR_EMULATE_PREPARES => false]
  );
} catch (Throwable $e) {
  error_log('plata-amigos db: ' . $e->getMessage());
  // Con 'debug' => true en config.php se muestra el motivo real (quitar después de arreglar).
  fail('No se pudo conectar a la base de datos.' . (!empty($cfg['debug']) ? ' Detalle: ' . $e->getMessage() : ''), 500);
}

// Sesiones en una carpeta propia (el hosting compartido limpia la global).
$sessDir = __DIR__ . '/sessions';
if (!is_dir($sessDir)) {
  @mkdir($sessDir, 0700);
  @file_put_contents($sessDir . '/.htaccess', "Require all denied\n");
}
if (is_dir($sessDir) && is_writable($sessDir)) session_save_path($sessDir);
$life = 60 * 60 * 24 * 180;
ini_set('session.gc_maxlifetime', (string)$life);
session_set_cookie_params([
  'lifetime' => $life, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax',
  'secure' => !empty($_SERVER['HTTPS']),
]);
session_name('plata');
session_start();

$action = $_GET['a'] ?? '';
$isPost = $_SERVER['REQUEST_METHOD'] === 'POST';
if ($isPost && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'fetch') fail('Solicitud no válida.', 403);
$in = [];
if ($isPost) {
  $raw = file_get_contents('php://input');
  $in = $raw === '' ? [] : json_decode($raw, true);
  if (!is_array($in)) fail('JSON inválido.');
}

function now(): string { return date('Y-m-d H:i:s'); }
function me(): ?int { return isset($_SESSION['uid']) ? (int)$_SESSION['uid'] : null; }
function requireLogin(): int { $u = me(); if (!$u) fail('Debes iniciar sesión.', 401); return $u; }
function str($v, int $max): string { return mb_substr(trim((string)($v ?? '')), 0, $max); }

function userRow(PDO $db, int $id): ?array {
  $s = $db->prepare('SELECT id, username, name FROM users WHERE id = ?');
  $s->execute([$id]);
  $r = $s->fetch();
  return $r ? ['id' => (int)$r['id'], 'username' => $r['username'], 'name' => $r['name']] : null;
}

function acceptInvite(PDO $db, string $token, int $uid): int {
  $s = $db->prepare('SELECT * FROM invites WHERE token = ? AND used_by IS NULL FOR UPDATE');
  $s->execute([$token]);
  $inv = $s->fetch();
  if (!$inv) fail('Esta invitación no existe o ya fue usada.', 404);
  $other = (int)$inv['inviter_id'];
  if ($other === $uid) fail('No puedes aceptar tu propia invitación.');
  [$a, $b] = $uid < $other ? [$uid, $other] : [$other, $uid];
  $s = $db->prepare('SELECT id FROM wallets WHERE user_a = ? AND user_b = ?');
  $s->execute([$a, $b]);
  $w = $s->fetch();
  if ($w) { $wid = (int)$w['id']; }
  else {
    $db->prepare('INSERT INTO wallets (user_a, user_b, created_at) VALUES (?,?,?)')->execute([$a, $b, now()]);
    $wid = (int)$db->lastInsertId();
  }
  $db->prepare('UPDATE invites SET used_by = ? WHERE token = ?')->execute([$uid, $token]);
  return $wid;
}

function walletFor(PDO $db, int $wid, int $uid): array {
  $s = $db->prepare('SELECT * FROM wallets WHERE id = ? AND (user_a = ? OR user_b = ?)');
  $s->execute([$wid, $uid, $uid]);
  $w = $s->fetch();
  if (!$w) fail('Billetera no encontrada.', 404);
  return $w;
}

function balance(PDO $db, int $wid, int $uid): int {
  $s = $db->prepare("SELECT COALESCE(SUM(
      (CASE WHEN kind = 'lent' THEN amount ELSE -CAST(amount AS SIGNED) END)
      * (CASE WHEN created_by = ? THEN 1 ELSE -1 END)), 0) AS b
    FROM movements WHERE wallet_id = ? AND deleted_at IS NULL");
  $s->execute([$uid, $wid]);
  return (int)$s->fetch()['b'];
}

function readMovementInput(array $in): array {
  $kind = $in['kind'] ?? '';
  if (!in_array($kind, ['lent', 'repaid'], true)) fail('Tipo inválido.');
  $amount = $in['amount'] ?? null;
  if (!is_int($amount) && !(is_string($amount) && ctype_digit($amount))) fail('El monto debe ser un número entero.');
  $amount = (int)$amount;
  if ($amount < 1 || $amount > 1000000000000) fail('Monto fuera de rango.');
  $note = str($in['note'] ?? '', 140);
  $date = (string)($in['happened_on'] ?? date('Y-m-d'));
  $d = DateTime::createFromFormat('Y-m-d', $date);
  if (!$d || $d->format('Y-m-d') !== $date) fail('Fecha inválida.');
  if ($date > date('Y-m-d', strtotime('+1 day'))) fail('La fecha no puede ser futura.');
  return [$kind, $amount, $note, $date];
}

function movementOwned(PDO $db, int $id, int $uid): array {
  $s = $db->prepare('SELECT m.* FROM movements m JOIN wallets w ON w.id = m.wallet_id
    WHERE m.id = ? AND (w.user_a = ? OR w.user_b = ?)');
  $s->execute([$id, $uid, $uid]);
  $m = $s->fetch();
  if (!$m) fail('Movimiento no encontrado.', 404);
  if ((int)$m['created_by'] !== $uid) fail('Solo quien lo registró puede cambiarlo.', 403);
  if ($m['deleted_at'] !== null) fail('Este movimiento ya fue eliminado.', 409);
  return $m;
}

function saveHistory(PDO $db, array $m, string $type): void {
  $db->prepare('INSERT INTO movement_history (movement_id, kind, amount, note, happened_on, changed_at, change_type)
    VALUES (?,?,?,?,?,?,?)')->execute([$m['id'], $m['kind'], $m['amount'], $m['note'], $m['happened_on'], now(), $type]);
}


function copFmt(int $n): string { return '$' . number_format(abs($n), 0, ',', '.'); }

/** Avisa a la otra persona de la billetera (se ejecuta después de responder). */
function notifyMovement(PDO $db, int $wid, int $actorId, string $event, string $kind, int $amount, string $note): void {
  $s = $db->prepare('SELECT user_a, user_b FROM wallets WHERE id = ?');
  $s->execute([$wid]);
  $w = $s->fetch();
  if (!$w) return;
  $other = (int)$w['user_a'] === $actorId ? (int)$w['user_b'] : (int)$w['user_a'];
  $actor = userRow($db, $actorId);
  if (!$actor) return;
  $what = $kind === 'lent' ? 'puso ' . copFmt($amount) : 'dice que le pagaste ' . copFmt($amount);
  if ($note !== '') $what .= ' (' . $note . ')';
  $prefix = $event === 'edit' ? 'Editó: ' : ($event === 'delete' ? 'Eliminó: ' : '');
  $body = $prefix === '' ? ucfirst($what) : $prefix . $what;
  $bal = balance($db, $wid, $other);
  $body .= '. ' . ($bal > 0 ? 'Te debe ' . copFmt($bal) : ($bal < 0 ? 'Le debes ' . copFmt($bal) : 'Quedan al día'));
  push_send($db, $other, ['title' => $actor['name'], 'body' => $body . '.', 'url' => '#/w/' . $wid]);
}

try {
  switch ($action) {

    case 'me': {
      $uid = me();
      $count = (int)$db->query('SELECT COUNT(*) c FROM users')->fetch()['c'];
      out(['user' => $uid ? userRow($db, $uid) : null,
           'open_signup' => !$cfg['invite_only'] || $count === 0]);
    }

    case 'register': {
      if (!$isPost) fail('Método no permitido.', 405);
      $username = strtolower(str($in['username'] ?? '', 32));
      $name = str($in['name'] ?? '', 60);
      $pass = (string)($in['password'] ?? '');
      $token = str($in['invite'] ?? '', 32);
      if (!preg_match('/^[a-z0-9_.]{3,32}$/', $username)) fail('Usuario: 3 a 32 caracteres (letras, números, punto o guion bajo).');
      if ($name === '') fail('Escribe tu nombre.');
      if (strlen($pass) < 6) fail('La contraseña debe tener al menos 6 caracteres.');
      $db->beginTransaction();
      $count = (int)$db->query('SELECT COUNT(*) c FROM users FOR UPDATE')->fetch()['c'];
      if ($cfg['invite_only'] && $count > 0 && $token === '') { $db->rollBack(); fail('El registro es solo con invitación.', 403); }
      $s = $db->prepare('SELECT 1 FROM users WHERE username = ?');
      $s->execute([$username]);
      if ($s->fetch()) { $db->rollBack(); fail('Ese usuario ya existe.', 409); }
      $db->prepare('INSERT INTO users (username, name, pass_hash, created_at) VALUES (?,?,?,?)')
         ->execute([$username, $name, password_hash($pass, PASSWORD_DEFAULT), now()]);
      $uid = (int)$db->lastInsertId();
      $wid = null;
      if ($token !== '') $wid = acceptInvite($db, $token, $uid);
      $db->commit();
      session_regenerate_id(true);
      $_SESSION['uid'] = $uid;
      out(['user' => userRow($db, $uid), 'wallet_id' => $wid]);
    }

    case 'login': {
      if (!$isPost) fail('Método no permitido.', 405);
      $ip = substr($_SERVER['REMOTE_ADDR'] ?? '', 0, 45);
      $s = $db->prepare('SELECT COUNT(*) c FROM login_attempts WHERE ip = ? AND attempted_at > ?');
      $s->execute([$ip, date('Y-m-d H:i:s', time() - 900)]);
      if ((int)$s->fetch()['c'] >= 10) fail('Demasiados intentos. Espera unos minutos.', 429);
      $username = strtolower(str($in['username'] ?? '', 32));
      $s = $db->prepare('SELECT * FROM users WHERE username = ?');
      $s->execute([$username]);
      $u = $s->fetch();
      if (!$u || !password_verify((string)($in['password'] ?? ''), $u['pass_hash'])) {
        $db->prepare('INSERT INTO login_attempts (ip, attempted_at) VALUES (?,?)')->execute([$ip, now()]);
        $db->prepare('DELETE FROM login_attempts WHERE attempted_at < ?')->execute([date('Y-m-d H:i:s', time() - 86400)]);
        fail('Usuario o contraseña incorrectos.', 401);
      }
      session_regenerate_id(true);
      $_SESSION['uid'] = (int)$u['id'];
      $wid = null;
      $token = str($in['invite'] ?? '', 32);
      if ($token !== '') { $db->beginTransaction(); $wid = acceptInvite($db, $token, (int)$u['id']); $db->commit(); }
      out(['user' => userRow($db, (int)$u['id']), 'wallet_id' => $wid]);
    }

    case 'logout': {
      $_SESSION = [];
      session_destroy();
      out(['ok' => true]);
    }

    case 'wallets': {
      $uid = requireLogin();
      $s = $db->prepare('SELECT w.id, u.id AS friend_id, u.name AS friend_name
        FROM wallets w JOIN users u ON u.id = IF(w.user_a = ?, w.user_b, w.user_a)
        WHERE w.user_a = ? OR w.user_b = ? ORDER BY u.name');
      $s->execute([$uid, $uid, $uid]);
      $rows = [];
      foreach ($s->fetchAll() as $r) {
        $rows[] = ['id' => (int)$r['id'], 'friend_name' => $r['friend_name'],
                   'balance' => balance($db, (int)$r['id'], $uid)];
      }
      out(['wallets' => $rows]);
    }

    case 'invite_create': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      $token = bin2hex(random_bytes(16));
      $db->prepare('INSERT INTO invites (token, inviter_id, created_at) VALUES (?,?,?)')->execute([$token, $uid, now()]);
      out(['token' => $token]);
    }

    case 'invite_info': {
      $token = str($_GET['token'] ?? '', 32);
      $s = $db->prepare('SELECT u.name FROM invites i JOIN users u ON u.id = i.inviter_id WHERE i.token = ? AND i.used_by IS NULL');
      $s->execute([$token]);
      $r = $s->fetch();
      if (!$r) fail('Esta invitación no existe o ya fue usada.', 404);
      out(['inviter_name' => $r['name']]);
    }

    case 'invite_accept': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      $db->beginTransaction();
      $wid = acceptInvite($db, str($in['token'] ?? '', 32), $uid);
      $db->commit();
      out(['wallet_id' => $wid]);
    }

    case 'wallet': {
      $uid = requireLogin();
      $w = walletFor($db, (int)($_GET['id'] ?? 0), $uid);
      $friendId = (int)$w['user_a'] === $uid ? (int)$w['user_b'] : (int)$w['user_a'];
      $friend = userRow($db, $friendId);
      $s = $db->prepare('SELECT * FROM movements WHERE wallet_id = ? ORDER BY happened_on DESC, id DESC');
      $s->execute([(int)$w['id']]);
      $movs = $s->fetchAll();
      $ids = array_map(fn($m) => (int)$m['id'], $movs);
      $hist = [];
      if ($ids) {
        $in_ = implode(',', array_fill(0, count($ids), '?'));
        $h = $db->prepare("SELECT * FROM movement_history WHERE movement_id IN ($in_) ORDER BY id");
        $h->execute($ids);
        foreach ($h->fetchAll() as $r) {
          $hist[(int)$r['movement_id']][] = [
            'kind' => $r['kind'], 'amount' => (int)$r['amount'], 'note' => $r['note'],
            'happened_on' => $r['happened_on'], 'changed_at' => $r['changed_at'], 'change_type' => $r['change_type']];
        }
      }
      $list = array_map(fn($m) => [
        'id' => (int)$m['id'], 'mine' => (int)$m['created_by'] === $uid,
        'kind' => $m['kind'], 'amount' => (int)$m['amount'], 'note' => $m['note'],
        'happened_on' => $m['happened_on'], 'created_at' => $m['created_at'],
        'edited_at' => $m['edited_at'], 'deleted_at' => $m['deleted_at'],
        'history' => $hist[(int)$m['id']] ?? [],
      ], $movs);
      out(['id' => (int)$w['id'], 'friend' => $friend, 'balance' => balance($db, (int)$w['id'], $uid), 'movements' => $list]);
    }

    case 'push_key': {
      requireLogin();
      out(['key' => push_vapid($db)['pub']]);
    }

    case 'push_subscribe': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      $endpoint = (string)($in['endpoint'] ?? '');
      $p256dh = (string)($in['keys']['p256dh'] ?? '');
      $authK = (string)($in['keys']['auth'] ?? '');
      if (strpos($endpoint, 'https://') !== 0 || strlen($endpoint) > 1024) fail('Suscripción inválida.');
      if (strlen(b64u_dec($p256dh)) !== 65 || strlen(b64u_dec($authK)) !== 16) fail('Claves de suscripción inválidas.');
      push_ensure_tables($db);
      $db->prepare('INSERT INTO push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth, created_at) VALUES (?,?,?,?,?,?)
        ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), endpoint = VALUES(endpoint), p256dh = VALUES(p256dh), auth = VALUES(auth)')
         ->execute([$uid, hash('sha256', $endpoint), $endpoint, $p256dh, $authK, now()]);
      out(['ok' => true]);
    }

    case 'push_unsubscribe': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      push_ensure_tables($db);
      $db->prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ? AND user_id = ?')
         ->execute([hash('sha256', (string)($in['endpoint'] ?? '')), $uid]);
      out(['ok' => true]);
    }

    case 'push_diag': {
      $uid = requireLogin();
      $d = ['php' => PHP_VERSION, 'https' => !empty($_SERVER['HTTPS']),
            'openssl' => extension_loaded('openssl'), 'curl' => function_exists('curl_init'),
            'gcm' => extension_loaded('openssl') && in_array('aes-128-gcm', openssl_get_cipher_methods(), true),
            'ecdh' => function_exists('openssl_pkey_derive')];
      try { $d['vapid'] = strlen(b64u_dec(push_vapid($db)['pub'])) === 65 ? 'ok' : 'clave inválida'; }
      catch (Throwable $e) { $d['vapid'] = 'ERROR: ' . $e->getMessage(); }
      $d['reach'] = [];
      if ($d['curl']) foreach (['fcm.googleapis.com', 'web.push.apple.com', 'updates.push.services.mozilla.com'] as $h) {
        $ch = curl_init("https://$h/");
        curl_setopt_array($ch, [CURLOPT_NOBODY => true, CURLOPT_TIMEOUT => 5, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_RETURNTRANSFER => true]);
        curl_exec($ch);
        $d['reach'][$h] = curl_errno($ch) ? 'ERROR: ' . curl_error($ch) : (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
      }
      push_ensure_tables($db);
      $q = $db->prepare('SELECT endpoint FROM push_subscriptions WHERE user_id = ?');
      $q->execute([$uid]);
      $lp = $db->query("SELECT v FROM app_settings WHERE k = 'last_push'")->fetch();
      $d['last_push'] = $lp ? json_decode($lp['v'], true) : null;
      $d['now'] = date('Y-m-d H:i:s');
      $d['subs'] = array_map(fn($r) => parse_url($r['endpoint'], PHP_URL_HOST), $q->fetchAll());
      out($d);
    }

    case 'push_test': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      $res = push_send($db, $uid, ['title' => 'Plata Amigos', 'body' => 'Los avisos funcionan ✓ Cuentas claras, chocolate espeso.', 'url' => '#/']);
      if (!$res) fail('Este dispositivo no está suscrito. Activa los avisos primero.', 409);
      out(['results' => $res]);
    }

    case 'mov_add': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      $w = walletFor($db, (int)($in['wallet_id'] ?? 0), $uid);
      [$kind, $amount, $note, $date] = readMovementInput($in);
      $db->prepare('INSERT INTO movements (wallet_id, created_by, kind, amount, note, happened_on, created_at)
        VALUES (?,?,?,?,?,?,?)')->execute([(int)$w['id'], $uid, $kind, $amount, $note, $date, now()]);
      $newId = (int)$db->lastInsertId();
      $after[] = fn() => notifyMovement($db, (int)$w['id'], $uid, 'add', $kind, $amount, $note);
      out(['id' => $newId]);
    }

    case 'mov_edit': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      $m = movementOwned($db, (int)($in['id'] ?? 0), $uid);
      [$kind, $amount, $note, $date] = readMovementInput($in);
      if ($kind === $m['kind'] && $amount === (int)$m['amount'] && $note === $m['note'] && $date === $m['happened_on']) out(['ok' => true]);
      $db->beginTransaction();
      saveHistory($db, $m, 'edit');
      $db->prepare('UPDATE movements SET kind=?, amount=?, note=?, happened_on=?, edited_at=? WHERE id=?')
         ->execute([$kind, $amount, $note, $date, now(), (int)$m['id']]);
      $db->commit();
      $after[] = fn() => notifyMovement($db, (int)$m['wallet_id'], $uid, 'edit', $kind, $amount, $note);
      out(['ok' => true]);
    }

    case 'mov_delete': {
      if (!$isPost) fail('Método no permitido.', 405);
      $uid = requireLogin();
      $m = movementOwned($db, (int)($in['id'] ?? 0), $uid);
      $db->beginTransaction();
      saveHistory($db, $m, 'delete');
      $db->prepare('UPDATE movements SET deleted_at = ? WHERE id = ?')->execute([now(), (int)$m['id']]);
      $db->commit();
      $after[] = fn() => notifyMovement($db, (int)$m['wallet_id'], $uid, 'delete', (string)$m['kind'], (int)$m['amount'], (string)$m['note']);
      out(['ok' => true]);
    }

    default: fail('Acción desconocida.', 404);
  }
} catch (Throwable $e) {
  if ($db->inTransaction()) $db->rollBack();
  error_log('plata-amigos: ' . $e->getMessage());
  fail('Error del servidor.', 500);
}
