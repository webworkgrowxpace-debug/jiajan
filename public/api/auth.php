<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/whatsapp.php';

jiajan_start_session();

function load_user_addresses(PDO $pdo, array $row): array {
    $userId = (int) $row['id'];
    $stmt = $pdo->prepare('SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC');
    $stmt->execute([$userId]);
    $rows = $stmt->fetchAll();

    // Auto-migrate legacy single address stored on users table into user_addresses
    if (count($rows) === 0 && trim((string) ($row['town'] ?? '')) !== '' && preg_match('/^[1-9]\d{5}$/', (string) ($row['pin'] ?? ''))) {
        $ins = $pdo->prepare(
            'INSERT INTO user_addresses (user_id, label, full_name, phone, address, town, state, pin, is_default)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)'
        );
        $ins->execute([
            $userId,
            'Home',
            trim((string) ($row['full_name'] ?? '')) ?: 'Customer',
            (string) ($row['phone'] ?? ''),
            trim((string) ($row['address'] ?? '')) ?: (string) $row['town'],
            (string) $row['town'],
            jiajan_state_from_pin((string) $row['pin']) ?: 'Kerala',
            (string) $row['pin'],
        ]);
        $stmt->execute([$userId]);
        $rows = $stmt->fetchAll();
    }

    return array_map(fn($a) => [
        'id' => (int) $a['id'],
        'label' => (string) $a['label'],
        'fullName' => (string) $a['full_name'],
        'phone' => (string) $a['phone'],
        'address' => (string) $a['address'],
        'town' => (string) $a['town'],
        'state' => (string) ($a['state'] ?: 'Kerala'),
        'pin' => (string) $a['pin'],
        'isDefault' => (bool) $a['is_default'],
    ], $rows);
}

function sync_default_address_to_user(PDO $pdo, int $userId): void {
    $stmt = $pdo->prepare('SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC LIMIT 1');
    $stmt->execute([$userId]);
    $def = $stmt->fetch();
    if ($def) {
        if ((int) $def['is_default'] !== 1) {
            $pdo->prepare('UPDATE user_addresses SET is_default = 1 WHERE id = ?')->execute([(int) $def['id']]);
        }
    }
    // The account keeps its own name and number: a delivery address can be a friend's.
    $pdo->prepare('UPDATE users SET address = ?, town = ?, pin = ? WHERE id = ?')
        ->execute([$def['address'] ?? '', $def['town'] ?? '', $def['pin'] ?? '', $userId]);
    if ($def) {
        $pdo->prepare("UPDATE users SET phone = ? WHERE id = ? AND phone = ''")->execute([$def['phone'], $userId]);
    }
}

function public_user(PDO $pdo, array $row): array {
    $email = (string) $row['email'];
    $displayEmail = str_ends_with($email, '@phone.jiajan.in') ? '' : $email;
    return [
        'id' => (int) $row['id'],
        'email' => $displayEmail,
        'role' => (string) $row['role'],
        'fullName' => (string) $row['full_name'],
        'phone' => (string) $row['phone'],
        'phoneVerified' => !empty($row['phone_verified_at']),
        'address' => (string) ($row['address'] ?? ''),
        'town' => (string) $row['town'],
        'pin' => (string) $row['pin'],
        'addresses' => load_user_addresses($pdo, $row),
    ];
}

try {
    $pdo = jiajan_db();
    $method = $_SERVER['REQUEST_METHOD'];

    if ($method === 'GET') {
        $row = jiajan_current_user_row($pdo);
        if (!$row) {
            jiajan_json(['user' => null]);
        }
        jiajan_json(['user' => public_user($pdo, $row)]);
    }

    if ($method !== 'POST') {
        jiajan_json(['error' => 'Method not allowed'], 405);
    }

    $body = jiajan_read_json();
    $action = (string) ($body['action'] ?? '');

    if ($action === 'logout') {
        jiajan_clear_persistent_login($pdo);
        jiajan_json(['ok' => true, 'user' => null]);
    }

    if ($action === 'signup') {
        $email = strtolower(trim((string) ($body['email'] ?? '')));
        $password = (string) ($body['password'] ?? '');
        $fullName = trim((string) ($body['fullName'] ?? ''));
        $phone = jiajan_phone10((string) ($body['phone'] ?? ''));
        $town = trim((string) ($body['town'] ?? ''));
        $pin = trim((string) ($body['pin'] ?? ''));
        $address = trim((string) ($body['address'] ?? ''));

        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            jiajan_json(['error' => 'Please enter a valid email address.'], 400);
        }
        if (strlen($password) < 6) {
            jiajan_json(['error' => 'Password must be at least 6 characters.'], 400);
        }
        if (mb_strlen($fullName) < 2 || mb_strlen($fullName) > 120) {
            jiajan_json(['error' => 'Please enter your name (up to 120 letters).'], 400);
        }
        if ($phone !== '' && !preg_match('/^[6-9]\d{9}$/', $phone)) {
            jiajan_json(['error' => 'Please enter a valid 10-digit mobile number, or leave it empty.'], 400);
        }
        if (strlen($email) > 190 || mb_strlen($town) > 120 || mb_strlen($address) > 500) {
            jiajan_json(['error' => 'One of the details is too long. Please shorten it.'], 400);
        }
        if ($pin !== '' && !preg_match('/^[1-9]\d{5}$/', $pin)) {
            jiajan_json(['error' => 'PIN code must be 6 digits.'], 400);
        }

        $exists = $pdo->prepare('SELECT id FROM users WHERE email = ?');
        $exists->execute([$email]);
        if ($exists->fetch()) {
            jiajan_json(['error' => 'An account with this email already exists.'], 409);
        }

        // Signing up with ADMIN_EMAIL makes the owner's account. With ADMIN_PASSWORD set, only its holder can do that.
        $role = jiajan_is_admin_email($email) ? 'admin' : 'customer';
        $adminPassword = trim(jiajan_env('ADMIN_PASSWORD'));
        if ($role === 'admin' && $adminPassword !== '' && !hash_equals($adminPassword, $password)) {
            jiajan_json(['error' => 'This email is kept for the shop owner.'], 403);
        }

        $hash = password_hash($password, PASSWORD_DEFAULT);
        $stmt = $pdo->prepare(
            'INSERT INTO users (email, password_hash, role, full_name, phone, address, town, pin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        try {
            $stmt->execute([$email, $hash, $role, $fullName, $phone, $address, $town, $pin]);
        } catch (PDOException $e) {
            if ((int) ($e->errorInfo[1] ?? 0) === 1062) { // the button was tapped twice
                jiajan_json(['error' => 'An account with this email already exists.'], 409);
            }
            throw $e;
        }
        $id = (int) $pdo->lastInsertId();

        $row = $pdo->query("SELECT * FROM users WHERE id = {$id}")->fetch();
        jiajan_issue_persistent_login($pdo, $row);
        jiajan_json(['user' => public_user($pdo, $row)], 201);
    }

    if ($action === 'login') {
        $email = strtolower(trim((string) ($body['email'] ?? '')));
        $password = (string) ($body['password'] ?? '');

        $stmt = $pdo->prepare('SELECT * FROM users WHERE email = ?');
        $stmt->execute([$email]);
        $row = $stmt->fetch();

        if (!$row || !password_verify($password, (string) $row['password_hash'])) {
            jiajan_json(['error' => 'Incorrect email or password.'], 401);
        }

        jiajan_issue_persistent_login($pdo, $row);
        jiajan_json(['user' => public_user($pdo, $row)]);
    }

    if ($action === 'send-whatsapp-otp') {
        $phone = jiajan_phone10((string) ($body['phone'] ?? ''));
        if (!preg_match('/^[6-9]\d{9}$/', $phone)) {
            jiajan_json(['error' => 'Please enter a valid 10-digit WhatsApp mobile number.'], 400);
        }

        // Cleanup stale OTPs older than 1 day
        $pdo->exec('DELETE FROM whatsapp_otps WHERE created_at < (NOW() - INTERVAL 1 DAY)');

        // Rate limit: 30-second cooldown between OTP requests
        $coolStmt = $pdo->prepare('SELECT TIMESTAMPDIFF(SECOND, created_at, NOW()) AS elapsed FROM whatsapp_otps WHERE phone = ? ORDER BY id DESC LIMIT 1');
        $coolStmt->execute([$phone]);
        $last = $coolStmt->fetch();
        if ($last && (int) $last['elapsed'] < 30) {
            $wait = 30 - (int) $last['elapsed'];
            jiajan_json(['error' => "Please wait {$wait}s before requesting another OTP.", 'retryAfter' => $wait], 429);
        }

        // Rate limit: max 5 OTPs per hour per phone
        $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM whatsapp_otps WHERE phone = ? AND created_at > (NOW() - INTERVAL 1 HOUR)');
        $cntStmt->execute([$phone]);
        if ((int) $cntStmt->fetchColumn() >= 5) {
            jiajan_json(['error' => 'Too many OTP requests for this number. Please try again in an hour.'], 429);
        }

        $otp = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $otpHash = password_hash($otp, PASSWORD_DEFAULT);

        $waRes = whatsapp_send_login_otp($phone, $otp);
        if (empty($waRes['ok'])) {
            $status = !empty($waRes['unconfigured']) ? 503 : 502;
            $msg = !empty($waRes['unconfigured'])
                ? 'WhatsApp OTP is not configured yet. Please sign in with Email & Password.'
                : ($waRes['error'] ?? 'Could not send OTP on WhatsApp right now.');
            jiajan_json(['error' => $msg, 'unconfigured' => !empty($waRes['unconfigured'])], $status);
        }

        $ins = $pdo->prepare(
            'INSERT INTO whatsapp_otps (phone, otp_hash, attempts, expires_at) VALUES (?, ?, 0, DATE_ADD(NOW(), INTERVAL 5 MINUTE))'
        );
        $ins->execute([$phone, $otpHash]);

        $userCheck = $pdo->prepare('SELECT id FROM users WHERE (phone = ? AND phone_verified_at IS NOT NULL) OR email = ? LIMIT 1');
        $userCheck->execute([$phone, jiajan_phone_account_email($phone)]);
        $isExistingUser = (bool) $userCheck->fetch();

        jiajan_json([
            'ok' => true,
            'phone' => $phone,
            'isExistingUser' => $isExistingUser,
            'cooldownSeconds' => 30,
            'expiresInSeconds' => 300,
        ]);
    }

    if ($action === 'verify-whatsapp-otp') {
        $phone = jiajan_phone10((string) ($body['phone'] ?? ''));
        $otp = preg_replace('/\D+/', '', (string) ($body['otp'] ?? ''));
        $fullName = trim((string) ($body['fullName'] ?? ''));

        if (!preg_match('/^[6-9]\d{9}$/', $phone) || strlen($otp) !== 6) {
            jiajan_json(['error' => 'Enter a valid 10-digit mobile number and 6-digit OTP.'], 400);
        }

        $stmt = $pdo->prepare('SELECT * FROM whatsapp_otps WHERE phone = ? AND expires_at > NOW() ORDER BY id DESC LIMIT 1');
        $stmt->execute([$phone]);
        $record = $stmt->fetch();

        if (!$record) {
            jiajan_json(['error' => 'OTP expired or not found. Please request a new OTP.'], 400);
        }

        if ((int) $record['attempts'] >= 5) {
            $pdo->prepare('DELETE FROM whatsapp_otps WHERE phone = ?')->execute([$phone]);
            jiajan_json(['error' => 'Too many incorrect attempts. Please request a new OTP.'], 429);
        }

        if (!password_verify($otp, (string) $record['otp_hash'])) {
            $pdo->prepare('UPDATE whatsapp_otps SET attempts = attempts + 1 WHERE id = ?')->execute([(int) $record['id']]);
            jiajan_json(['error' => 'Incorrect OTP. Please check WhatsApp and try again.'], 401);
        }

        // Single-use OTP: delete all OTP rows for this phone immediately
        $pdo->prepare('DELETE FROM whatsapp_otps WHERE phone = ?')->execute([$phone]);

        // The code proves who holds this number. Accounts that only typed it in are never opened with it.
        $byId = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $find = $pdo->prepare('SELECT * FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL ORDER BY id LIMIT 1');
        $find->execute([$phone]);
        $userRow = $find->fetch() ?: null;
        $me = jiajan_current_user_row($pdo);

        if ($me) {
            // Signed in already: this adds the number to the open account.
            if ($userRow && (int) $userRow['id'] !== (int) $me['id']) {
                jiajan_json(['error' => 'This number already has its own account. Sign out, then sign in with WhatsApp to open it.'], 409);
            }
            $pdo->prepare('UPDATE users SET phone = ?, phone_verified_at = NOW() WHERE id = ?')->execute([$phone, (int) $me['id']]);
            $byId->execute([(int) $me['id']]);
            jiajan_json(['user' => public_user($pdo, $byId->fetch())]);
        }

        if (!$userRow) {
            $email = jiajan_phone_account_email($phone);
            $newHash = password_hash(bin2hex(random_bytes(24)), PASSWORD_DEFAULT);
            $find = $pdo->prepare('SELECT * FROM users WHERE email = ?');
            $find->execute([$email]);
            $userRow = $find->fetch() ?: null;
            if ($userRow) {
                // Made at checkout with this number but never proven. From now on only the holder of the number gets in.
                $pdo->prepare('UPDATE users SET phone = ?, phone_verified_at = NOW(), password_hash = ?, session_version = session_version + 1 WHERE id = ?')
                    ->execute([$phone, $newHash, (int) $userRow['id']]);
                $pdo->prepare('DELETE FROM user_sessions WHERE user_id = ?')->execute([(int) $userRow['id']]);
                $userId = (int) $userRow['id'];
            } else {
                $safeName = mb_strlen($fullName) >= 2 ? mb_substr($fullName, 0, 120) : ('JiaJan Customer ' . substr($phone, -4));
                $pdo->prepare('INSERT INTO users (email, password_hash, role, full_name, phone, phone_verified_at) VALUES (?, ?, ?, ?, ?, NOW())')
                    ->execute([$email, $newHash, 'customer', $safeName, $phone]);
                $userId = (int) $pdo->lastInsertId();
            }
            $byId->execute([$userId]);
            $userRow = $byId->fetch();
        }
        if (mb_strlen($fullName) >= 2 && (trim((string) $userRow['full_name']) === '' || str_starts_with((string) $userRow['full_name'], 'JiaJan Customer '))) {
            $userRow['full_name'] = mb_substr($fullName, 0, 120);
            $pdo->prepare('UPDATE users SET full_name = ? WHERE id = ?')->execute([$userRow['full_name'], (int) $userRow['id']]);
        }

        jiajan_issue_persistent_login($pdo, $userRow);
        jiajan_json(['user' => public_user($pdo, $userRow)]);
    }

    if ($action === 'save-address') {
        $me = jiajan_current_user_row($pdo);
        if (!$me) {
            jiajan_json(['error' => 'Please sign in first.'], 401);
        }
        $userId = (int) $me['id'];
        $addrId = !empty($body['id']) ? (int) $body['id'] : null;
        $label = trim((string) ($body['label'] ?? 'Home')) ?: 'Home';
        $fullName = trim((string) ($body['fullName'] ?? ''));
        $phone = jiajan_phone10((string) ($body['phone'] ?? ''));
        $address = trim((string) ($body['address'] ?? ''));
        $town = trim((string) ($body['town'] ?? ''));
        $pin = trim((string) ($body['pin'] ?? ''));
        $state = trim((string) ($body['state'] ?? ''));
        if ($state === '' || $state === 'Kerala') {
            $state = jiajan_state_from_pin($pin) ?: ($state ?: 'Kerala');
        }
        $isDefault = !empty($body['isDefault']);

        if (mb_strlen($fullName) < 2) {
            jiajan_json(['error' => 'Enter recipient full name.'], 400);
        }
        if (mb_strlen($label) > 40 || mb_strlen($fullName) > 120 || mb_strlen($address) > 500 || mb_strlen($town) > 120 || mb_strlen($state) > 80) {
            jiajan_json(['error' => 'One of the details is too long. Please shorten it.'], 400);
        }
        if (!preg_match('/^[6-9]\d{9}$/', $phone)) {
            jiajan_json(['error' => 'Enter a valid 10-digit mobile number.'], 400);
        }
        if (mb_strlen($address) < 5) {
            jiajan_json(['error' => 'Enter house / street address.'], 400);
        }
        if (mb_strlen($town) < 2) {
            jiajan_json(['error' => 'Enter town or city.'], 400);
        }
        if (!preg_match('/^[1-9]\d{5}$/', $pin)) {
            jiajan_json(['error' => 'Enter a valid 6-digit PIN code.'], 400);
        }

        $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM user_addresses WHERE user_id = ?');
        $cntStmt->execute([$userId]);
        $existingCount = (int) $cntStmt->fetchColumn();
        if ($existingCount === 0) {
            $isDefault = true;
        }

        if ($isDefault) {
            $pdo->prepare('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?')->execute([$userId]);
        }

        if ($addrId) {
            $upd = $pdo->prepare(
                'UPDATE user_addresses
                 SET label = ?, full_name = ?, phone = ?, address = ?, town = ?, state = ?, pin = ?, is_default = IF(? = 1, 1, is_default)
                 WHERE id = ? AND user_id = ?'
            );
            $upd->execute([$label, $fullName, $phone, $address, $town, $state, $pin, $isDefault ? 1 : 0, $addrId, $userId]);
        } else {
            $ins = $pdo->prepare(
                'INSERT INTO user_addresses (user_id, label, full_name, phone, address, town, state, pin, is_default)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $ins->execute([$userId, $label, $fullName, $phone, $address, $town, $state, $pin, $isDefault ? 1 : 0]);
        }

        sync_default_address_to_user($pdo, $userId);
        $uStmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $uStmt->execute([$userId]);
        jiajan_json(['user' => public_user($pdo, $uStmt->fetch())]);
    }

    if ($action === 'delete-address') {
        $me = jiajan_current_user_row($pdo);
        if (!$me) {
            jiajan_json(['error' => 'Please sign in first.'], 401);
        }
        $userId = (int) $me['id'];
        $addrId = (int) ($body['id'] ?? 0);
        $pdo->prepare('DELETE FROM user_addresses WHERE id = ? AND user_id = ?')->execute([$addrId, $userId]);
        sync_default_address_to_user($pdo, $userId);
        $uStmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $uStmt->execute([$userId]);
        jiajan_json(['user' => public_user($pdo, $uStmt->fetch())]);
    }

    if ($action === 'set-default-address') {
        $me = jiajan_current_user_row($pdo);
        if (!$me) {
            jiajan_json(['error' => 'Please sign in first.'], 401);
        }
        $userId = (int) $me['id'];
        $addrId = (int) ($body['id'] ?? 0);
        $pdo->prepare('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?')->execute([$userId]);
        $pdo->prepare('UPDATE user_addresses SET is_default = 1 WHERE id = ? AND user_id = ?')->execute([$addrId, $userId]);
        sync_default_address_to_user($pdo, $userId);
        $uStmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $uStmt->execute([$userId]);
        jiajan_json(['user' => public_user($pdo, $uStmt->fetch())]);
    }

    if ($action === 'profile') {
        $me = jiajan_current_user_row($pdo);
        if (!$me) {
            jiajan_json(['error' => 'Please sign in first.'], 401);
        }
        $fullName = trim((string) ($body['fullName'] ?? ''));
        $phone = jiajan_phone10((string) ($body['phone'] ?? ''));
        $address = trim((string) ($body['address'] ?? ''));
        $town = trim((string) ($body['town'] ?? ''));
        $pin = trim((string) ($body['pin'] ?? ''));

        if (strlen($fullName) < 2) {
            jiajan_json(['error' => 'Enter your name.'], 400);
        }
        if (!empty($me['phone_verified_at']) && $phone !== (string) $me['phone']) {
            jiajan_json(['error' => 'To change your number, please confirm the new one with a WhatsApp code.'], 400);
        }
        if ($pin !== '' && !preg_match('/^[1-9]\d{5}$/', $pin)) {
            jiajan_json(['error' => 'Enter a valid 6-digit PIN code.'], 400);
        }

        $id = (int) $me['id'];
        $stmt = $pdo->prepare(
            'UPDATE users SET full_name = ?, phone = ?, address = ?, town = ?, pin = ? WHERE id = ?'
        );
        $stmt->execute([$fullName, $phone, $address, $town, $pin, $id]);

        $stmt2 = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $stmt2->execute([$id]);
        jiajan_json(['user' => public_user($pdo, $stmt2->fetch())]);
    }

    jiajan_json(['error' => 'Unknown action.'], 400);
} catch (Throwable $e) {
    error_log('JiaJan account: ' . $e->getMessage());
    jiajan_json(['error' => 'That did not work on our side. Please try again.'], 500);
}
