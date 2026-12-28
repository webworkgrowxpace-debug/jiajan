<?php
declare(strict_types=1);

require_once __DIR__ . '/config.php';

function jiajan_db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $host = jiajan_env('DB_HOST', 'localhost');
    $name = jiajan_env('DB_NAME', '');
    $user = jiajan_env('DB_USER', '');
    $pass = jiajan_env('DB_PASS', '');

    if ($name === '' || $user === '') {
        jiajan_json(['error' => 'Database is not configured on the server.'], 500);
    }

    $dsn = "mysql:host={$host};dbname={$name};charset=utf8mb4";
    for ($try = 1; ; $try++) {
        try {
            $pdo = new PDO($dsn, $user, $pass, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]);
            break;
        } catch (PDOException $e) {
            // In a rush the database can be out of free connections for a moment.
            if ($try >= 4) {
                error_log('JiaJan database: ' . $e->getMessage());
                header('Retry-After: 3');
                jiajan_json(['error' => 'The shop is very busy right now. Please try again in a few seconds.', 'busy' => true], 503);
            }
            usleep(random_int(150, 450) * 1000);
        }
    }
    $pdo->exec("SET time_zone = '+05:30'");
    jiajan_upgrade_tables($pdo);
    return $pdo;
}

/**
 * Adds the newer columns to a database that was imported from an older schema.sql.
 * On an up-to-date database this is one tiny query.
 */
function jiajan_upgrade_tables(PDO $pdo): void {
    try {
        $pdo->query('SELECT u.session_version, o.tracked_at, r.fee_json FROM users u, orders o, courier_rates r LIMIT 0');
        return;
    } catch (PDOException) {
        // Older database: upgrade below.
    }
    if (!jiajan_lock($pdo, 'upgrade', 60)) {
        return;
    }
    try {
        $has = function (string $table, string $column) use ($pdo): bool {
            $stmt = $pdo->prepare('SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
            $stmt->execute([$table, $column]);
            return (int) $stmt->fetchColumn() > 0;
        };
        if (!$has('users', 'session_version')) {
            $pdo->exec('ALTER TABLE users ADD COLUMN phone_verified_at DATETIME DEFAULT NULL, ADD COLUMN session_version INT UNSIGNED NOT NULL DEFAULT 0');
        }
        if (!$has('orders', 'tracked_at')) {
            $pdo->exec(
                'ALTER TABLE orders
                   ADD COLUMN request_id VARCHAR(64) DEFAULT NULL,
                   ADD COLUMN confirmation_sent_at DATETIME DEFAULT NULL,
                   ADD COLUMN tracked_at DATETIME DEFAULT NULL,
                   ADD UNIQUE KEY uniq_orders_request (request_id),
                   ADD INDEX idx_orders_phone (phone),
                   ADD INDEX idx_orders_unsent (confirmation_sent_at, updated_at)'
            );
            // Orders from before the upgrade already got their messages.
            $pdo->exec('UPDATE orders SET confirmation_sent_at = created_at, updated_at = updated_at WHERE confirmation_sent_at IS NULL');
        }
        $pdo->exec(
            'CREATE TABLE IF NOT EXISTS courier_rates (
               rate_key CHAR(64) PRIMARY KEY,
               fee_json TEXT NOT NULL,
               fetched_at DATETIME NOT NULL
             ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
        );
    } finally {
        jiajan_unlock($pdo, 'upgrade');
    }
}

/** A named lock shared by all visitors of this shop. Gone by itself if the request dies. */
function jiajan_lock(PDO $pdo, string $name, int $waitSeconds): bool {
    $stmt = $pdo->prepare("SELECT GET_LOCK(CONCAT(LEFT(DATABASE(), 24), '.', ?), ?)");
    $stmt->execute([$name, $waitSeconds]);
    return (int) $stmt->fetchColumn() === 1;
}

function jiajan_unlock(PDO $pdo, string $name): void {
    $pdo->prepare("SELECT RELEASE_LOCK(CONCAT(LEFT(DATABASE(), 24), '.', ?))")->execute([$name]);
}

function jiajan_load_catalog(PDO $pdo, bool $includeInactive = false): array {
    $where = $includeInactive ? '' : 'WHERE is_active = 1';
    $products = $pdo->query("SELECT * FROM products {$where} ORDER BY sort_order ASC, id ASC")->fetchAll();
    if (!$products) {
        return [];
    }

    $variantsRows = $pdo->query('SELECT * FROM product_variants ORDER BY sort_order ASC, sku ASC')->fetchAll();
    $mediaRows = $pdo->query('SELECT * FROM product_media ORDER BY sort_order ASC, id ASC')->fetchAll();

    $variantsByProd = [];
    foreach ($variantsRows as $v) {
        $variantsByProd[(int) $v['product_id']][] = [
            'sku' => $v['sku'],
            'weight' => $v['weight_label'],
            'price' => $v['price'] !== null ? (int) $v['price'] : null,
            'view' => $v['view_id'] ?: null,
            'inStock' => (bool) $v['in_stock'],
            'shipping' => [
                'weightGrams' => (int) $v['weight_grams'],
                'length' => (float) $v['length_cm'],
                'breadth' => (float) $v['breadth_cm'],
                'height' => (float) $v['height_cm'],
            ],
        ];
    }

    $mediaByProd = [];
    foreach ($mediaRows as $m) {
        $mediaByProd[(int) $m['product_id']][] = [
            'id' => $m['view_id'],
            'label' => $m['label'],
            'url960' => $m['url_960'],
            'url480' => $m['url_480'],
            'isMain' => (bool) $m['is_main'],
        ];
    }

    $out = [];
    foreach ($products as $p) {
        $pid = (int) $p['id'];
        $views = $mediaByProd[$pid] ?? [];
        $main = null;
        foreach ($views as $vw) {
            if ($vw['isMain']) {
                $main = $vw['id'];
                break;
            }
        }
        if ($main === null && count($views) > 0) {
            $main = $views[0]['id'];
        }

        $out[] = [
            'id' => $pid,
            'slug' => $p['slug'],
            'name' => $p['name'],
            'short' => $p['short_name'] ?: undefined_or_null(),
            'kind' => $p['kind'],
            'range' => $p['range_id'],
            'type' => $p['type'],
            'tagline' => $p['tagline'],
            'about' => $p['about'] ?: null,
            'color' => $p['color'],
            'isActive' => (bool) $p['is_active'],
            'sortOrder' => (int) $p['sort_order'],
            'plants' => json_decode((string) $p['plants_json'], true) ?: [],
            'claims' => json_decode((string) $p['claims_json'], true) ?: [],
            'details' => json_decode((string) $p['details_json'], true) ?: [],
            'variants' => $variantsByProd[$pid] ?? [],
            'media' => [
                'bg' => $p['bg_color'],
                'main' => $main,
                'cutout' => ($p['cutout_width'] && $p['cutout_height'])
                    ? ['width' => (int) $p['cutout_width'], 'height' => (int) $p['cutout_height']]
                    : null,
                'film' => (bool) $p['has_film'],
                'views' => array_map(
                    fn($vw) => [
                        'id' => $vw['id'],
                        'label' => $vw['label'],
                        'url960' => $vw['url960'],
                        'url480' => $vw['url480'],
                    ],
                    $views
                ),
            ],
        ];
    }

    return $out;
}

function undefined_or_null(): null {
    return null;
}

function jiajan_shipping_settings(PDO $pdo): array {
    $row = $pdo->query('SELECT * FROM shipping_settings WHERE id = 1')->fetch();
    if (!$row) {
        return [
            'pickupPincode' => jiajan_env('PICKUP_PINCODE', '683550'),
            'packagingTareGrams' => (int) jiajan_env('PACKAGING_TARE_GRAMS', '60'),
            'freeShippingThreshold' => (int) jiajan_env('FREE_SHIPPING_THRESHOLD', '0'),
            'courierMode' => 'cheapest',
            'codEnabled' => true,
        ];
    }
    return [
        'pickupPincode' => (string) $row['pickup_pincode'],
        'packagingTareGrams' => (int) $row['packaging_tare_grams'],
        'freeShippingThreshold' => (int) $row['free_shipping_threshold'],
        'courierMode' => (string) $row['courier_mode'],
        'codEnabled' => (bool) $row['cod_enabled'],
    ];
}
