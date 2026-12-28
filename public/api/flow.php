<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/shiprocket.php';
require_once __DIR__ . '/whatsapp.php';
require_once __DIR__ . '/mailer.php';

/**
 * The steps every order goes through: bag -> delivery fee -> paid/confirmed -> messages -> courier -> delivered -> review.
 * Checkout, the payment webhook, the order page, admin and reviews all use these, so they can never disagree.
 */

// ---------------------------------------------------------------- bag and delivery fee

/** Checks the bag against the database and works out weight and box. Prices from the browser are never used. */
function jiajan_read_cart(PDO $pdo, array $items, array $settings, bool $needPrices = true): array {
    if (count($items) === 0) {
        jiajan_json(['error' => 'Your bag is empty.'], 400);
    }
    $wanted = [];
    foreach ($items as $it) {
        $sku = is_array($it) && is_string($it['sku'] ?? null) ? $it['sku'] : '';
        $qty = (int) ($it['qty'] ?? 0);
        if ($sku === '' || $qty < 1) {
            jiajan_json(['error' => 'One item in your bag has no quantity. Please remove it and add it again.'], 400);
        }
        $wanted[$sku] = ($wanted[$sku] ?? 0) + $qty;
    }
    if (count($wanted) > 100 || max($wanted) > 50) {
        jiajan_json(['error' => 'You can order up to 50 of one product online. For more, please message JiaJan on WhatsApp.'], 400);
    }

    $marks = implode(',', array_fill(0, count($wanted), '?'));
    $stmt = $pdo->prepare(
        "SELECT v.sku, v.weight_label, v.price, v.weight_grams, v.length_cm, v.breadth_cm, v.height_cm, v.in_stock, p.name, p.slug, p.is_active
         FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.sku IN ({$marks})"
    );
    $stmt->execute(array_map('strval', array_keys($wanted)));
    $rows = [];
    foreach ($stmt->fetchAll() as $r) {
        $rows[$r['sku']] = $r;
    }

    $snapshot = [];
    $subtotal = 0;
    $grams = 0;
    $volume = 0.0;
    $maxL = 10.0;
    $maxB = 8.0;
    $stackedH = 0.0;
    foreach ($wanted as $sku => $qty) {
        $v = $rows[$sku] ?? null;
        $label = $v ? $v['name'] . ' (' . $v['weight_label'] . ')' : 'A product in your bag';
        if (!$v || (int) $v['is_active'] !== 1) {
            jiajan_json(['error' => $label . ' is no longer sold. Please remove it from your bag.', 'sku' => (string) $sku], 400);
        }
        if ((int) $v['in_stock'] !== 1) {
            jiajan_json(['error' => $label . ' is out of stock now. Please remove it from your bag.', 'sku' => (string) $sku], 400);
        }
        if ($v['price'] === null && $needPrices) {
            jiajan_json(['error' => $label . ' does not have an online price yet. Please remove it from your bag.', 'sku' => (string) $sku], 400);
        }
        $price = (int) ($v['price'] ?? 0);
        $wg = (int) $v['weight_grams'] > 0 ? (int) $v['weight_grams'] : 150;
        $l = (float) $v['length_cm'] > 0 ? (float) $v['length_cm'] : 10.0;
        $b = (float) $v['breadth_cm'] > 0 ? (float) $v['breadth_cm'] : 8.0;
        $h = (float) $v['height_cm'] > 0 ? (float) $v['height_cm'] : 5.0;
        $subtotal += $price * $qty;
        $grams += $wg * $qty;
        $volume += $l * $b * $h * $qty;
        $maxL = max($maxL, $l);
        $maxB = max($maxB, $b);
        $stackedH += $h * $qty;
        $snapshot[] = [
            'sku' => (string) $sku,
            'slug' => $v['slug'],
            'name' => $v['name'],
            'weight' => $v['weight_label'],
            'qty' => $qty,
            'price' => $price,
            'weightGrams' => $wg,
        ];
    }

    $actualKg = round(($grams + $settings['packagingTareGrams']) / 1000, 3);
    $volumetricKg = round($volume / 5000, 3);
    $length = round($maxL, 1);
    $breadth = round($maxB, 1);
    return [
        'snapshot' => $snapshot,
        'subtotal' => $subtotal,
        'actualWeightKg' => $actualKg,
        'volumetricWeightKg' => $volumetricKg,
        'appliedWeightKg' => max(0.5, ceil(max($actualKg, $volumetricKg) * 2) / 2),
        'length' => $length,
        'breadth' => $breadth,
        'height' => round(max(4.0, min($stackedH, max($volume / ($length * $breadth), 4.0))), 1),
    ];
}

/** Delivery fee for this bag and PIN. The bag screen and the checkout both ask here, so the fee shown is the fee charged. */
function jiajan_quote(PDO $pdo, array $cart, array $settings, string $pin, bool $cod): array {
    $ask = fn(bool $withCod) => shiprocket_quote($pdo, [
        'pickup_postcode' => $settings['pickupPincode'],
        'delivery_postcode' => $pin,
        'weight' => $cart['appliedWeightKg'],
        'cod' => $withCod,
        'length' => $cart['length'],
        'breadth' => $cart['breadth'],
        'height' => $cart['height'],
        'courier_mode' => $settings['courierMode'],
    ]);
    $q = $ask($cod);
    if (empty($q['serviceable'])) {
        // Many places have a courier for paid parcels but not for cash on delivery.
        $prepaidOk = $cod && !empty($ask(false)['serviceable']);
        return [
            'serviceable' => false,
            'prepaidAvailable' => $prepaidOk,
            'message' => $prepaidOk
                ? "Cash on Delivery is not available to PIN {$pin}. Please choose Pay Online, we do deliver there."
                : "Sorry, no courier delivers to PIN {$pin} right now. Please check the PIN or try another address.",
        ];
    }
    $free = $settings['freeShippingThreshold'] > 0 && $cart['subtotal'] >= $settings['freeShippingThreshold'];
    return $q + ['fee' => $free ? 0 : (int) $q['rate'], 'freeApplied' => $free];
}

// ---------------------------------------------------------------- orders

/** One order as the website shows it. */
function jiajan_order_out(array $r, bool $admin = false): array {
    $out = [
        'id' => (int) $r['id'],
        'orderNumber' => $r['order_number'],
        'customerName' => $r['customer_name'],
        'email' => $r['email'] ?? '',
        'phone' => $r['phone'],
        'address' => $r['address'],
        'town' => $r['town'],
        'state' => $r['state'] ?? 'Kerala',
        'pin' => $r['pin'],
        'giftTag' => $r['gift_tag'],
        'note' => $r['note'],
        'items' => jiajan_order_items($r),
        'subtotal' => (int) $r['subtotal'],
        'unpricedCount' => (int) $r['unpriced_count'],
        'shippingFee' => $r['shipping_fee'] !== null ? (int) $r['shipping_fee'] : null,
        'courierName' => $r['courier_name'],
        'estimatedEtd' => $r['estimated_etd'],
        'appliedWeightKg' => (float) $r['applied_weight_kg'],
        'paymentMode' => $r['payment_mode'],
        'paymentStatus' => $r['payment_status'] ?? 'pending',
        'razorpayOrderId' => $r['razorpay_order_id'] ?? null,
        'razorpayPaymentId' => $r['razorpay_payment_id'] ?? null,
        'awbCode' => $r['awb_code'] ?? null,
        'pickupStatus' => $r['pickup_status'] ?? null,
        'pickupScheduledDate' => $r['pickup_scheduled_date'] ?? null,
        'grandTotal' => $r['grand_total'] !== null ? (int) $r['grand_total'] : null,
        'status' => $r['status'],
        'createdAt' => jiajan_iso($r['created_at']),
        'receiptToken' => jiajan_order_receipt_token((string) $r['order_number']),
    ];
    if ($admin) {
        $out['labelUrl'] = $r['label_url'] ?? null;
        $out['whatsappNotifiedAt'] = jiajan_iso($r['whatsapp_notified_at'] ?? null);
        $out['shiprocketOrderId'] = !empty($r['shiprocket_order_id']) ? (int) $r['shiprocket_order_id'] : null;
        $out['shiprocketShipmentId'] = !empty($r['shiprocket_shipment_id']) ? (int) $r['shiprocket_shipment_id'] : null;
    }
    return $out;
}

function jiajan_order_items(array $order): array {
    $items = $order['items_json'] ?? '[]';
    return is_array($items) ? $items : (json_decode((string) $items, true) ?: []);
}

function jiajan_order_by_id(PDO $pdo, int $id): ?array {
    $stmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1');
    $stmt->execute([$id]);
    return $stmt->fetch() ?: null;
}

/** The order behind a private receipt link, or null when the link is wrong. */
function jiajan_order_by_receipt(PDO $pdo, string $number, string $token): ?array {
    if ($number === '' || $token === '' || !hash_equals(jiajan_order_receipt_token($number), $token)) {
        return null;
    }
    $stmt = $pdo->prepare('SELECT * FROM orders WHERE order_number = ? LIMIT 1');
    $stmt->execute([$number]);
    return $stmt->fetch() ?: null;
}

/**
 * Which orders belong to this customer: the ones placed while signed in, and the ones sent to a mobile number they
 * have proven with a WhatsApp code. A number or email that was only typed in proves nothing.
 */
function jiajan_own_orders_sql(array $user): array {
    $phone = empty($user['phone_verified_at']) ? '' : jiajan_phone10((string) ($user['phone'] ?? ''));
    if (strlen($phone) !== 10) {
        return ['user_id = ?', [(int) $user['id']]];
    }
    return ['(user_id = ? OR phone IN (?, ?, ?))', [(int) $user['id'], $phone, '91' . $phone, '+91' . $phone]];
}

/** Payment arrived. Safe to call twice, from the browser and from Razorpay's webhook at the same moment. */
function jiajan_mark_paid(PDO $pdo, string $razorpayOrderId, string $paymentId, ?string $signature = null): ?array {
    if ($razorpayOrderId === '') {
        return null;
    }
    $stmt = $pdo->prepare('SELECT id FROM orders WHERE razorpay_order_id = ? LIMIT 1');
    $stmt->execute([$razorpayOrderId]);
    $id = (int) $stmt->fetchColumn();
    if ($id === 0) {
        return null;
    }
    // Only a waiting order moves to confirmed: a late payment never pulls back a cancelled or delivered one.
    $pdo->prepare(
        "UPDATE orders SET payment_status = 'paid', razorpay_payment_id = ?, razorpay_signature = COALESCE(?, razorpay_signature),
                status = IF(status = 'pending', 'confirmed', status)
         WHERE id = ? AND payment_status <> 'paid'"
    )->execute([$paymentId, $signature, $id]);
    return jiajan_order_by_id($pdo, $id);
}

// ---------------------------------------------------------------- messages

/**
 * Sends the "order confirmed" messages that are still waiting. Runs after the customer already has their answer.
 * Only four requests send at a time and they take the waiting orders one by one, so a rush of orders cannot
 * block the shop, and nothing is sent twice. Anything left over goes out with the next visit to the shop.
 */
function jiajan_send_confirmations(PDO $pdo, int $seconds = 240): void {
    $slot = 0;
    for ($i = 1; $i <= 4 && $slot === 0; $i++) {
        if (jiajan_lock($pdo, "send_{$i}", 0)) {
            $slot = $i;
        }
    }
    if ($slot === 0) {
        return;
    }
    $until = time() + $seconds;
    try {
        while (time() < $until) {
            $ids = $pdo->query(
                "SELECT id FROM orders WHERE confirmation_sent_at IS NULL AND payment_status IN ('paid', 'cod_confirmed')
                 AND updated_at > NOW() - INTERVAL 2 DAY ORDER BY id LIMIT 8"
            )->fetchAll(PDO::FETCH_COLUMN);
            if (!$ids) {
                break;
            }
            foreach ($ids as $id) {
                $claim = $pdo->prepare('UPDATE orders SET confirmation_sent_at = NOW() WHERE id = ? AND confirmation_sent_at IS NULL');
                $claim->execute([(int) $id]);
                if ($claim->rowCount() === 1 && ($order = jiajan_order_by_id($pdo, (int) $id))) {
                    jiajan_send_confirmation($pdo, $order);
                }
            }
        }
    } finally {
        jiajan_unlock($pdo, "send_{$slot}");
    }
}

function jiajan_send_confirmation(PDO $pdo, array $order): void {
    $number = (string) $order['order_number'];
    if ($order['status'] === 'cancelled') {
        jiajan_try(fn() => whatsapp_send_owner_text(
            "Payment of Rs.{$order['grand_total']} came in for #{$number}, but this order is CANCELLED.\n"
            . "Please refund it in Razorpay ({$order['razorpay_payment_id']}) or set the order back to Confirmed in Admin."
        ));
        return;
    }
    jiajan_try(fn() => whatsapp_send_owner_order_alert($pdo, $order));
    jiajan_try(fn() => whatsapp_send_customer_order_update($order, jiajan_order_link($number), 'confirmed'));
    jiajan_try(fn() => jiajan_send_customer_order_email($order, 'confirmed'));
}

/** Private review links for the products in an order. They work for guests too, once they sign in or register. */
function jiajan_review_links(PDO $pdo, array $order): array {
    $items = jiajan_order_items($order);
    if (!$items) {
        return [];
    }
    $slugs = $pdo->query('SELECT v.sku, p.slug FROM product_variants v JOIN products p ON p.id = v.product_id')->fetchAll(PDO::FETCH_KEY_PAIR);
    $number = (string) $order['order_number'];
    $proof = '?order=' . rawurlencode($number) . '&token=' . rawurlencode(jiajan_order_receipt_token($number)) . '#reviews';
    $links = [];
    foreach ($items as $it) {
        $slug = (string) ($slugs[$it['sku'] ?? ''] ?? $it['slug'] ?? '');
        if ($slug !== '' && !isset($links[$slug])) {
            $links[$slug] = [
                'slug' => $slug,
                'name' => (string) ($it['name'] ?? $slug),
                'url' => jiajan_site_base_url() . '/product/' . rawurlencode($slug) . $proof,
            ];
        }
    }
    return array_values($links);
}

/** Moves an order to a new status and tells the customer once. */
function jiajan_set_status(PDO $pdo, int $id, string $status): ?array {
    $upd = $pdo->prepare('UPDATE orders SET status = ? WHERE id = ? AND status <> ?');
    $upd->execute([$status, $id, $status]);
    $order = jiajan_order_by_id($pdo, $id);
    if (!$order) {
        return null;
    }
    $result = ['order' => $order, 'whatsapp' => null, 'waUrl' => null];
    if (in_array($status, ['shipped', 'delivered'], true)) {
        $url = jiajan_order_link((string) $order['order_number']);
        $links = $status === 'delivered' ? jiajan_review_links($pdo, $order) : [];
        if ($status === 'delivered') {
            $result['waUrl'] = whatsapp_build_delivered_review_wa_url($order, $url, $links);
        }
        if ($upd->rowCount() === 1) {
            $result['whatsapp'] = jiajan_try(fn() => whatsapp_send_customer_order_update($order, $url, $status, $links));
            jiajan_try(fn() => jiajan_send_customer_order_email($order, $status, $links));
        }
    }
    return $result;
}

// ---------------------------------------------------------------- courier

/** Asks the courier where a parcel is and moves the order along when it was picked up or delivered. */
function jiajan_track_order(PDO $pdo, array $order): array {
    $pdo->prepare('UPDATE orders SET tracked_at = NOW(), updated_at = updated_at WHERE id = ?')->execute([(int) $order['id']]);
    try {
        $tracking = shiprocket_track_awb($pdo, (string) $order['awb_code']);
    } catch (Throwable) {
        return ['available' => false];
    }
    $now = strtoupper(trim((string) ($tracking['currentStatus'] ?? '')));
    if (in_array($order['status'], ['ready_to_pickup', 'shipped'], true)) {
        if ($now === 'DELIVERED') {
            jiajan_set_status($pdo, (int) $order['id'], 'delivered');
        } elseif ($order['status'] === 'ready_to_pickup' && in_array($now, ['PICKED UP', 'SHIPPED', 'IN TRANSIT', 'OUT FOR DELIVERY'], true)) {
            jiajan_set_status($pdo, (int) $order['id'], 'shipped');
        }
    }
    return $tracking;
}

/** Checks a few parcels that are on their way. Each parcel is asked about at most once in three hours. */
function jiajan_refresh_tracking(PDO $pdo, int $limit): void {
    if (!jiajan_lock($pdo, 'track', 0)) {
        return;
    }
    try {
        $rows = $pdo->query(
            "SELECT * FROM orders WHERE status IN ('ready_to_pickup', 'shipped') AND awb_code IS NOT NULL
             AND (tracked_at IS NULL OR tracked_at < NOW() - INTERVAL 3 HOUR) ORDER BY tracked_at LIMIT " . $limit
        )->fetchAll();
        foreach ($rows as $row) {
            jiajan_track_order($pdo, $row);
        }
    } finally {
        jiajan_unlock($pdo, 'track');
    }
}

/** Everything that can wait until the customer has their answer. */
function jiajan_after_reply(PDO $pdo, int $parcels = 2): void {
    jiajan_send_confirmations($pdo);
    jiajan_refresh_tracking($pdo, $parcels);
}

/** Books the courier for one order. Tapping the button twice, or in WhatsApp and Admin together, books one parcel. */
function jiajan_ready_to_pickup(PDO $pdo, int $orderId): array {
    if (!jiajan_lock($pdo, "pickup_{$orderId}", 30)) {
        throw new RuntimeException('This parcel is being booked right now. Please check again in a minute.');
    }
    try {
        $order = jiajan_order_by_id($pdo, $orderId);
        if (!$order) {
            throw new RuntimeException('Order not found.');
        }
        if ($order['status'] === 'cancelled') {
            throw new RuntimeException('This order is cancelled, so no pickup was booked.');
        }
        if ($order['payment_mode'] === 'prepaid' && $order['payment_status'] !== 'paid') {
            throw new RuntimeException('The customer has not paid for this order yet, so no pickup was booked.');
        }
        $already = $order['pickup_status'] === 'scheduled' && !empty($order['awb_code']);
        $dispatch = shiprocket_dispatch_ready_to_pickup($pdo, $order);
    } finally {
        jiajan_unlock($pdo, "pickup_{$orderId}");
    }
    $number = (string) $order['order_number'];
    $lines = [
        $already ? 'Pickup is ALREADY scheduled.' : 'Pickup Scheduled with Delivery Partner!',
        "Order: #{$number}",
        'Courier: ' . ($dispatch['courierName'] ?: 'Assigned'),
        'AWB Tracking: ' . $dispatch['awbCode'],
        'Pickup Date: ' . ($dispatch['pickupScheduledDate'] ?: 'Next available slot'),
    ];
    if (!empty($dispatch['labelUrl'])) {
        $lines[] = 'Shipping Label PDF: ' . $dispatch['labelUrl'];
    }
    jiajan_try(fn() => whatsapp_send_owner_text(implode("\n", $lines)));
    if (!$already && ($fresh = jiajan_order_by_id($pdo, $orderId))) {
        jiajan_try(fn() => whatsapp_send_customer_order_update($fresh, jiajan_order_link($number), 'ready_to_pickup'));
        jiajan_try(fn() => jiajan_send_customer_order_email($fresh, 'ready_to_pickup'));
    }
    return $dispatch + ['alreadyScheduled' => $already];
}
