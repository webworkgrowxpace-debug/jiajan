<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

/**
 * GET  ?order=JJ-...&token=...&track=1   one order (owner of the order, admin, or anyone with the private link)
 * GET                                    all orders of the signed-in customer
 * POST {action: "claim", order, token}   puts a guest order into the signed-in customer's account
 */

jiajan_start_session();

try {
    $pdo = jiajan_db();
    $method = $_SERVER['REQUEST_METHOD'];
    $me = jiajan_current_user_row($pdo);
    session_write_close();
    $isAdmin = $me && ($me['role'] ?? '') === 'admin';

    if ($method === 'POST') {
        $body = jiajan_read_json();
        if (($body['action'] ?? '') !== 'claim') {
            jiajan_json(['error' => 'Unknown action.'], 400);
        }
        if (!$me) {
            jiajan_json(['error' => 'Please sign in first.'], 401);
        }
        $order = jiajan_order_by_receipt($pdo, trim((string) ($body['order'] ?? '')), trim((string) ($body['token'] ?? '')));
        if (!$order) {
            jiajan_json(['error' => 'This order link is not valid.'], 403);
        }
        $pdo->prepare('UPDATE orders SET user_id = ? WHERE id = ? AND user_id IS NULL')->execute([(int) $me['id'], (int) $order['id']]);
        $order = jiajan_order_by_id($pdo, (int) $order['id']);
        if ((int) $order['user_id'] !== (int) $me['id']) {
            jiajan_json(['error' => 'This order is already in another account.'], 409);
        }
        jiajan_json(['ok' => true, 'order' => jiajan_order_out($order, $isAdmin)]);
    }

    if ($method !== 'GET') {
        jiajan_json(['error' => 'Method not allowed'], 405);
    }

    $number = trim((string) ($_GET['order'] ?? ''));
    if ($number !== '') {
        $stmt = $pdo->prepare('SELECT * FROM orders WHERE order_number = ? LIMIT 1');
        $stmt->execute([$number]);
        $row = $stmt->fetch();
        if (!$row) {
            jiajan_json(['error' => 'Order not found.'], 404);
        }

        $isOwner = false;
        if ($me) {
            [$mine, $params] = jiajan_own_orders_sql($me);
            $stmt = $pdo->prepare("SELECT 1 FROM orders WHERE id = ? AND {$mine}");
            $stmt->execute([(int) $row['id'], ...$params]);
            $isOwner = (bool) $stmt->fetchColumn();
        }
        $token = trim((string) ($_GET['token'] ?? ''));
        $hasLink = $token !== '' && hash_equals(jiajan_order_receipt_token((string) $row['order_number']), $token);
        if (!$isAdmin && !$isOwner && !$hasLink) {
            jiajan_json(['error' => 'Please sign in to view this order.'], 403);
        }

        $tracking = null;
        if (!empty($_GET['track']) && !empty($row['awb_code'])) {
            $tracking = jiajan_track_order($pdo, $row);
            $row = jiajan_order_by_id($pdo, (int) $row['id']) ?? $row;
        }
        jiajan_json([
            'order' => jiajan_order_out($row, (bool) $isAdmin),
            'tracking' => $tracking,
            'canAdmin' => (bool) $isAdmin,
            'canClaim' => $me && !$isAdmin && $hasLink && empty($row['user_id']) && !$isOwner,
        ]);
    }

    if (!$me) {
        jiajan_json(['error' => 'Please sign in to view your orders.'], 401);
    }
    [$mine, $params] = jiajan_own_orders_sql($me);
    $stmt = $pdo->prepare("SELECT * FROM orders WHERE {$mine} ORDER BY id DESC LIMIT 50");
    $stmt->execute($params);
    jiajan_json(['orders' => array_map(fn($r) => jiajan_order_out($r, (bool) $isAdmin), $stmt->fetchAll())]);
} catch (Throwable $e) {
    error_log('JiaJan orders: ' . $e->getMessage());
    jiajan_json(['error' => 'Orders are not available right now. Please try again.'], 500);
}
