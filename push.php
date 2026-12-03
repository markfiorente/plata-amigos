<?php
// Web Push (RFC 8030 + RFC 8291 aes128gcm + RFC 8292 VAPID) en PHP puro.
// Requiere las extensiones openssl y curl (vienen en Hostinger).
declare(strict_types=1);
if (!defined('PLATA')) { http_response_code(404); exit; }

function b64u(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function b64u_dec(string $s): string {
  $r = base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
  return $r === false ? '' : $r;
}

function push_ensure_tables(PDO $db): void {
  static $done = false;
  if ($done) return;
  $done = true;
  $db->exec("CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    endpoint_hash CHAR(64) NOT NULL UNIQUE,
    endpoint VARCHAR(1024) NOT NULL,
    p256dh VARCHAR(255) NOT NULL,
    auth VARCHAR(64) NOT NULL,
    created_at DATETIME NOT NULL,
    KEY idx_user (user_id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  $db->exec("CREATE TABLE IF NOT EXISTS app_settings (
    k VARCHAR(64) PRIMARY KEY, v TEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}

function ec_public_raw($key): string {
  $d = openssl_pkey_get_details($key);
  return "\x04" . str_pad($d['ec']['x'], 32, "\0", STR_PAD_LEFT) . str_pad($d['ec']['y'], 32, "\0", STR_PAD_LEFT);
}

function point_to_pem(string $point): string {
  $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $point;
  return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

/** Claves VAPID del servidor: se crean solas la primera vez y se guardan en la base. */
function push_vapid(PDO $db): array {
  push_ensure_tables($db);
  $read = function () use ($db) {
    $s = $db->prepare("SELECT v FROM app_settings WHERE k = 'vapid'");
    $s->execute();
    $r = $s->fetch();
    return $r ? json_decode($r['v'], true) : null;
  };
  $v = $read();
  if (!$v) {
    $k = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
    if (!$k) throw new RuntimeException('OpenSSL no pudo crear la clave VAPID.');
    openssl_pkey_export($k, $pem);
    $json = json_encode(['pub' => b64u(ec_public_raw($k)), 'pem' => $pem]);
    $db->prepare("INSERT IGNORE INTO app_settings (k, v) VALUES ('vapid', ?)")->execute([$json]);
    $v = $read();
  }
  return $v;
}

function der_to_raw(string $der): string {
  // ECDSA DER (SEQ { INT r, INT s }) -> r||s de 64 bytes
  $o = 2; if (ord($der[1]) & 0x80) $o += ord($der[1]) & 0x7f;
  $parts = [];
  for ($i = 0; $i < 2; $i++) {
    $len = ord($der[$o + 1]);
    $int = ltrim(substr($der, $o + 2, $len), "\0");
    $parts[] = str_pad($int, 32, "\0", STR_PAD_LEFT);
    $o += 2 + $len;
  }
  return $parts[0] . $parts[1];
}

function push_jwt(string $endpoint, array $vapid, string $sub): string {
  $p = parse_url($endpoint);
  $aud = $p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '');
  $h = b64u(json_encode(['typ' => 'JWT', 'alg' => 'ES256']));
  $c = b64u(json_encode(['aud' => $aud, 'exp' => time() + 12 * 3600, 'sub' => $sub]));
  if (!openssl_sign("$h.$c", $der, $vapid['pem'], OPENSSL_ALGO_SHA256)) throw new RuntimeException('No se pudo firmar el JWT.');
  return "$h.$c." . b64u(der_to_raw($der));
}

/** Cifra el mensaje para un navegador (RFC 8291). $asPem y $salt solo para pruebas. */
function push_encrypt(string $payload, string $uaPub, string $authSecret, ?string $asPem = null, ?string $salt = null): string {
  $asKey = $asPem ? openssl_pkey_get_private($asPem)
                  : openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
  $asPub = ec_public_raw($asKey);
  $peer = openssl_pkey_get_public(point_to_pem($uaPub));
  if (!$peer || !$asKey) throw new RuntimeException('Clave de suscripción inválida.');
  $secret = openssl_pkey_derive($peer, $asKey, 32);
  if ($secret === false) throw new RuntimeException('Falló el acuerdo de claves ECDH.');
  $salt = $salt ?? random_bytes(16);
  $prk = hash_hkdf('sha256', $secret, 32, "WebPush: info\0" . $uaPub . $asPub, $authSecret);
  $cek = hash_hkdf('sha256', $prk, 16, "Content-Encoding: aes128gcm\0", $salt);
  $nonce = hash_hkdf('sha256', $prk, 12, "Content-Encoding: nonce\0", $salt);
  $ct = openssl_encrypt($payload . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag, '', 16);
  if ($ct === false) throw new RuntimeException('Falló el cifrado AES-GCM.');
  return $salt . pack('N', 4096) . chr(65) . $asPub . $ct . $tag;
}

function push_post(string $endpoint, string $body, string $auth): array {
  $ch = curl_init($endpoint);
  curl_setopt_array($ch, [
    CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 8, CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_HTTPHEADER => [
      'Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm',
      'Content-Length: ' . strlen($body), 'TTL: 86400', 'Urgency: high', 'Authorization: ' . $auth,
    ],
  ]);
  $resp = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  $err = $resp === false ? curl_error($ch) : '';
  curl_close($ch);
  return [$status, $err, is_string($resp) ? substr($resp, 0, 200) : ''];
}

/** Guarda el resultado del último envío (lo muestra el Diagnóstico, incluso para avisos automáticos). */
function push_record(PDO $db, string $endpoint, int $status, string $detail): void {
  try {
    $json = json_encode(['at' => date('Y-m-d H:i:s'), 'host' => parse_url($endpoint, PHP_URL_HOST), 'status' => $status, 'detail' => mb_substr($detail, 0, 160)], JSON_UNESCAPED_UNICODE);
    $db->prepare("INSERT INTO app_settings (k, v) VALUES ('last_push', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)")->execute([$json]);
  } catch (Throwable $e) { error_log('plata-amigos push_record: ' . $e->getMessage()); }
}

/** Envía $payload a todos los dispositivos de un usuario. Devuelve un resultado por dispositivo. */
function push_send(PDO $db, int $userId, array $payload): array {
  push_ensure_tables($db);
  $vapid = push_vapid($db);
  $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
  $sub = 'https://' . preg_replace('/[^A-Za-z0-9.\-:]/', '', $host);
  $s = $db->prepare('SELECT * FROM push_subscriptions WHERE user_id = ?');
  $s->execute([$userId]);
  $json = json_encode($payload, JSON_UNESCAPED_UNICODE);
  $results = [];
  foreach ($s->fetchAll() as $row) {
    try {
      $body = push_encrypt($json, b64u_dec($row['p256dh']), b64u_dec($row['auth']));
      $jwt = push_jwt($row['endpoint'], $vapid, $sub);
      [$status, $err, $resp] = push_post($row['endpoint'], $body, 'vapid t=' . $jwt . ', k=' . $vapid['pub']);
    } catch (Throwable $e) { $status = 0; $err = $e->getMessage(); $resp = ''; }
    push_record($db, $row['endpoint'], $status, $err ?: $resp);
    if ($status === 404 || $status === 410) {
      $db->prepare('DELETE FROM push_subscriptions WHERE id = ?')->execute([$row['id']]);
    } elseif ($status < 200 || $status >= 300) {
      error_log("plata-amigos push: estado $status $err $resp");
    }
    $results[] = ['status' => $status, 'error' => $err ?: $resp];
  }
  return $results;
}
