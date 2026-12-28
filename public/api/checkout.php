<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

jiajan_start_session();

/**
 * Online Checkout API (Razorpay Prepaid + Cash on Delivery)
 * - Recomputes authoritative item prices, weights, and Shiprocket shipping fee server-side.
 * - Verifies Razorpay HMAC-SHA256 payment signatures server-side.
 * - Sends the owner's WhatsApp ("Ready to Pick Up" button) and the customer's messages after the customer has their answer.
 */

function razorpay_create_order(int $amountPaise, string $receipt, array $notes = []): array {
    $keyId = trim(jiajan_env('RAZORPAY_KEY_ID'));
    $keySecret = trim(jiajan_env('RAZORPAY_KEY_SECRET'));
    if ($keyId === '' || $keySecret === '') {
        throw new RuntimeException('RAZORPAY_NOT_CONFIGURED');
    }

    $ch = curl_init('https://api.razorpay.com/v1/orders');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_USERPWD => $keyId . ':' . $keySecret,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json'],
        CURLOPT_POSTFIELDS => json_encode([
            'amount' => $amountPaise,
            'currency' => 'INR',
            'receipt' => $receipt,
            'notes' => $notes,
        ]),
        CURLOPT_TIMEOUT => 10,
        CURLOPT_CONNECTTIMEOUT => 5,
    ]);
    $raw = curl_exec($ch);
    $err = curl_error($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($raw === false) {
        throw new RuntimeException('Could not reach Razorpay: ' . $err);
    }
    $data = json_decode($raw, true);
    if ($status < 200 || $status >= 300 || empty($data['id'])) {
        $msg = (string) ($data['error']['description'] ?? 'Razorpay order creation failed.');
        throw new RuntimeException($msg);
    }
    return ['order' => $data, 'keyId' => $keyId];
}

function validate_customer_details(array $body): array {
    $text = fn(string $key) => trim((string) (is_scalar($body[$key] ?? '') ? ($body[$key] ?? '') : ''));
    $name = $text('name');
    $phone = jiajan_phone10($text('phone'));
    $email = strtolower($text('email'));
    $address = $text('address');
    $town = $text('town');
    $pin = $text('pin');
    $state = $text('state');
    // "Kerala" is only the form's starting value; a PIN from elsewhere knows better.
    if ($state === '' || $state === 'Kerala') {
        $state = jiajan_state_from_pin($pin) ?: ($state ?: 'Kerala');
    }
    $gift = $text('gift');
    $note = $text('note');

    if (mb_strlen($name) < 2) {
        jiajan_json(['error' => 'Please enter your full name.'], 400);
    }
    if (!preg_match('/^[6-9]\d{9}$/', $phone)) {
        jiajan_json(['error' => 'Please enter a valid 10-digit mobile number for courier updates.'], 400);
    }
    if (mb_strlen($address) < 5) {
        jiajan_json(['error' => 'Please enter your house/street delivery address.'], 400);
    }
    if (mb_strlen($town) < 2) {
        jiajan_json(['error' => 'Please enter your town or city.'], 400);
    }
    if (!preg_match('/^[1-9]\d{5}$/', $pin)) {
        jiajan_json(['error' => 'Please enter a valid 6-digit PIN code.'], 400);
    }
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        jiajan_json(['error' => 'Please enter a valid email address.'], 400);
    }
    $limits = ['name' => [$name, 120], 'email' => [$email, 190], 'address' => [$address, 500], 'town' => [$town, 120], 'state' => [$state, 80], 'gift tag' => [$gift, 160], 'delivery note' => [$note, 500]];
    foreach ($limits as $label => [$value, $max]) {
        if (mb_strlen($value) > $max) {
            jiajan_json(['error' => "Your {$label} is too long. Please keep it under {$max} letters."], 400);
        }
    }

    return compact('name', 'phone', 'email', 'address', 'town', 'state', 'pin', 'gift', 'note');
}

/** "Register & save" at checkout: checks everything first. The account itself is made together with the order. */
function new_account_details(PDO $pdo, array $body, array $cust): ?array {
    if (empty($body['createAccount'])) {
        return null;
    }
    $password = (string) ($body['accountPassword'] ?? '');
    if ($password !== '' && strlen($password) < 6) {
        jiajan_json(['error' => 'Password must be at least 6 characters.'], 400);
    }
    $email = $cust['email'] !== '' ? $cust['email'] : jiajan_phone_account_email($cust['phone']);
    if (jiajan_is_admin_email($email)) {
        jiajan_json(['error' => 'This email is kept for the shop owner. Please use another email or continue as guest.'], 409);
    }
    $chk = $pdo->prepare('SELECT 1 FROM users WHERE email = ? OR (phone = ? AND phone_verified_at IS NOT NULL) LIMIT 1');
    $chk->execute([$email, $cust['phone']]);
    if ($chk->fetchColumn()) {
        jiajan_json(['error' => 'You already have an account with this email or mobile number. Please sign in, or choose "Continue as guest".'], 409);
    }
    return ['email' => $email, 'hash' => password_hash($password !== '' ? $password : bin2hex(random_bytes(24)), PASSWORD_DEFAULT)];
}

function create_account(PDO $pdo, array $account, array $cust): int {
    $pdo->prepare('INSERT INTO users (email, password_hash, role, full_name, phone, address, town, pin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$account['email'], $account['hash'], 'customer', $cust['name'], $cust['phone'], $cust['address'], $cust['town'], $cust['pin']]);
    $id = (int) $pdo->lastInsertId();
    $pdo->prepare(
        "INSERT INTO user_addresses (user_id, label, full_name, phone, address, town, state, pin, is_default) VALUES (?, 'Home', ?, ?, ?, ?, ?, ?, 1)"
    )->execute([$id, $cust['name'], $cust['phone'], $cust['address'], $cust['town'], $cust['state'], $cust['pin']]);
    return $id;
}

function find_order_by_request(PDO $pdo, string $requestId): ?array {
    if ($requestId === '') {
        return null;
    }
    $stmt = $pdo->prepare('SELECT * FROM orders WHERE request_id = ? LIMIT 1');
    $stmt->execute([$requestId]);
    return $stmt->fetch() ?: null;
}

/**
 * Saves the order, and the new account if one was asked for, in one go: both or neither.
 * Returns [order row, true when it is new]. A second tap on "Order" gets the first order back.
 */
function save_order(PDO $pdo, array $order, ?array $account, array $cust): array {
    for ($try = 1; ; $try++) {
        $pdo->beginTransaction();
        try {
            if ($account) {
                $order['user_id'] = create_account($pdo, $account, $cust);
            }
            $columns = array_keys($order);
            $pdo->prepare('INSERT INTO orders (' . implode(', ', $columns) . ') VALUES (' . implode(', ', array_fill(0, count($columns), '?')) . ')')
                ->execute(array_values($order));
            $id = (int) $pdo->lastInsertId();
            $pdo->commit();
            return [jiajan_order_by_id($pdo, $id), true];
        } catch (PDOException $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            $code = (int) ($e->errorInfo[1] ?? 0);
            $key = preg_match("/for key '([^']+)'$/", $e->getMessage(), $m) ? $m[1] : '';
            if ($code === 1062 && ($first = find_order_by_request($pdo, (string) $order['request_id']))) {
                return [$first, false];
            }
            if ($code === 1062 && str_contains($key, 'email')) {
                jiajan_json(['error' => 'You already have an account with this email or mobile number. Please sign in, or choose "Continue as guest".'], 409);
            }
            if ($try >= 5 || !in_array($code, [1062, 1205, 1213], true)) {
                throw $e;
            }
            if ($code === 1062) {
                $order['order_number'] = jiajan_new_order_number();
            }
        }
    }
}

function payment_start_reply(array $order, bool $registered = false): array {
    return [
        'ok' => true,
        'orderNumber' => $order['order_number'],
        'razorpayOrderId' => $order['razorpay_order_id'],
        'amountPaise' => (int) $order['grand_total'] * 100,
        'currency' => 'INR',
        'keyId' => trim(jiajan_env('RAZORPAY_KEY_ID')),
        'subtotal' => (int) $order['subtotal'],
        'shippingFee' => (int) $order['shipping_fee'],
        'grandTotal' => (int) $order['grand_total'],
        'courierName' => $order['courier_name'],
        'etd' => $order['estimated_etd'],
        'registered' => $registered,
    ];
}

/** The same request came again, for example after a lost connection or a double tap. */
function reply_with_first_order(PDO $pdo, array $order): never {
    if ($order['status'] === 'cancelled') {
        jiajan_json(['error' => 'This order was cancelled. Please order again.', 'startAgain' => true], 409);
    }
    if ($order['payment_mode'] === 'prepaid' && $order['payment_status'] !== 'paid') {
        jiajan_json(payment_start_reply($order));
    }
    jiajan_json_then(['ok' => true, 'alreadyDone' => true, 'order' => jiajan_order_out($order)], 200, fn() => jiajan_after_reply($pdo));
}

try {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        jiajan_json(['error' => 'Method not allowed'], 405);
    }

    $pdo = jiajan_db();
    $body = jiajan_read_json();
    $action = (string) ($body['action'] ?? '');

    if ($action === 'place-cod-order' || $action === 'create-razorpay-order') {
        $isCod = $action === 'place-cod-order';
        $cust = validate_customer_details($body);
        $requestId = preg_match('/^[A-Za-z0-9-]{12,64}$/', (string) ($body['requestId'] ?? '')) ? (string) $body['requestId'] : '';
        if ($first = find_order_by_request($pdo, $requestId)) {
            reply_with_first_order($pdo, $first);
        }

        $settings = jiajan_shipping_settings($pdo);
        if ($isCod && !$settings['codEnabled']) {
            jiajan_json(['error' => 'Cash on Delivery is currently disabled. Please pay online via Razorpay.'], 400);
        }
        $me = jiajan_current_user_row($pdo);
        $account = $me ? null : new_account_details($pdo, $body, $cust);
        $cart = jiajan_read_cart($pdo, is_array($body['items'] ?? null) ? $body['items'] : [], $settings);
        if ($cart['subtotal'] <= 0) {
            jiajan_json(['error' => 'No valid priced items in your bag.'], 400);
        }
        // The slow courier and payment calls below must not hold up this visitor's other requests.
        session_write_close();

        try {
            $quote = jiajan_quote($pdo, $cart, $settings, $cust['pin'], $isCod);
        } catch (RuntimeException $e) {
            if ($e->getMessage() !== 'SHIPROCKET_NOT_CONFIGURED') {
                error_log('JiaJan courier fee: ' . $e->getMessage());
                jiajan_json(['error' => 'We could not get the delivery fee from the courier just now. Your bag is safe, please try again in a minute.', 'busy' => true], $e->getCode() === 429 ? 503 : 502);
            }
            $quote = ['serviceable' => true, 'fee' => 0, 'courierName' => 'Standard Courier'];
        }
        if (!$quote['serviceable']) {
            jiajan_json(['error' => $quote['message'], 'prepaidAvailable' => $quote['prepaidAvailable']], 400);
        }

        $total = $cart['subtotal'] + $quote['fee'];
        if (isset($body['expectedTotal']) && (int) $body['expectedTotal'] !== $total) {
            jiajan_json([
                'error' => "The total is now Rs.{$total} (delivery Rs.{$quote['fee']}). Please check it and confirm again.",
                'totalChanged' => true,
                'subtotal' => $cart['subtotal'],
                'shippingFee' => $quote['fee'],
                'grandTotal' => $total,
            ], 409);
        }

        $orderNumber = jiajan_new_order_number();
        $razorpayId = null;
        if (!$isCod) {
            try {
                $razorpayId = razorpay_create_order($total * 100, $orderNumber, [
                    'order_number' => $orderNumber,
                    'customer_name' => $cust['name'],
                    'pin' => $cust['pin'],
                ])['order']['id'];
            } catch (RuntimeException $e) {
                if ($e->getMessage() === 'RAZORPAY_NOT_CONFIGURED') {
                    jiajan_json([
                        'unconfigured' => true,
                        'error' => 'Razorpay API keys are not configured yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env (or use Cash on Delivery).',
                    ], 503);
                }
                error_log('JiaJan Razorpay: ' . $e->getMessage());
                jiajan_json(['error' => 'Online payment could not be started just now. Nothing was charged. Please try again in a minute' . ($settings['codEnabled'] ? ', or choose Cash on Delivery.' : '.')], 502);
            }
        }

        [$order, $isNew] = save_order($pdo, [
            'order_number' => $orderNumber,
            'request_id' => $requestId !== '' ? $requestId : null,
            'user_id' => $me ? (int) $me['id'] : null,
            'customer_name' => $cust['name'],
            'email' => $cust['email'],
            'phone' => $cust['phone'],
            'address' => $cust['address'],
            'town' => $cust['town'],
            'state' => $cust['state'],
            'pin' => $cust['pin'],
            'gift_tag' => $cust['gift'],
            'note' => $cust['note'],
            'items_json' => json_encode($cart['snapshot'], JSON_UNESCAPED_UNICODE),
            'subtotal' => $cart['subtotal'],
            'shipping_fee' => $quote['fee'],
            'courier_company_id' => $quote['courierCompanyId'] ?? null,
            'courier_name' => $quote['courierName'] ?? null,
            'estimated_etd' => $quote['etd'] ?? null,
            'applied_weight_kg' => $cart['appliedWeightKg'],
            'parcel_length_cm' => $cart['length'],
            'parcel_breadth_cm' => $cart['breadth'],
            'parcel_height_cm' => $cart['height'],
            'payment_mode' => $isCod ? 'cod' : 'prepaid',
            'payment_status' => $isCod ? 'cod_confirmed' : 'pending',
            'razorpay_order_id' => $razorpayId,
            'grand_total' => $total,
            'status' => $isCod ? 'confirmed' : 'pending',
        ], $account, $cust);
        if (!$isNew) {
            reply_with_first_order($pdo, $order);
        }

        if ($account) {
            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
            $stmt->execute([(int) $order['user_id']]);
            jiajan_issue_persistent_login($pdo, $stmt->fetch());
        }
        if (!$isCod) {
            jiajan_json(payment_start_reply($order, $account !== null));
        }
        jiajan_json_then(
            ['ok' => true, 'order' => jiajan_order_out($order), 'registered' => $account !== null],
            201,
            fn() => jiajan_after_reply($pdo)
        );
    }

    if ($action === 'verify-razorpay-payment') {
        $rzpOrderId = trim((string) ($body['razorpay_order_id'] ?? ''));
        $rzpPaymentId = trim((string) ($body['razorpay_payment_id'] ?? ''));
        $rzpSignature = trim((string) ($body['razorpay_signature'] ?? ''));

        if ($rzpOrderId === '' || $rzpPaymentId === '' || $rzpSignature === '') {
            jiajan_json(['error' => 'Missing Razorpay payment verification fields.'], 400);
        }
        $keySecret = trim(jiajan_env('RAZORPAY_KEY_SECRET'));
        if ($keySecret === '') {
            jiajan_json(['error' => 'Razorpay secret is not configured on server.'], 500);
        }
        if (!hash_equals(hash_hmac('sha256', $rzpOrderId . '|' . $rzpPaymentId, $keySecret), $rzpSignature)) {
            jiajan_json(['error' => 'Payment signature verification failed. Please contact JiaJan if money was deducted.'], 400);
        }

        // The signature covers Razorpay's own order id, so that id alone decides which order was paid.
        $order = jiajan_mark_paid($pdo, $rzpOrderId, $rzpPaymentId, $rzpSignature);
        if (!$order) {
            jiajan_json(['error' => 'Order record not found.'], 404);
        }
        jiajan_json_then(['ok' => true, 'order' => jiajan_order_out($order)], 200, fn() => jiajan_after_reply($pdo));
    }

    jiajan_json(['error' => 'Unknown checkout action.'], 400);
} catch (Throwable $e) {
    error_log('JiaJan checkout: ' . $e->getMessage());
    jiajan_json(['error' => 'Something went wrong on our side and your order was not placed. Please try again, or message JiaJan on WhatsApp.'], 500);
}
