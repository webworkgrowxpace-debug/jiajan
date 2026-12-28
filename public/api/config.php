<?php
declare(strict_types=1);

date_default_timezone_set('Asia/Kolkata');

/**
 * Loads server-only configuration from outside public_html (Hostinger) or local .env.
 * Never expose this file publicly (blocked by .htaccess).
 */
function jiajan_env(string $key, string $default = ''): string {
    static $loaded = false;
    static $vars = [];

    if (!$loaded) {
        $loaded = true;
        $candidates = [
            dirname(__DIR__, 2) . '/jiajan-config.env', // Recommended on Hostinger: outside public_html/
            dirname(__DIR__) . '/.env',                // Local fallback
        ];
        foreach ($candidates as $path) {
            if (!is_readable($path)) {
                continue;
            }
            $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
            if ($lines === false) {
                continue;
            }
            foreach ($lines as $line) {
                $line = trim($line);
                if ($line === '' || str_starts_with($line, '#') || !str_contains($line, '=')) {
                    continue;
                }
                [$k, $v] = explode('=', $line, 2);
                $k = trim($k);
                $v = trim($v);
                if ((str_starts_with($v, '"') && str_ends_with($v, '"')) || (str_starts_with($v, "'") && str_ends_with($v, "'"))) {
                    $v = substr($v, 1, -1);
                }
                $vars[$k] = $v;
            }
            break;
        }
    }

    if (array_key_exists($key, $vars)) {
        return $vars[$key];
    }
    $sys = getenv($key);
    return $sys !== false ? (string) $sys : $default;
}

function jiajan_is_https(): bool {
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
}

function jiajan_start_session(): void {
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    session_set_cookie_params([
        'lifetime' => 60 * 60 * 24 * 365, // 1 year — logout only when user clicks Sign out
        'path' => '/',
        'httponly' => true,
        'secure' => jiajan_is_https(),
        'samesite' => 'Lax',
    ]);
    session_start();
}

function jiajan_issue_persistent_login(PDO $pdo, array $userRow): void {
    jiajan_start_session();
    session_regenerate_id(true);
    $userId = (int) $userRow['id'];
    $_SESSION['user_id'] = $userId;
    $_SESSION['email'] = (string) ($userRow['email'] ?? '');
    $_SESSION['role'] = (string) ($userRow['role'] ?? 'customer');
    $_SESSION['version'] = (int) ($userRow['session_version'] ?? 0);

    $rawToken = bin2hex(random_bytes(32));
    $hash = hash('sha256', $rawToken);
    $expiresAt = gmdate('Y-m-d H:i:s', time() + (365 * 86400));
    try {
        $pdo->prepare('INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
            ->execute([$hash, $userId, $expiresAt]);
    } catch (Throwable) {
        // If user_sessions table is not yet migrated, PHP session still works.
    }
    setcookie('jiajan_auth', $rawToken, [
        'expires' => time() + (365 * 86400),
        'path' => '/',
        'httponly' => true,
        'secure' => jiajan_is_https(),
        'samesite' => 'Lax',
    ]);
}

function jiajan_clear_persistent_login(PDO $pdo): void {
    jiajan_start_session();
    $rawToken = (string) ($_COOKIE['jiajan_auth'] ?? '');
    if ($rawToken !== '') {
        try {
            $pdo->prepare('DELETE FROM user_sessions WHERE token_hash = ?')->execute([hash('sha256', $rawToken)]);
        } catch (Throwable) {
            // Ignore
        }
    }
    setcookie('jiajan_auth', '', [
        'expires' => time() - 42000,
        'path' => '/',
        'httponly' => true,
        'secure' => jiajan_is_https(),
        'samesite' => 'Lax',
    ]);
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $params = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000, $params['path'], $params['domain'], $params['secure'], $params['httponly']);
    }
    session_destroy();
}

function jiajan_current_user_row(PDO $pdo): ?array {
    jiajan_start_session();
    if (!empty($_SESSION['user_id'])) {
        $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
        $stmt->execute([(int) $_SESSION['user_id']]);
        $row = $stmt->fetch();
        // session_version goes up when an account changes hands, which signs out every older visit.
        if ($row && (int) ($_SESSION['version'] ?? 0) === (int) ($row['session_version'] ?? 0)) {
            $_SESSION['role'] = (string) $row['role'];
            return $row;
        }
        unset($_SESSION['user_id'], $_SESSION['email'], $_SESSION['role'], $_SESSION['version']);
    }

    // Restore session automatically from persistent DB-backed login token cookie
    $rawToken = (string) ($_COOKIE['jiajan_auth'] ?? '');
    if ($rawToken === '') {
        return null;
    }
    try {
        $stmt = $pdo->prepare(
            'SELECT u.* FROM user_sessions s JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() LIMIT 1'
        );
        $stmt->execute([hash('sha256', $rawToken)]);
        $row = $stmt->fetch();
        if ($row) {
            $_SESSION['user_id'] = (int) $row['id'];
            $_SESSION['email'] = (string) $row['email'];
            $_SESSION['role'] = (string) $row['role'];
            $_SESSION['version'] = (int) ($row['session_version'] ?? 0);
            return $row;
        }
    } catch (Throwable) {
        return null;
    }
    return null;
}

function jiajan_json(array $payload, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/** Answers the customer first, then does the slow rest (WhatsApp, email, courier) while nobody waits. */
function jiajan_json_then(array $payload, int $status, callable $after): never {
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
    ignore_user_abort(true);
    @set_time_limit(300);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    if (function_exists('litespeed_finish_request')) {
        echo $json;
        litespeed_finish_request();
    } elseif (function_exists('fastcgi_finish_request')) {
        echo $json;
        fastcgi_finish_request();
    } else {
        header('Connection: close');
        header('Content-Length: ' . strlen($json));
        echo $json;
        while (ob_get_level() > 0) {
            ob_end_flush();
        }
        flush();
    }
    jiajan_try($after);
    exit;
}

/** Runs a step that must never break the page, such as sending a message. */
function jiajan_try(callable $step): mixed {
    try {
        return $step();
    } catch (Throwable $e) {
        error_log('JiaJan: ' . $e->getMessage());
        return ['ok' => false, 'error' => $e->getMessage()];
    }
}

/** Last 10 digits of an Indian mobile number, without +91 or a leading 0. */
function jiajan_phone10(string $raw): string {
    $d = preg_replace('/\D+/', '', $raw) ?? '';
    if (strlen($d) === 12 && str_starts_with($d, '91')) {
        return substr($d, 2);
    }
    return strlen($d) === 11 && str_starts_with($d, '0') ? substr($d, 1) : $d;
}

/** State for a PIN code, or '' where one PIN area covers two states. Keep in step with src/lib/shipping.js. */
function jiajan_state_from_pin(string $pin): string {
    $three = ['160' => 'Chandigarh', '194' => 'Ladakh', '403' => 'Goa', '605' => '', '673' => 'Kerala', '737' => 'Sikkim', '744' => 'Andaman & Nicobar', '790' => 'Arunachal Pradesh', '791' => 'Arunachal Pradesh', '792' => 'Arunachal Pradesh', '793' => 'Meghalaya', '794' => 'Meghalaya', '795' => 'Manipur', '796' => 'Mizoram', '797' => 'Nagaland', '798' => 'Nagaland', '799' => 'Tripura', '396' => ''];
    $two = ['11' => 'Delhi', '12' => 'Haryana', '13' => 'Haryana', '14' => 'Punjab', '15' => 'Punjab', '17' => 'Himachal Pradesh', '18' => 'Jammu & Kashmir', '19' => 'Jammu & Kashmir', '20' => 'Uttar Pradesh', '21' => 'Uttar Pradesh', '22' => 'Uttar Pradesh', '23' => 'Uttar Pradesh', '27' => 'Uttar Pradesh', '28' => 'Uttar Pradesh', '30' => 'Rajasthan', '31' => 'Rajasthan', '32' => 'Rajasthan', '33' => 'Rajasthan', '34' => 'Rajasthan', '36' => 'Gujarat', '37' => 'Gujarat', '38' => 'Gujarat', '39' => 'Gujarat', '40' => 'Maharashtra', '41' => 'Maharashtra', '42' => 'Maharashtra', '43' => 'Maharashtra', '44' => 'Maharashtra', '45' => 'Madhya Pradesh', '46' => 'Madhya Pradesh', '47' => 'Madhya Pradesh', '48' => 'Madhya Pradesh', '49' => 'Chhattisgarh', '50' => 'Telangana', '51' => 'Andhra Pradesh', '52' => 'Andhra Pradesh', '53' => 'Andhra Pradesh', '56' => 'Karnataka', '57' => 'Karnataka', '58' => 'Karnataka', '59' => 'Karnataka', '60' => 'Tamil Nadu', '61' => 'Tamil Nadu', '62' => 'Tamil Nadu', '63' => 'Tamil Nadu', '64' => 'Tamil Nadu', '67' => 'Kerala', '68' => 'Kerala', '69' => 'Kerala', '70' => 'West Bengal', '71' => 'West Bengal', '72' => 'West Bengal', '73' => 'West Bengal', '74' => 'West Bengal', '75' => 'Odisha', '76' => 'Odisha', '77' => 'Odisha', '78' => 'Assam'];
    return $three[substr($pin, 0, 3)] ?? $two[substr($pin, 0, 2)] ?? '';
}

/** Database time as a full timestamp, so every phone shows the right time. */
function jiajan_iso(?string $dbTime): ?string {
    return $dbTime ? str_replace(' ', 'T', $dbTime) . '+05:30' : null;
}

/** JJ-20261223-7KQ2MX: about a billion numbers a day, without look-alikes such as 0/O and 1/I. */
function jiajan_new_order_number(): string {
    $letters = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    $tail = '';
    for ($i = 0; $i < 6; $i++) {
        $tail .= $letters[random_int(0, 31)];
    }
    return 'JJ-' . date('Ymd') . '-' . $tail;
}

function jiajan_read_json(): array {
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function jiajan_order_receipt_token(string $orderNumber): string {
    $secret = jiajan_env('RAZORPAY_KEY_SECRET')
        ?: jiajan_env('DB_PASS')
        ?: jiajan_env('WHATSAPP_VERIFY_TOKEN', 'jiajan_receipt_secret');
    return substr(hash_hmac('sha256', 'receipt:' . $orderNumber, $secret), 0, 24);
}

/** The hidden email of an account that was made with a mobile number only. */
function jiajan_phone_account_email(string $phone10): string {
    return "wa_{$phone10}@phone.jiajan.in";
}

function jiajan_is_admin_email(string $email): bool {
    $admin = strtolower(trim(jiajan_env('ADMIN_EMAIL')));
    return $admin !== '' && strtolower(trim($email)) === $admin;
}

function jiajan_require_admin(): array {
    require_once __DIR__ . '/db.php';
    $user = jiajan_current_user_row(jiajan_db());
    if (!$user || ($user['role'] ?? '') !== 'admin') {
        jiajan_json(['error' => 'Admin access required.'], 403);
    }
    return [
        'id' => (int) $user['id'],
        'email' => (string) ($user['email'] ?? ''),
        'role' => 'admin',
    ];
}
