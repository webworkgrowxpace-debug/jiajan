<?php
declare(strict_types=1);

require_once __DIR__ . '/flow.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    jiajan_json(['error' => 'Method not allowed'], 405);
}

try {
    $pdo = jiajan_db();
    $products = jiajan_load_catalog($pdo, false);
    $settings = jiajan_shipping_settings($pdo);
    // Shop visits also send messages that are still waiting and check parcels that are on their way.
    jiajan_json_then([
        'products' => $products,
        'shippingSettings' => [
            'pickupPincode' => $settings['pickupPincode'],
            'packagingTareGrams' => $settings['packagingTareGrams'],
            'freeShippingThreshold' => $settings['freeShippingThreshold'],
            'codEnabled' => $settings['codEnabled'],
        ],
    ], 200, fn() => jiajan_after_reply($pdo));
} catch (Throwable $e) {
    error_log('JiaJan catalog: ' . $e->getMessage());
    jiajan_json(['error' => 'Could not load catalog'], 500);
}
