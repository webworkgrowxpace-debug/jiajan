<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

/**
 * Razorpay Server-to-Server Webhook (Safety net if customer closes browser mid-payment)
 * Configure in Razorpay Dashboard -> Webhooks -> https://yourdomain.com/api/razorpay-webhook.php
 * Events: payment.captured
 */

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jiajan_json(['error' => 'Method not allowed'], 405);
}

$rawBody = file_get_contents('php://input') ?: '';
$webhookSecret = trim(jiajan_env('RAZORPAY_WEBHOOK_SECRET'));
if ($webhookSecret === '') {
    jiajan_json(['error' => 'RAZORPAY_WEBHOOK_SECRET is not configured.'], 500);
}

$sig = (string) ($_SERVER['HTTP_X_RAZORPAY_SIGNATURE'] ?? '');
$expected = hash_hmac('sha256', $rawBody, $webhookSecret);
if ($sig === '' || !hash_equals($expected, $sig)) {
    jiajan_json(['error' => 'Invalid Razorpay webhook signature.'], 403);
}

$event = json_decode($rawBody, true);
if (!is_array($event)) {
    jiajan_json(['ok' => true]);
}

try {
    if (($event['event'] ?? '') === 'payment.captured') {
        $payment = $event['payload']['payment']['entity'] ?? [];
        $pdo = jiajan_db();
        jiajan_mark_paid($pdo, (string) ($payment['order_id'] ?? ''), (string) ($payment['id'] ?? ''));
        jiajan_json_then(['ok' => true], 200, fn() => jiajan_after_reply($pdo));
    }
} catch (Throwable $e) {
    // A 500 makes Razorpay send the same event again later.
    error_log('JiaJan Razorpay webhook: ' . $e->getMessage());
    jiajan_json(['ok' => false], 500);
}

jiajan_json(['ok' => true], 200);
