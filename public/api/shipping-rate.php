<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jiajan_json(['error' => 'Method not allowed'], 405);
}

$body = jiajan_read_json();
$pin = trim((string) ($body['deliveryPostcode'] ?? ''));
if (!preg_match('/^[1-9]\d{5}$/', $pin)) {
    jiajan_json(['error' => 'Please enter a valid 6-digit Indian PIN code.'], 400);
}

try {
    $pdo = jiajan_db();
    $settings = jiajan_shipping_settings($pdo);
    // Weights, sizes and prices come from the database, never from the browser.
    $cart = jiajan_read_cart($pdo, is_array($body['items'] ?? null) ? $body['items'] : [], $settings, false);
    $weights = [
        'appliedWeightKg' => $cart['appliedWeightKg'],
        'actualWeightKg' => $cart['actualWeightKg'],
        'volumetricWeightKg' => $cart['volumetricWeightKg'],
    ];

    $quote = jiajan_quote($pdo, $cart, $settings, $pin, $settings['codEnabled'] && !empty($body['cod']));
    if (!$quote['serviceable']) {
        jiajan_json($quote + $weights);
    }
    jiajan_json([
        'serviceable' => true,
        'rate' => $quote['fee'],
        'baseRate' => (int) $quote['rate'],
        'freeShippingApplied' => $quote['freeApplied'],
        'freeShippingThreshold' => $settings['freeShippingThreshold'],
        'courierName' => $quote['courierName'],
        'etd' => $quote['etd'],
        'estimatedDays' => $quote['estimatedDays'],
        'dimensions' => ['length' => $cart['length'], 'breadth' => $cart['breadth'], 'height' => $cart['height']],
        'codEnabled' => $settings['codEnabled'],
    ] + $weights);
} catch (RuntimeException $e) {
    if ($e->getMessage() === 'SHIPROCKET_NOT_CONFIGURED') {
        jiajan_json([
            'serviceable' => null,
            'unconfigured' => true,
            'message' => 'Shiprocket API credentials are not configured yet on the server.',
        ], 503);
    }
    error_log('JiaJan courier fee: ' . $e->getMessage());
    jiajan_json([
        'serviceable' => null,
        'busy' => true,
        'error' => 'Could not get the delivery fee from the courier just now. Please try again in a minute.',
    ], $e->getCode() === 429 ? 503 : 502);
} catch (Throwable $e) {
    error_log('JiaJan courier fee: ' . $e->getMessage());
    jiajan_json(['error' => 'Server error while calculating shipping.'], 500);
}
