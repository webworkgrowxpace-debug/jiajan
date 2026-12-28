<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

/**
 * Official Meta WhatsApp Cloud API Helper (PHP 8)
 * - Sends owner order notifications with an interactive "Ready to Pick Up" button.
 * - Supports both:
 *     1) Approved Utility Template with Quick Reply button (WHATSAPP_ORDER_TEMPLATE set -> works 24/7)
 *     2) Direct Interactive Reply Button message (WHATSAPP_ORDER_TEMPLATE empty -> works inside 24h window)
 * - Sends pickup confirmation follow-up message with AWB + Label link after button tap.
 */

function whatsapp_is_configured(): bool {
    return jiajan_env('WHATSAPP_ACCESS_TOKEN') !== ''
        && jiajan_env('WHATSAPP_PHONE_NUMBER_ID') !== ''
        && jiajan_env('OWNER_WHATSAPP_NUMBER') !== '';
}

function whatsapp_graph_post(array $payload): array {
    $token = jiajan_env('WHATSAPP_ACCESS_TOKEN');
    $phoneId = jiajan_env('WHATSAPP_PHONE_NUMBER_ID');
    if ($token === '' || $phoneId === '') {
        return ['ok' => false, 'unconfigured' => true, 'error' => 'WhatsApp Cloud API credentials are not configured in .env'];
    }

    $url = 'https://graph.facebook.com/v21.0/' . rawurlencode($phoneId) . '/messages';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ],
        CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        CURLOPT_TIMEOUT => 10,
        CURLOPT_CONNECTTIMEOUT => 5,
    ]);

    $raw = curl_exec($ch);
    $err = curl_error($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($raw === false) {
        return ['ok' => false, 'error' => 'WhatsApp request failed: ' . $err];
    }

    $data = json_decode($raw, true);
    if ($status < 200 || $status >= 300) {
        $msg = (string) ($data['error']['message'] ?? 'Meta WhatsApp API error (HTTP ' . $status . ')');
        return ['ok' => false, 'status' => $status, 'error' => $msg, 'raw' => $data];
    }

    $msgId = (string) ($data['messages'][0]['id'] ?? '');
    return ['ok' => true, 'messageId' => $msgId, 'raw' => $data];
}

function whatsapp_format_items_line(array $items): string {
    $parts = [];
    foreach ($items as $it) {
        $parts[] = ($it['name'] ?? 'Item') . ' (' . ($it['weight'] ?? '') . ') x' . (int) ($it['qty'] ?? 1);
    }
    return implode(', ', $parts);
}

/** Meta refuses template text with line breaks or long gaps, and cutting letters in half breaks Malayalam. */
function whatsapp_line(string $text, int $max = 400): string {
    return mb_substr(trim(preg_replace('/\s+/u', ' ', $text) ?? ''), 0, $max) ?: '-';
}

function whatsapp_send_owner_order_alert(PDO $pdo, array $order): array {
    $ownerTo = preg_replace('/\D+/', '', jiajan_env('OWNER_WHATSAPP_NUMBER', '917558888422'));
    if (!whatsapp_is_configured() || $ownerTo === '') {
        return ['ok' => false, 'unconfigured' => true, 'error' => 'Set WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and OWNER_WHATSAPP_NUMBER in .env'];
    }

    $orderNumber = (string) $order['order_number'];
    $items = is_array($order['items_json'] ?? null)
        ? $order['items_json']
        : (json_decode((string) ($order['items_json'] ?? '[]'), true) ?: []);

    $itemsSummary = whatsapp_format_items_line($items);
    $paymentLabel = (($order['payment_mode'] ?? 'prepaid') === 'cod')
        ? 'Cash on Delivery (COD)'
        : 'PAID via Razorpay' . (!empty($order['razorpay_payment_id']) ? ' (' . $order['razorpay_payment_id'] . ')' : '');
    $totalRs = 'Rs.' . (int) ($order['grand_total'] ?? $order['subtotal'] ?? 0);
    $addressLine = trim(($order['address'] ?? '') . ', ' . ($order['town'] ?? '') . ' - PIN ' . ($order['pin'] ?? ''), ', ');
    $buttonPayload = 'READY_PICKUP:' . $orderNumber;

    $templateName = trim(jiajan_env('WHATSAPP_ORDER_TEMPLATE'));
    if ($templateName !== '') {
        // 24/7 Meta Utility Template with a Quick Reply button ("Ready to Pick Up")
        $payload = [
            'messaging_product' => 'whatsapp',
            'to' => $ownerTo,
            'type' => 'template',
            'template' => [
                'name' => $templateName,
                'language' => ['code' => 'en'],
                'components' => [
                    [
                        'type' => 'body',
                        'parameters' => [
                            ['type' => 'text', 'text' => $orderNumber],
                            ['type' => 'text', 'text' => whatsapp_line($order['customer_name'] . ' (' . ($order['phone'] ?: 'No phone') . ')')],
                            ['type' => 'text', 'text' => whatsapp_line($addressLine)],
                            ['type' => 'text', 'text' => whatsapp_line($itemsSummary, 300)],
                            ['type' => 'text', 'text' => $totalRs . ' · ' . $paymentLabel],
                        ],
                    ],
                    [
                        'type' => 'button',
                        'sub_type' => 'quick_reply',
                        'index' => '0',
                        'parameters' => [
                            ['type' => 'payload', 'payload' => $buttonPayload],
                        ],
                    ],
                ],
            ],
        ];
    } else {
        // Direct Interactive Reply Button message
        $lines = [
            "Order #{$orderNumber}",
            "Payment: {$paymentLabel}",
            "Total: {$totalRs} (Parcel: {$order['applied_weight_kg']} kg)",
            'Customer: ' . $order['customer_name'] . ($order['phone'] ? ' · ' . $order['phone'] : ''),
            "Address: {$addressLine}",
            "Items: {$itemsSummary}",
        ];
        if (!empty($order['courier_name'])) {
            $lines[] = 'Courier: ' . $order['courier_name'];
        }
        if (!empty($order['gift_tag'])) {
            $lines[] = 'Gift tag: ' . $order['gift_tag'];
        }
        if (!empty($order['note'])) {
            $lines[] = 'Note: ' . $order['note'];
        }

        $payload = [
            'messaging_product' => 'whatsapp',
            'recipient_type' => 'individual',
            'to' => $ownerTo,
            'type' => 'interactive',
            'interactive' => [
                'type' => 'button',
                'header' => ['type' => 'text', 'text' => 'New JiaJan Order Confirmed'],
                'body' => ['text' => mb_substr(implode("\n", $lines), 0, 1000)],
                'footer' => ['text' => 'Pack the parcel & tap below to notify Shiprocket'],
                'action' => [
                    'buttons' => [
                        [
                            'type' => 'reply',
                            'reply' => [
                                'id' => $buttonPayload,
                                'title' => 'Ready to Pick Up',
                            ],
                        ],
                    ],
                ],
            ],
        ];
    }

    $res = whatsapp_graph_post($payload);
    if ($res['ok'] && !empty($order['id'])) {
        $pdo->prepare('UPDATE orders SET whatsapp_msg_id = ?, whatsapp_notified_at = NOW() WHERE id = ?')
            ->execute([$res['messageId'] ?? null, (int) $order['id']]);
    }
    return $res;
}

function whatsapp_send_owner_text(string $text): array {
    $ownerTo = preg_replace('/\D+/', '', jiajan_env('OWNER_WHATSAPP_NUMBER', '917558888422'));
    if (!whatsapp_is_configured() || $ownerTo === '') {
        return ['ok' => false, 'unconfigured' => true];
    }
    return whatsapp_graph_post([
        'messaging_product' => 'whatsapp',
        'to' => $ownerTo,
        'type' => 'text',
        'text' => ['preview_url' => true, 'body' => $text],
    ]);
}

function whatsapp_send_login_otp(string $phone10, string $otp): array {
    $token = jiajan_env('WHATSAPP_ACCESS_TOKEN');
    $phoneId = jiajan_env('WHATSAPP_PHONE_NUMBER_ID');
    if ($token === '' || $phoneId === '') {
        return ['ok' => false, 'unconfigured' => true, 'error' => 'WhatsApp Cloud API credentials are not configured in .env'];
    }

    $to = '91' . preg_replace('/\D+/', '', $phone10);
    $templateName = trim(jiajan_env('WHATSAPP_OTP_TEMPLATE'));

    if ($templateName !== '') {
        // Official Meta WhatsApp Authentication Template (works 24/7 for brand-new customers)
        $payload = [
            'messaging_product' => 'whatsapp',
            'to' => $to,
            'type' => 'template',
            'template' => [
                'name' => $templateName,
                'language' => ['code' => 'en'],
                'components' => [
                    [
                        'type' => 'body',
                        'parameters' => [
                            ['type' => 'text', 'text' => $otp],
                        ],
                    ],
                    [
                        'type' => 'button',
                        'sub_type' => 'url',
                        'index' => '0',
                        'parameters' => [
                            ['type' => 'text', 'text' => $otp],
                        ],
                    ],
                ],
            ],
        ];
    } else {
        $payload = [
            'messaging_product' => 'whatsapp',
            'recipient_type' => 'individual',
            'to' => $to,
            'type' => 'text',
            'text' => [
                'preview_url' => false,
                'body' => "Your JiaJan login OTP is *{$otp}*. Valid for 5 minutes. Do not share this code with anyone.",
            ],
        ];
    }

    return whatsapp_graph_post($payload);
}

function whatsapp_build_delivered_review_message(array $order, string $orderUrl, array $reviewLinks = []): string {
    $name = (string) ($order['customer_name'] ?? 'Customer');
    $orderNum = (string) ($order['order_number'] ?? '');
    $lines = [
        "Hi {$name}, your JiaJan order #{$orderNum} has been delivered! 🌿✨",
        '',
        'We hope you love your handmade herbal care from Perumbavoor. Could you take 30 seconds to share a quick verified review?',
    ];
    if (!empty($reviewLinks)) {
        $lines[] = '';
        foreach ($reviewLinks as $item) {
            $lines[] = '⭐ Review ' . ($item['name'] ?? 'your product') . ':';
            $lines[] = (string) ($item['url'] ?? $orderUrl);
        }
        $lines[] = '';
        $lines[] = '(Open the link, then sign in or make an account to post your review.)';
    }
    $lines[] = "Order receipt: {$orderUrl}";
    return implode("\n", $lines);
}

function whatsapp_build_delivered_review_wa_url(array $order, string $orderUrl, array $reviewLinks = []): ?string {
    $digits = preg_replace('/\D+/', '', (string) ($order['phone'] ?? ''));
    if (strlen($digits) > 10) {
        $digits = substr($digits, -10);
    }
    if (!preg_match('/^[6-9]\d{9}$/', $digits)) {
        return null;
    }
    $text = whatsapp_build_delivered_review_message($order, $orderUrl, $reviewLinks);
    return 'https://wa.me/91' . $digits . '?text=' . rawurlencode($text);
}

function whatsapp_send_customer_order_update(array $order, string $orderUrl, string $event = 'confirmed', array $reviewLinks = []): array {
    $token = jiajan_env('WHATSAPP_ACCESS_TOKEN');
    $phoneId = jiajan_env('WHATSAPP_PHONE_NUMBER_ID');
    $digits = preg_replace('/\D+/', '', (string) ($order['phone'] ?? ''));
    if (strlen($digits) > 10) {
        $digits = substr($digits, -10);
    }
    $validPhone = (bool) preg_match('/^[6-9]\d{9}$/', $digits);
    $reviewWaUrl = ($event === 'delivered' && $validPhone) ? whatsapp_build_delivered_review_wa_url($order, $orderUrl, $reviewLinks) : null;

    if ($token === '' || $phoneId === '') {
        return ['ok' => false, 'unconfigured' => true, 'waUrl' => $reviewWaUrl];
    }
    if (!$validPhone) {
        return ['ok' => false, 'skipped' => true];
    }
    $to = '91' . $digits;
    $orderNum = (string) ($order['order_number'] ?? '');
    $name = (string) ($order['customer_name'] ?? 'Customer');
    $totalRs = 'Rs.' . (int) ($order['grand_total'] ?? $order['subtotal'] ?? 0);
    $payLabel = (($order['payment_mode'] ?? 'prepaid') === 'cod') ? 'Cash on Delivery' : 'Paid via Razorpay';

    if ($event === 'ready_to_pickup' || $event === 'shipped') {
        $tpl = trim(jiajan_env('WHATSAPP_CUSTOMER_SHIPPED_TEMPLATE'));
        $courier = (string) ($order['courier_name'] ?? 'Courier Partner');
        $awb = (string) ($order['awb_code'] ?? 'Pending');
        if ($tpl !== '') {
            return whatsapp_graph_post([
                'messaging_product' => 'whatsapp',
                'to' => $to,
                'type' => 'template',
                'template' => [
                    'name' => $tpl,
                    'language' => ['code' => 'en'],
                    'components' => [[
                        'type' => 'body',
                        'parameters' => [
                            ['type' => 'text', 'text' => whatsapp_line($name, 120)],
                            ['type' => 'text', 'text' => $orderNum],
                            ['type' => 'text', 'text' => $courier],
                            ['type' => 'text', 'text' => $awb],
                            ['type' => 'text', 'text' => $orderUrl],
                        ],
                    ]],
                ],
            ]);
        }
        return whatsapp_graph_post([
            'messaging_product' => 'whatsapp',
            'to' => $to,
            'type' => 'text',
            'text' => [
                'preview_url' => true,
                'body' => "Hi {$name}, your JiaJan order #{$orderNum} is " . ($event === 'shipped' ? 'on its way to you!' : 'packed and scheduled for pickup!') . "\nCourier: {$courier}\nAWB Tracking: {$awb}\nTrack order: {$orderUrl}",
            ],
        ]);
    }

    if ($event === 'delivered') {
        $tpl = trim(jiajan_env('WHATSAPP_CUSTOMER_REVIEW_TEMPLATE'));
        $primaryReviewUrl = (string) ($reviewLinks[0]['url'] ?? $orderUrl);
        if ($tpl !== '') {
            $res = whatsapp_graph_post([
                'messaging_product' => 'whatsapp',
                'to' => $to,
                'type' => 'template',
                'template' => [
                    'name' => $tpl,
                    'language' => ['code' => 'en'],
                    'components' => [[
                        'type' => 'body',
                        'parameters' => [
                            ['type' => 'text', 'text' => whatsapp_line($name, 120)],
                            ['type' => 'text', 'text' => $orderNum],
                            ['type' => 'text', 'text' => $primaryReviewUrl],
                        ],
                    ]],
                ],
            ]);
            $res['waUrl'] = $reviewWaUrl;
            return $res;
        }
        $res = whatsapp_graph_post([
            'messaging_product' => 'whatsapp',
            'to' => $to,
            'type' => 'text',
            'text' => [
                'preview_url' => true,
                'body' => whatsapp_build_delivered_review_message($order, $orderUrl, $reviewLinks),
            ],
        ]);
        $res['waUrl'] = $reviewWaUrl;
        return $res;
    }

    // Default: order confirmed
    $tpl = trim(jiajan_env('WHATSAPP_CUSTOMER_ORDER_TEMPLATE'));
    if ($tpl !== '') {
        return whatsapp_graph_post([
            'messaging_product' => 'whatsapp',
            'to' => $to,
            'type' => 'template',
            'template' => [
                'name' => $tpl,
                'language' => ['code' => 'en'],
                'components' => [[
                    'type' => 'body',
                    'parameters' => [
                        ['type' => 'text', 'text' => whatsapp_line($name, 120)],
                        ['type' => 'text', 'text' => $orderNum],
                        ['type' => 'text', 'text' => $totalRs . ' (' . $payLabel . ')'],
                        ['type' => 'text', 'text' => $orderUrl],
                    ],
                ]],
            ],
        ]);
    }

    return whatsapp_graph_post([
        'messaging_product' => 'whatsapp',
        'to' => $to,
        'type' => 'text',
        'text' => [
            'preview_url' => true,
            'body' => "Hi {$name}, thank you for your JiaJan order #{$orderNum}!\nTotal: {$totalRs} ({$payLabel})\nWe will pack it fresh and update you as soon as pickup is scheduled.\nView order details: {$orderUrl}",
        ],
    ]);
}
