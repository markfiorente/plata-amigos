-- Plata Amigos: esquema MySQL (utf8mb4). Importar una vez en phpMyAdmin.
CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(60) NOT NULL,
  pass_hash VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Una "billetera" = amistad entre dos personas. user_a < user_b siempre.
CREATE TABLE IF NOT EXISTS wallets (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_a INT UNSIGNED NOT NULL,
  user_b INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL,
  UNIQUE KEY uq_pair (user_a, user_b),
  FOREIGN KEY (user_a) REFERENCES users(id),
  FOREIGN KEY (user_b) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS invites (
  token CHAR(32) PRIMARY KEY,
  inviter_id INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL,
  used_by INT UNSIGNED NULL,
  FOREIGN KEY (inviter_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- kind: 'lent' = yo puse plata (presté / pagué por el otro, el otro me debe)
--       'repaid' = el otro me pagó (baja lo que me debe)
-- El que registra es siempre created_by. El saldo se calcula desde aqui.
CREATE TABLE IF NOT EXISTS movements (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  wallet_id INT UNSIGNED NOT NULL,
  created_by INT UNSIGNED NOT NULL,
  kind ENUM('lent','repaid') NOT NULL,
  amount BIGINT UNSIGNED NOT NULL,
  note VARCHAR(140) NOT NULL DEFAULT '',
  happened_on DATE NOT NULL,
  created_at DATETIME NOT NULL,
  edited_at DATETIME NULL,
  deleted_at DATETIME NULL,
  KEY idx_wallet (wallet_id, happened_on),
  FOREIGN KEY (wallet_id) REFERENCES wallets(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cada edicion o borrado guarda como estaba antes.
CREATE TABLE IF NOT EXISTS movement_history (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  movement_id INT UNSIGNED NOT NULL,
  kind ENUM('lent','repaid') NOT NULL,
  amount BIGINT UNSIGNED NOT NULL,
  note VARCHAR(140) NOT NULL,
  happened_on DATE NOT NULL,
  changed_at DATETIME NOT NULL,
  change_type ENUM('edit','delete') NOT NULL,
  KEY idx_mov (movement_id),
  FOREIGN KEY (movement_id) REFERENCES movements(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS login_attempts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ip VARCHAR(45) NOT NULL,
  attempted_at DATETIME NOT NULL,
  KEY idx_ip (ip, attempted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Avisos push (api.php también las crea solas la primera vez que se usan).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  endpoint_hash CHAR(64) NOT NULL UNIQUE,
  endpoint VARCHAR(1024) NOT NULL,
  p256dh VARCHAR(255) NOT NULL,
  auth VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL,
  KEY idx_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS app_settings (
  k VARCHAR(64) PRIMARY KEY, v TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
