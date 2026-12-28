<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

jiajan_require_admin();
session_write_close(); // a slow courier booking must not freeze the owner's other tabs

/** Orders for the admin table, 100 at a time, newest first. The counts are always over all orders. */
function admin_orders(PDO $pdo, string $status, string $search, int $before): array {
    $where = ['1 = 1'];
    $params = [];
    if (in_array($status, ['pending', 'confirmed', 'ready_to_pickup', 'shipped', 'delivered', 'cancelled'], true)) {
        $where[] = 'status = ?';
        $params[] = $status;
    }
    if ($search !== '') {
        $where[] = '(order_number LIKE ? OR customer_name LIKE ? OR phone LIKE ? OR pin LIKE ? OR awb_code LIKE ?)';
        $like = '%' . addcslashes($search, '%_\\') . '%';
        array_push($params, $like, $like, $like, $like, $like);
    }
    if ($before > 0) {
        $where[] = 'id < ?';
        $params[] = $before;
    }
    $stmt = $pdo->prepare('SELECT * FROM orders WHERE ' . implode(' AND ', $where) . ' ORDER BY id DESC LIMIT 101');
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    $counts = $pdo->query('SELECT status, COUNT(*) FROM orders GROUP BY status')->fetchAll(PDO::FETCH_KEY_PAIR);
    $revenue = $pdo->query("SELECT COALESCE(SUM(COALESCE(grand_total, subtotal)), 0) FROM orders WHERE status <> 'cancelled' AND payment_status IN ('paid', 'cod_confirmed')")->fetchColumn();
    return [
        'orders' => array_map(fn($r) => jiajan_order_out($r, true), array_slice($rows, 0, 100)),
        'moreOrders' => count($rows) > 100,
        'orderStats' => ['total' => array_sum($counts), 'byStatus' => (object) array_map('intval', $counts), 'revenue' => (int) $revenue],
    ];
}

try {
    $pdo = jiajan_db();
    $method = $_SERVER['REQUEST_METHOD'];

    if ($method === 'GET') {
        $list = admin_orders($pdo, (string) ($_GET['status'] ?? ''), trim((string) ($_GET['q'] ?? '')), (int) ($_GET['before'] ?? 0));
        if (($_GET['view'] ?? '') === 'orders') {
            jiajan_json($list);
        }
        $settings = jiajan_shipping_settings($pdo);
        // Opening Admin also sends messages that are still waiting and checks parcels that are on their way.
        jiajan_json_then($list + [
            'products' => jiajan_load_catalog($pdo, true),
            'shippingSettings' => $settings,
            'integrations' => [
                'razorpay' => jiajan_env('RAZORPAY_KEY_ID') !== '' && jiajan_env('RAZORPAY_KEY_SECRET') !== '',
                'shiprocket' => jiajan_env('SHIPROCKET_EMAIL') !== '' && jiajan_env('SHIPROCKET_PASSWORD') !== '',
                'whatsapp' => whatsapp_is_configured(),
                'whatsappTemplate' => jiajan_env('WHATSAPP_ORDER_TEMPLATE') !== '',
                'ownerWhatsApp' => jiajan_env('OWNER_WHATSAPP_NUMBER', '917558888422'),
                'email' => jiajan_mail_is_configured(),
            ],
        ], 200, fn() => jiajan_after_reply($pdo, 15));
    }

    if ($method !== 'POST') {
        jiajan_json(['error' => 'Method not allowed'], 405);
    }

    // Multipart image upload handler
    if (!empty($_FILES['image'])) {
        $slug = preg_replace('/[^a-z0-9-]/', '', strtolower((string) ($_POST['slug'] ?? '')));
        $viewId = preg_replace('/[^a-z0-9_-]/', '', strtolower((string) ($_POST['viewId'] ?? 'front')));
        $label = trim((string) ($_POST['label'] ?? 'Photo')) ?: 'Photo';
        $isMain = !empty($_POST['isMain']) ? 1 : 0;

        if ($slug === '' || $viewId === '') {
            jiajan_json(['error' => 'Product slug and view ID are required.'], 400);
        }
        $file = $_FILES['image'];
        if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || ($file['size'] ?? 0) > 6 * 1024 * 1024) {
            jiajan_json(['error' => 'Upload a valid image under 6 MB.'], 400);
        }
        $finfo = new finfo(FILEINFO_MIME_TYPE);
        $mime = $finfo->file($file['tmp_name']);
        $extMap = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];
        if (!isset($extMap[$mime])) {
            jiajan_json(['error' => 'Only JPG, PNG, or WebP images are allowed.'], 400);
        }

        $pStmt = $pdo->prepare('SELECT id FROM products WHERE slug = ?');
        $pStmt->execute([$slug]);
        $prod = $pStmt->fetch();
        if (!$prod) {
            jiajan_json(['error' => 'Product not found.'], 404);
        }

        $dir = dirname(__DIR__) . "/media/products/{$slug}";
        if (!is_dir($dir)) {
            mkdir($dir, 0755, true);
        }
        $ext = $extMap[$mime];
        $filename = "jiajan-{$slug}-{$viewId}-" . time() . ".{$ext}";
        if (!move_uploaded_file($file['tmp_name'], "{$dir}/{$filename}")) {
            jiajan_json(['error' => 'Failed to save uploaded file.'], 500);
        }
        $url = "/media/products/{$slug}/{$filename}";

        if ($isMain) {
            $pdo->prepare('UPDATE product_media SET is_main = 0 WHERE product_id = ?')->execute([(int) $prod['id']]);
        }
        $pdo->prepare(
            'INSERT INTO product_media (product_id, view_id, label, url_960, url_480, is_main, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, 99)
             ON DUPLICATE KEY UPDATE label = VALUES(label), url_960 = VALUES(url_960), url_480 = VALUES(url_480), is_main = VALUES(is_main)'
        )->execute([(int) $prod['id'], $viewId, $label, $url, $url, $isMain]);

        jiajan_json(['ok' => true, 'url' => $url]);
    }

    $body = jiajan_read_json();
    $action = (string) ($body['action'] ?? '');

    if ($action === 'save-variants-bulk') {
        $rows = $body['variants'] ?? [];
        if (!is_array($rows)) {
            jiajan_json(['error' => 'Invalid variants list.'], 400);
        }
        $stmt = $pdo->prepare(
            'UPDATE product_variants
             SET weight_label = ?, price = ?, weight_grams = ?, length_cm = ?, breadth_cm = ?, height_cm = ?, in_stock = ?
             WHERE sku = ?'
        );
        $pdo->beginTransaction();
        foreach ($rows as $r) {
            $price = ($r['price'] === '' || $r['price'] === null) ? null : max(0, (int) $r['price']);
            $wg = max(1, (int) ($r['weightGrams'] ?? 150));
            $l = max(0.5, (float) ($r['length'] ?? 10));
            $b = max(0.5, (float) ($r['breadth'] ?? 8));
            $h = max(0.5, (float) ($r['height'] ?? 5));
            $stmt->execute([
                trim((string) ($r['weight'] ?? '100 g')),
                $price,
                $wg,
                $l,
                $b,
                $h,
                !empty($r['inStock']) ? 1 : 0,
                (string) $r['sku'],
            ]);
        }
        $pdo->commit();
        jiajan_json(['ok' => true, 'updated' => count($rows)]);
    }

    if ($action === 'save-product') {
        $p = $body['product'] ?? null;
        if (!is_array($p) || empty($p['slug'])) {
            jiajan_json(['error' => 'Product data required.'], 400);
        }
        $slug = preg_replace('/[^a-z0-9-]/', '', strtolower((string) $p['slug']));
        $pdo->beginTransaction();
        $stmt = $pdo->prepare(
            'UPDATE products SET name = ?, short_name = ?, range_id = ?, type = ?, tagline = ?, about = ?, color = ?, bg_color = ?, plants_json = ?, claims_json = ?, details_json = ?, is_active = ? WHERE slug = ?'
        );
        $stmt->execute([
            trim((string) ($p['name'] ?? '')),
            trim((string) ($p['short'] ?? '')) ?: null,
            (string) ($p['range'] ?? 'soap'),
            trim((string) ($p['type'] ?? 'Herbal Bar')),
            trim((string) ($p['tagline'] ?? '')),
            trim((string) ($p['about'] ?? '')) ?: null,
            (string) ($p['color'] ?? '#5E3523'),
            (string) ($p['media']['bg'] ?? '#F6EFED'),
            json_encode(array_values(array_filter($p['plants'] ?? [])), JSON_UNESCAPED_UNICODE),
            json_encode(array_values(array_filter($p['claims'] ?? [])), JSON_UNESCAPED_UNICODE),
            json_encode($p['details'] ?? [], JSON_UNESCAPED_UNICODE),
            !empty($p['isActive']) ? 1 : 0,
            $slug,
        ]);

        $idStmt = $pdo->prepare('SELECT id FROM products WHERE slug = ?');
        $idStmt->execute([$slug]);
        $pid = (int) ($idStmt->fetchColumn() ?: 0);

        if ($pid > 0 && is_array($p['variants'] ?? null)) {
            $vUpsert = $pdo->prepare(
                'INSERT INTO product_variants (sku, product_id, weight_label, price, view_id, weight_grams, length_cm, breadth_cm, height_cm, in_stock, sort_order)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE weight_label=VALUES(weight_label), price=VALUES(price), view_id=VALUES(view_id), weight_grams=VALUES(weight_grams), length_cm=VALUES(length_cm), breadth_cm=VALUES(breadth_cm), height_cm=VALUES(height_cm), in_stock=VALUES(in_stock), sort_order=VALUES(sort_order)'
            );
            foreach ($p['variants'] as $idx => $v) {
                $sku = preg_replace('/[^a-z0-9-]/', '', strtolower((string) ($v['sku'] ?? '')));
                if ($sku === '') continue;
                $s = $v['shipping'] ?? [];
                $price = ($v['price'] === '' || $v['price'] === null) ? null : max(0, (int) $v['price']);
                $vUpsert->execute([
                    $sku, $pid, trim((string) ($v['weight'] ?? '100 g')), $price,
                    !empty($v['view']) ? (string) $v['view'] : null,
                    max(1, (int) ($s['weightGrams'] ?? 150)),
                    max(0.5, (float) ($s['length'] ?? 10)),
                    max(0.5, (float) ($s['breadth'] ?? 8)),
                    max(0.5, (float) ($s['height'] ?? 5)),
                    !empty($v['inStock']) ? 1 : 0,
                    $idx + 1,
                ]);
            }
        }
        $pdo->commit();
        jiajan_json(['ok' => true]);
    }

    if ($action === 'create-product') {
        $p = $body['product'] ?? null;
        if (!is_array($p) || empty($p['name'])) {
            jiajan_json(['error' => 'Product name is required.'], 400);
        }
        $slug = preg_replace('/[^a-z0-9-]/', '', strtolower(str_replace(' ', '-', trim((string) ($p['slug'] ?: $p['name'])))));
        if ($slug === '') {
            jiajan_json(['error' => 'Invalid slug.'], 400);
        }
        $pdo->beginTransaction();
        $stmt = $pdo->prepare(
            'INSERT INTO products (slug, name, short_name, kind, range_id, type, tagline, about, color, bg_color, plants_json, claims_json, details_json, is_active, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 999)'
        );
        $range = (string) ($p['range'] ?? 'soap');
        $stmt->execute([
            $slug,
            trim((string) $p['name']),
            null,
            $range === 'lips' ? 'tint' : ($range === 'home' ? 'home' : $range),
            $range,
            trim((string) ($p['type'] ?? 'Herbal Bar')),
            trim((string) ($p['tagline'] ?? '')),
            trim((string) ($p['about'] ?? '')) ?: null,
            (string) ($p['color'] ?? '#5E3523'),
            (string) ($p['bgColor'] ?? '#F6EFED'),
            json_encode([], JSON_UNESCAPED_UNICODE),
            json_encode([], JSON_UNESCAPED_UNICODE),
            json_encode([['Made', 'Handmade at home']], JSON_UNESCAPED_UNICODE),
        ]);
        $pid = (int) $pdo->lastInsertId();
        $sku = "{$range}-{$slug}";
        $price = ($p['price'] === '' || $p['price'] === null) ? null : max(0, (int) $p['price']);
        $pdo->prepare(
            'INSERT INTO product_variants (sku, product_id, weight_label, price, weight_grams, length_cm, breadth_cm, height_cm, in_stock, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1)'
        )->execute([
            $sku, $pid, trim((string) ($p['weight'] ?? '100 g')), $price,
            max(1, (int) ($p['weightGrams'] ?? 115)),
            max(0.5, (float) ($p['length'] ?? 8.5)),
            max(0.5, (float) ($p['breadth'] ?? 6.5)),
            max(0.5, (float) ($p['height'] ?? 3.0)),
        ]);
        $pdo->commit();
        jiajan_json(['ok' => true, 'slug' => $slug], 201);
    }

    if ($action === 'upload-image-base64') {
        $slug = preg_replace('/[^a-z0-9-]/', '', strtolower((string) ($body['slug'] ?? '')));
        $viewId = preg_replace('/[^a-z0-9_-]/', '', strtolower((string) ($body['viewId'] ?? 'front')));
        $label = trim((string) ($body['label'] ?? 'Photo')) ?: 'Photo';
        $dataUrl = (string) ($body['dataUrl'] ?? '');
        $isMain = !empty($body['isMain']) ? 1 : 0;

        if ($slug === '' || $viewId === '' || !preg_match('/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/', $dataUrl, $m)) {
            jiajan_json(['error' => 'Only JPG, PNG, or WebP images are allowed.'], 400);
        }
        $bytes = base64_decode($m[2], true);
        if ($bytes === false || strlen($bytes) > 6 * 1024 * 1024) {
            jiajan_json(['error' => 'Image must be under 6 MB.'], 400);
        }
        $pStmt = $pdo->prepare('SELECT id FROM products WHERE slug = ?');
        $pStmt->execute([$slug]);
        $prod = $pStmt->fetch();
        if (!$prod) {
            jiajan_json(['error' => 'Product not found.'], 404);
        }
        $ext = $m[1] === 'jpeg' ? 'jpg' : $m[1];
        $dir = dirname(__DIR__) . "/media/products/{$slug}";
        if (!is_dir($dir)) {
            mkdir($dir, 0755, true);
        }
        $filename = "jiajan-{$slug}-{$viewId}-" . time() . ".{$ext}";
        file_put_contents("{$dir}/{$filename}", $bytes);
        $url = "/media/products/{$slug}/{$filename}";

        if ($isMain) {
            $pdo->prepare('UPDATE product_media SET is_main = 0 WHERE product_id = ?')->execute([(int) $prod['id']]);
        }
        $pdo->prepare(
            'INSERT INTO product_media (product_id, view_id, label, url_960, url_480, is_main, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, 99)
             ON DUPLICATE KEY UPDATE label = VALUES(label), url_960 = VALUES(url_960), url_480 = VALUES(url_480), is_main = VALUES(is_main)'
        )->execute([(int) $prod['id'], $viewId, $label, $url, $url, $isMain]);
        jiajan_json(['ok' => true, 'url' => $url]);
    }

    if ($action === 'update-order-status') {
        $id = (int) ($body['id'] ?? 0);
        $status = (string) ($body['status'] ?? '');
        if (!in_array($status, ['pending', 'confirmed', 'ready_to_pickup', 'shipped', 'delivered', 'cancelled'], true)) {
            jiajan_json(['error' => 'Invalid status.'], 400);
        }
        $done = jiajan_set_status($pdo, $id, $status);
        if (!$done) {
            jiajan_json(['error' => 'Order not found.'], 404);
        }
        jiajan_json(['ok' => true, 'reviewWhatsapp' => $done['whatsapp'], 'reviewWaUrl' => $done['waUrl']]);
    }

    if ($action === 'send-review-whatsapp') {
        $id = (int) ($body['id'] ?? 0);
        $oStmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1');
        $oStmt->execute([$id]);
        $ord = $oStmt->fetch();
        if (!$ord) {
            jiajan_json(['error' => 'Order not found.'], 404);
        }
        $url = jiajan_order_link((string) $ord['order_number']);
        $reviewLinks = jiajan_review_links($pdo, $ord);
        $reviewWaUrl = whatsapp_build_delivered_review_wa_url($ord, $url, $reviewLinks);
        $wa = whatsapp_send_customer_order_update($ord, $url, 'delivered', $reviewLinks);
        jiajan_json([
            'ok' => true,
            'sent' => !empty($wa['ok']),
            'unconfigured' => !empty($wa['unconfigured']),
            'skipped' => !empty($wa['skipped']),
            'error' => $wa['error'] ?? null,
            'reviewWaUrl' => $reviewWaUrl,
            'reviewLinks' => $reviewLinks,
        ]);
    }

    if ($action === 'ready-to-pickup') {
        $id = (int) ($body['id'] ?? 0);
        try {
            jiajan_json(jiajan_ready_to_pickup($pdo, $id));
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'SHIPROCKET_NOT_CONFIGURED') {
                jiajan_json(['unconfigured' => true, 'error' => 'Add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD in .env to notify Shiprocket for pickup.'], 503);
            }
            jiajan_json(['error' => $e->getMessage()], 502);
        }
    }

    if ($action === 'resend-whatsapp') {
        $id = (int) ($body['id'] ?? 0);
        $stmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? LIMIT 1');
        $stmt->execute([$id]);
        $order = $stmt->fetch();
        if (!$order) {
            jiajan_json(['error' => 'Order not found.'], 404);
        }
        $wa = whatsapp_send_owner_order_alert($pdo, $order);
        if (empty($wa['ok'])) {
            jiajan_json(['error' => $wa['error'] ?? 'Could not send WhatsApp notification.'], !empty($wa['unconfigured']) ? 503 : 502);
        }
        jiajan_json(['ok' => true, 'messageId' => $wa['messageId'] ?? null]);
    }

    if ($action === 'save-shipping-settings') {
        $s = $body['settings'] ?? [];
        $pin = trim((string) ($s['pickupPincode'] ?? '683550'));
        if (!preg_match('/^[1-9]\d{5}$/', $pin)) {
            jiajan_json(['error' => 'Pickup PIN must be 6 digits.'], 400);
        }
        $tare = max(0, (int) ($s['packagingTareGrams'] ?? 60));
        $freeAt = max(0, (int) ($s['freeShippingThreshold'] ?? 0));
        $mode = (($s['courierMode'] ?? 'cheapest') === 'recommended') ? 'recommended' : 'cheapest';
        $cod = !empty($s['codEnabled']) ? 1 : 0;

        $pdo->prepare(
            'INSERT INTO shipping_settings (id, pickup_pincode, packaging_tare_grams, free_shipping_threshold, courier_mode, cod_enabled)
             VALUES (1, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE pickup_pincode=VALUES(pickup_pincode), packaging_tare_grams=VALUES(packaging_tare_grams), free_shipping_threshold=VALUES(free_shipping_threshold), courier_mode=VALUES(courier_mode), cod_enabled=VALUES(cod_enabled)'
        )->execute([$pin, $tare, $freeAt, $mode, $cod]);

        jiajan_json(['ok' => true]);
    }

    jiajan_json(['error' => 'Unknown admin action.'], 400);
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log('JiaJan admin: ' . $e->getMessage());
    jiajan_json(['error' => 'Admin operation failed: ' . $e->getMessage()], 500);
}
