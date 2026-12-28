<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

/**
 * Meta WhatsApp Cloud API Webhook Endpoint
 * - GET:  Meta webhook verification handshake (hub_challenge)
 * - POST: Receives owner's "Ready to Pick Up" button click, creates/dispatches
 *         Shiprocket shipment + AWB + Pickup Request, and replies to owner on WhatsApp.
 */

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $mode = $_GET['hub_mode'] ?? $_GET['hub.mode'] ?? '';
    $token = $_GET['hub_verify_token'] ?? $_GET['hub.verify_token'] ?? '';
    $challenge = $_GET['hub_challenge'] ?? $_GET['hub.challenge'] ?? '';

    $expectedToken = jiajan_env('WHATSAPP_VERIFY_TOKEN', 'jiajan_wa_verify_2026');
    if ($mode === 'subscribe' && $token !== '' && hash_equals($expectedToken, (string) $token)) {
        http_response_code(200);
        header('Content-Type: text/plain; charset=utf-8');
        echo (string) $challenge;
        exit;
    }
    http_response_code(403);
    echo 'Forbidden';
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jiajan_json(['error' => 'Method not allowed'], 405);
}

$rawBody = file_get_contents('php://input') ?: '';

// Only Meta may press this button for us: without the app secret anybody could book a real courier pickup.
$appSecret = trim(jiajan_env('WHATSAPP_APP_SECRET'));
if ($appSecret === '') {
    error_log('JiaJan WhatsApp webhook: set WHATSAPP_APP_SECRET to use the "Ready to Pick Up" button.');
    jiajan_json(['error' => 'WHATSAPP_APP_SECRET is not configured.'], 403);
}
$sigHeader = (string) ($_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? '');
if (!hash_equals('sha256=' . hash_hmac('sha256', $rawBody, $appSecret), $sigHeader)) {
    jiajan_json(['error' => 'Invalid webhook signature.'], 403);
}

$payload = json_decode($rawBody, true);
if (!is_array($payload)) {
    jiajan_json(['ok' => true]);
}

$ownerDigits = preg_replace('/\D+/', '', jiajan_env('OWNER_WHATSAPP_NUMBER', '917558888422'));
$handled = [];

try {
    $pdo = jiajan_db();

    foreach (($payload['entry'] ?? []) as $entry) {
        foreach (($entry['changes'] ?? []) as $change) {
            $messages = $change['value']['messages'] ?? [];
            if (!is_array($messages)) {
                continue;
            }
            foreach ($messages as $msg) {
                $from = preg_replace('/\D+/', '', (string) ($msg['from'] ?? ''));
                // Security check: only the configured store owner WhatsApp can trigger pickup dispatch
                if ($ownerDigits !== '' && $from !== '' && !str_ends_with($from, substr($ownerDigits, -10))) {
                    continue;
                }

                // Extract button payload from either Interactive Reply Button or Template Quick Reply Button
                $buttonId = '';
                if (($msg['type'] ?? '') === 'interactive' && ($msg['interactive']['type'] ?? '') === 'button_reply') {
                    $buttonId = (string) ($msg['interactive']['button_reply']['id'] ?? '');
                } elseif (($msg['type'] ?? '') === 'button') {
                    $buttonId = (string) ($msg['button']['payload'] ?? '');
                }

                if (!str_starts_with($buttonId, 'READY_PICKUP:')) {
                    continue;
                }

                $orderNumber = trim(substr($buttonId, strlen('READY_PICKUP:')));
                if ($orderNumber === '') {
                    continue;
                }

                $stmt = $pdo->prepare('SELECT * FROM orders WHERE order_number = ? LIMIT 1');
                $stmt->execute([$orderNumber]);
                $order = $stmt->fetch();

                if (!$order) {
                    whatsapp_send_owner_text("Order {$orderNumber} was not found in JiaJan database.");
                    continue;
                }

                try {
                    $handled[] = jiajan_ready_to_pickup($pdo, (int) $order['id']);
                } catch (Throwable $srErr) {
                    whatsapp_send_owner_text(
                        "Could not schedule Shiprocket pickup for #{$orderNumber}:\n"
                        . $srErr->getMessage() . "\n"
                        . "You can retry from JiaJan Admin -> Orders."
                    );
                    $handled[] = ['orderNumber' => $orderNumber, 'error' => $srErr->getMessage()];
                }
            }
        }
    }
} catch (Throwable $e) {
    // Always respond 200 to Meta webhooks so Meta doesn't infinitely retry bad payloads
    jiajan_json(['ok' => false, 'error' => $e->getMessage()], 200);
}

jiajan_json(['ok' => true, 'handled' => $handled], 200);
