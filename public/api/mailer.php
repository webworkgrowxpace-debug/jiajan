<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

/**
 * Customer Email Order Notification Helper (Hostinger PHP 8)
 * - Uses authenticated SSL/TLS SMTP (e.g. smtp.hostinger.com:465) via native PHP sockets
 *   with zero Composer dependencies, falling back to PHP mail() on Hostinger if SMTP vars are unset.
 */

function jiajan_mail_is_configured(): bool {
    return jiajan_env('SMTP_HOST') !== '' && jiajan_env('SMTP_USER') !== '' && jiajan_env('SMTP_PASS') !== '';
}

function jiajan_site_base_url(): string {
    $configured = rtrim(trim(jiajan_env('SITE_URL')), '/');
    if ($configured !== '') {
        return $configured;
    }
    $scheme = jiajan_is_https() ? 'https' : 'http';
    $host = $_SERVER['HTTP_HOST'] ?? 'jiajan.in';
    return $scheme . '://' . $host;
}

function jiajan_order_link(string $orderNumber): string {
    $token = jiajan_order_receipt_token($orderNumber);
    return jiajan_site_base_url() . '/order/' . rawurlencode($orderNumber) . '?token=' . rawurlencode($token);
}

function smtp_read_reply($fp): string {
    $data = '';
    while (($line = fgets($fp, 515)) !== false) {
        $data .= $line;
        if (strlen($line) >= 4 && $line[3] === ' ') {
            break;
        }
    }
    return $data;
}

function smtp_cmd($fp, string $cmd, array $okCodes): string {
    fwrite($fp, $cmd . "\r\n");
    $resp = smtp_read_reply($fp);
    $code = (int) substr($resp, 0, 3);
    if (!in_array($code, $okCodes, true)) {
        throw new RuntimeException('SMTP error (' . $code . '): ' . trim($resp));
    }
    return $resp;
}

function jiajan_send_html_email(string $toEmail, string $subject, string $htmlBody): array {
    $toEmail = trim($toEmail);
    if ($toEmail === '' || !filter_var($toEmail, FILTER_VALIDATE_EMAIL) || str_ends_with(strtolower($toEmail), '@phone.jiajan.in')) {
        return ['ok' => false, 'skipped' => true, 'reason' => 'No customer email'];
    }

    $fromEmail = jiajan_env('MAIL_FROM', jiajan_env('SMTP_USER', 'orders@jiajan.in'));
    $fromName = jiajan_env('MAIL_FROM_NAME', 'JiaJan Herbal Care');
    $safeSubject = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    $fromHeader = '=?UTF-8?B?' . base64_encode($fromName) . '?= <' . $fromEmail . '>';

    $headers = [
        'Date: ' . gmdate('D, d M Y H:i:s') . ' +0000',
        'From: ' . $fromHeader,
        'To: <' . $toEmail . '>',
        'Subject: ' . $safeSubject,
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
    ];
    $rawMessage = implode("\r\n", $headers) . "\r\n\r\n" . chunk_split(base64_encode($htmlBody));

    if (jiajan_mail_is_configured()) {
        $host = trim(jiajan_env('SMTP_HOST'));
        $port = (int) jiajan_env('SMTP_PORT', '465');
        $user = trim(jiajan_env('SMTP_USER'));
        $pass = jiajan_env('SMTP_PASS');

        $transport = ($port === 465) ? 'ssl://' . $host : 'tcp://' . $host;
        $fp = @stream_socket_client($transport . ':' . $port, $errno, $errstr, 8);
        if (!$fp) {
            return ['ok' => false, 'error' => "SMTP connect failed: {$errstr} ({$errno})"];
        }
        stream_set_timeout($fp, 8);
        try {
            smtp_read_reply($fp);
            smtp_cmd($fp, 'EHLO jiajan.in', [250]);
            if ($port === 587) {
                smtp_cmd($fp, 'STARTTLS', [220]);
                stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT);
                smtp_cmd($fp, 'EHLO jiajan.in', [250]);
            }
            smtp_cmd($fp, 'AUTH LOGIN', [334]);
            smtp_cmd($fp, base64_encode($user), [334]);
            smtp_cmd($fp, base64_encode($pass), [235]);
            smtp_cmd($fp, 'MAIL FROM:<' . $fromEmail . '>', [250]);
            smtp_cmd($fp, 'RCPT TO:<' . $toEmail . '>', [250, 251]);
            smtp_cmd($fp, 'DATA', [354]);
            fwrite($fp, str_replace("\r\n.", "\r\n..", $rawMessage) . "\r\n.\r\n");
            $dataResp = smtp_read_reply($fp);
            if ((int) substr($dataResp, 0, 3) !== 250) {
                throw new RuntimeException('SMTP DATA rejected: ' . trim($dataResp));
            }
            @fwrite($fp, "QUIT\r\n");
            fclose($fp);
            return ['ok' => true, 'via' => 'smtp'];
        } catch (Throwable $e) {
            @fclose($fp);
            return ['ok' => false, 'error' => $e->getMessage()];
        }
    }

    // Fallback to Hostinger's built-in PHP mail()
    $mailHeaders = "From: {$fromHeader}\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=UTF-8\r\n";
    $sent = @mail($toEmail, $safeSubject, $htmlBody, $mailHeaders);
    return $sent ? ['ok' => true, 'via' => 'mail'] : ['ok' => false, 'unconfigured' => true, 'error' => 'SMTP credentials not configured'];
}

function jiajan_render_order_email_html(array $order, string $headline, string $intro, array $reviewLinks = []): string {
    $e = fn($v) => htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8');
    $orderNum = (string) ($order['order_number'] ?? $order['orderNumber'] ?? '');
    $orderUrl = jiajan_order_link($orderNum);
    $items = is_array($order['items_json'] ?? null)
        ? $order['items_json']
        : (json_decode((string) ($order['items_json'] ?? '[]'), true) ?: []);

    $rowsHtml = '';
    foreach ($items as $it) {
        $lineTotal = (int) ($it['price'] ?? 0) * (int) ($it['qty'] ?? 1);
        $rowsHtml .= '<tr>'
            . '<td style="padding:8px 0;border-bottom:1px solid #eadfd9;">' . $e(($it['name'] ?? '') . ' (' . ($it['weight'] ?? '') . ')') . ' &times; ' . (int) ($it['qty'] ?? 1) . '</td>'
            . '<td style="padding:8px 0;border-bottom:1px solid #eadfd9;text-align:right;font-weight:600;">&#8377;' . $lineTotal . '</td>'
            . '</tr>';
    }

    $subtotal = (int) ($order['subtotal'] ?? 0);
    $shipFee = $order['shipping_fee'] !== null ? (int) $order['shipping_fee'] : 0;
    $grand = (int) ($order['grand_total'] ?? ($subtotal + $shipFee));
    $payLabel = (($order['payment_mode'] ?? 'prepaid') === 'cod')
        ? 'Cash on Delivery (COD)'
        : 'Paid via Razorpay' . (!empty($order['razorpay_payment_id']) ? ' (' . $order['razorpay_payment_id'] . ')' : '');
    $addressLine = trim(($order['address'] ?? '') . ', ' . ($order['town'] ?? '') . ', ' . ($order['state'] ?? 'Kerala') . ' - PIN ' . ($order['pin'] ?? ''), ', ');

    $trackingBlock = '';
    if (!empty($order['awb_code'])) {
        $awb = (string) $order['awb_code'];
        $courier = (string) ($order['courier_name'] ?? 'Shiprocket Courier');
        $pickup = !empty($order['pickup_scheduled_date']) ? ' · Pickup: ' . $order['pickup_scheduled_date'] : '';
        $trackingBlock = '<div style="background:#e8f5ec;color:#14532d;padding:12px 14px;border-radius:6px;margin:16px 0;font-size:14px;">'
            . '<strong>Courier:</strong> ' . $e($courier) . ' &middot; <strong>AWB:</strong> ' . $e($awb) . $e($pickup)
            . '</div>';
    }

    $reviewBlock = '';
    if (!empty($reviewLinks)) {
        $reviewBlock = '<div style="background:#fdf8f0;border:1px solid #e7d5b5;border-radius:8px;padding:16px;margin:18px 0;">'
            . '<p style="margin:0 0 10px;font-size:14px;font-weight:700;color:#2b1613;">How did you like your JiaJan products? Leave a verified review:</p>';
        foreach ($reviewLinks as $r) {
            $reviewBlock .= '<p style="margin:6px 0;"><a href="' . $e($r['url'] ?? $orderUrl) . '" style="color:#5e3523;font-weight:600;text-decoration:underline;">&#9733; Review ' . $e($r['name'] ?? 'product') . '</a></p>';
        }
        $reviewBlock .= '</div>';
    }

    return '<!doctype html><html><body style="margin:0;padding:24px;background:#f6efed;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#2b1613;">'
        . '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e6d8d2;border-radius:10px;padding:28px;">'
        . '<p style="margin:0 0 6px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#7a5a50;">JiaJan Herbal Care · Perumbavoor</p>'
        . '<h1 style="margin:0 0 10px;font-size:24px;color:#2b1613;">' . $e($headline) . '</h1>'
        . '<p style="margin:0 0 18px;font-size:15px;line-height:1.5;color:#57413b;">' . $e($intro) . '</p>'
        . '<p style="margin:0 0 12px;font-size:14px;"><strong>Order #:</strong> ' . $e($orderNum) . '<br><strong>Payment:</strong> ' . $e($payLabel) . '<br><strong>Deliver to:</strong> ' . $e($addressLine) . '</p>'
        . $trackingBlock
        . $reviewBlock
        . '<table style="width:100%;border-collapse:collapse;font-size:14px;margin:16px 0;">'
        . $rowsHtml
        . '<tr><td style="padding:8px 0;color:#6e564e;">Subtotal</td><td style="padding:8px 0;text-align:right;">&#8377;' . $subtotal . '</td></tr>'
        . '<tr><td style="padding:8px 0;color:#6e564e;">Delivery fee</td><td style="padding:8px 0;text-align:right;">' . ($shipFee === 0 ? 'Free' : '&#8377;' . $shipFee) . '</td></tr>'
        . '<tr><td style="padding:10px 0;border-top:2px solid #2b1613;font-size:16px;font-weight:700;">Total</td><td style="padding:10px 0;border-top:2px solid #2b1613;text-align:right;font-size:16px;font-weight:700;">&#8377;' . $grand . '</td></tr>'
        . '</table>'
        . '<p style="margin:22px 0 0;"><a href="' . $e($orderUrl) . '" style="display:inline-block;background:#5e3523;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:600;font-size:14px;">View Order &amp; Track Parcel</a></p>'
        . '<p style="margin:22px 0 0;font-size:12px;color:#8a726a;">Handmade in small batches in Perumbavoor, Kerala. Need help? Reply on WhatsApp +91 75588 88422.</p>'
        . '</div></body></html>';
}

function jiajan_send_customer_order_email(array $order, string $event = 'confirmed', array $reviewLinks = []): array {
    $email = trim((string) ($order['email'] ?? ''));
    if ($email === '') {
        return ['ok' => false, 'skipped' => true];
    }
    $orderNum = (string) ($order['order_number'] ?? '');
    $name = (string) ($order['customer_name'] ?? 'Customer');

    if ($event === 'shipped') {
        $subject = "Your JiaJan order #{$orderNum} is on its way!";
        $headline = 'Your parcel is on its way';
        $intro = "Hi {$name}, the courier has picked up your JiaJan order #{$orderNum}. Track your parcel live below.";
    } elseif ($event === 'ready_to_pickup') {
        $subject = "Your JiaJan order #{$orderNum} is ready for courier pickup!";
        $headline = 'Your parcel is packed & scheduled for pickup';
        $intro = "Hi {$name}, your JiaJan order #{$orderNum} is packed and our delivery partner will pick it up. Track your parcel live below.";
    } elseif ($event === 'delivered') {
        $subject = "Delivered: Your JiaJan order #{$orderNum} — share your review!";
        $headline = 'Your JiaJan order has been delivered';
        $intro = "Hi {$name}, thank you for ordering handmade herbal care from JiaJan! We would love to hear your verified review.";
    } else {
        $subject = "Order Confirmed: JiaJan #{$orderNum}";
        $headline = 'Thank you — your order is confirmed!';
        $intro = "Hi {$name}, we have received your order #{$orderNum} and will pack it fresh in Perumbavoor for courier pickup.";
    }

    $html = jiajan_render_order_email_html($order, $headline, $intro, $event === 'delivered' ? $reviewLinks : []);
    return jiajan_send_html_email($email, $subject, $html);
}
