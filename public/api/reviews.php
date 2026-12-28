<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

jiajan_start_session();

/**
 * The customer's own order with this product. A delivered one unlocks the review; otherwise the newest one on its way.
 * $receipt is an order opened from a private review link: it counts too, unless it already belongs to someone else.
 */
function jiajan_order_for_review(PDO $pdo, array $user, string $slug, ?array $receipt): ?array {
    $stmt = $pdo->prepare('SELECT v.sku FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.slug = ?');
    $stmt->execute([$slug]);
    $skus = array_flip($stmt->fetchAll(PDO::FETCH_COLUMN));
    [$mine, $params] = jiajan_own_orders_sql($user);
    $stmt = $pdo->prepare(
        "SELECT * FROM orders WHERE {$mine} AND status <> 'cancelled' AND payment_status IN ('paid', 'cod_confirmed') ORDER BY id DESC LIMIT 200"
    );
    $stmt->execute($params);
    $orders = $stmt->fetchAll();
    if ($receipt && in_array((int) ($receipt['user_id'] ?? 0), [0, (int) $user['id']], true)) {
        $orders[] = $receipt;
    }
    $onTheWay = null;
    foreach ($orders as $order) {
        foreach (jiajan_order_items($order) as $it) {
            if (($it['slug'] ?? '') !== $slug && !isset($skus[$it['sku'] ?? ''])) {
                continue;
            }
            if ($order['status'] === 'delivered') {
                return $order;
            }
            $onTheWay ??= in_array($order['status'], ['confirmed', 'ready_to_pickup', 'shipped'], true) ? $order : null;
        }
    }
    return $onTheWay;
}

function jiajan_reviews_payload(PDO $pdo, string $slug, ?array $user, ?array $receipt): array {
    $stmt = $pdo->prepare(
        'SELECT id, product_slug, user_id, order_number, author_name, rating, title, body, created_at, updated_at
         FROM product_reviews
         WHERE product_slug = ?
         ORDER BY updated_at DESC, id DESC'
    );
    $stmt->execute([$slug]);
    $rows = $stmt->fetchAll();

    $reviews = [];
    $sum = 0;
    $existing = null;
    foreach ($rows as $r) {
        $rating = (int) $r['rating'];
        $sum += $rating;
        $mapped = [
            'id' => (int) $r['id'],
            'productSlug' => (string) $r['product_slug'],
            'authorName' => (string) $r['author_name'],
            'rating' => $rating,
            'title' => (string) ($r['title'] ?? ''),
            'body' => (string) $r['body'],
            'verified' => true,
            'createdAt' => jiajan_iso($r['created_at']),
            'updatedAt' => jiajan_iso($r['updated_at']),
            'isMine' => $user ? ((int) $r['user_id'] === (int) $user['id']) : false,
        ];
        if ($mapped['isMine']) {
            $existing = $mapped;
        }
        $reviews[] = $mapped;
    }

    $count = count($reviews);
    $order = $user ? jiajan_order_for_review($pdo, $user, $slug, $receipt) : null;
    $delivered = $order !== null && $order['status'] === 'delivered';

    return [
        'reviews' => $reviews,
        'summary' => [
            'count' => $count,
            'average' => $count > 0 ? round($sum / $count, 1) : 0.0,
        ],
        'eligibility' => [
            'loggedIn' => $user !== null,
            'canReview' => $delivered || $existing !== null,
            'onTheWay' => $order !== null && !$delivered,
            'hasReviewed' => $existing !== null,
            'orderNumber' => $order['order_number'] ?? null,
            'existingReview' => $existing,
        ],
    ];
}

try {
    $pdo = jiajan_db();
    $method = $_SERVER['REQUEST_METHOD'];
    $me = jiajan_current_user_row($pdo);

    if ($method === 'GET') {
        $slug = trim((string) ($_GET['product'] ?? ''));
        if ($slug === '' || !preg_match('/^[a-z0-9-]+$/i', $slug)) {
            jiajan_json(['error' => 'Valid product slug is required.'], 400);
        }
        $receipt = jiajan_order_by_receipt($pdo, trim((string) ($_GET['order'] ?? '')), trim((string) ($_GET['token'] ?? '')));
        jiajan_json(jiajan_reviews_payload($pdo, $slug, $me, $receipt));
    }

    if ($method === 'POST') {
        if (!$me) {
            jiajan_json(['error' => 'Please sign in to write a review.'], 401);
        }
        $body = jiajan_read_json();
        $slug = trim((string) ($body['productSlug'] ?? $body['product'] ?? ''));
        $rating = (int) ($body['rating'] ?? 0);
        $title = trim((string) ($body['title'] ?? ''));
        $text = trim((string) ($body['body'] ?? ''));

        if ($slug === '' || !preg_match('/^[a-z0-9-]+$/i', $slug)) {
            jiajan_json(['error' => 'Invalid product.'], 400);
        }
        if ($rating < 1 || $rating > 5) {
            jiajan_json(['error' => 'Please select a star rating between 1 and 5.'], 400);
        }
        if (mb_strlen($text) < 5 || mb_strlen($text) > 1000) {
            jiajan_json(['error' => 'Please write a review between 5 and 1000 characters.'], 400);
        }
        if (mb_strlen($title) > 140) {
            $title = mb_substr($title, 0, 140);
        }

        $receipt = jiajan_order_by_receipt($pdo, trim((string) ($body['order'] ?? '')), trim((string) ($body['token'] ?? '')));
        $order = jiajan_order_for_review($pdo, $me, $slug, $receipt);
        $mine = $pdo->prepare('SELECT order_id, order_number FROM product_reviews WHERE product_slug = ? AND user_id = ?');
        $mine->execute([$slug, (int) $me['id']]);
        $earlier = $mine->fetch() ?: null;
        if (!$earlier && !$order) {
            jiajan_json(['error' => 'Only customers who have ordered this product can write a review.'], 403);
        }
        if (!$earlier && $order['status'] !== 'delivered') {
            jiajan_json(['error' => 'You can write your review as soon as this order is delivered.'], 403);
        }
        // Reviewing through the private link also puts that guest order into this account.
        if ($receipt && empty($receipt['user_id'])) {
            $pdo->prepare('UPDATE orders SET user_id = ? WHERE id = ? AND user_id IS NULL')->execute([(int) $me['id'], (int) $receipt['id']]);
        }
        $isDelivered = $order && $order['status'] === 'delivered';

        $authorName = trim((string) ($me['full_name'] ?? ''));
        if ($authorName === '') {
            $authorName = 'Verified Customer';
        }

        $stmt = $pdo->prepare(
            'INSERT INTO product_reviews (product_slug, user_id, order_id, order_number, author_name, rating, title, body)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               order_id = VALUES(order_id),
               order_number = VALUES(order_number),
               author_name = VALUES(author_name),
               rating = VALUES(rating),
               title = VALUES(title),
               body = VALUES(body),
               updated_at = CURRENT_TIMESTAMP'
        );
        $stmt->execute([
            $slug,
            (int) $me['id'],
            $isDelivered ? (int) $order['id'] : $earlier['order_id'],
            $isDelivered ? $order['order_number'] : $earlier['order_number'],
            $authorName,
            $rating,
            $title,
            $text,
        ]);

        jiajan_json(array_merge(['ok' => true], jiajan_reviews_payload($pdo, $slug, $me, $receipt)));
    }

    jiajan_json(['error' => 'Method not allowed'], 405);
} catch (Throwable $e) {
    error_log('JiaJan reviews: ' . $e->getMessage());
    jiajan_json(['error' => 'Reviews are not available right now. Please try again.'], 500);
}
