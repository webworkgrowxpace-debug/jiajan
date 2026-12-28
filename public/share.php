<?php
declare(strict_types=1);

/**
 * Dynamic Open Graph / WhatsApp Link Preview Renderer for JiaJan (/product/<slug>).
 * Injects live absolute https:// og:image, og:title (with live price & sizes),
 * and og:description into index.html so WhatsApp, Facebook, Telegram, and iMessage
 * ALWAYS render the product photo and full details on any deployed domain.
 */

require_once __DIR__ . '/api/config.php';
require_once __DIR__ . '/api/db.php';

$slug = preg_replace('/[^a-z0-9-]/', '', strtolower((string) ($_GET['slug'] ?? '')));
$scheme = jiajan_is_https() ? 'https' : 'http';
$host = $_SERVER['HTTP_HOST'] ?? 'jiajan.in';
$baseUrl = rtrim(trim(jiajan_env('SITE_URL')), '/') ?: ($scheme . '://' . $host);

$htmlPath = __DIR__ . '/index.html';
$productHtmlPath = $slug !== '' ? __DIR__ . '/product/' . $slug . '/index.html' : '';
if ($productHtmlPath !== '' && is_file($productHtmlPath)) {
    $html = file_get_contents($productHtmlPath);
} elseif (is_file($htmlPath)) {
    $html = file_get_contents($htmlPath);
} else {
    http_response_code(404);
    echo 'Not found';
    exit;
}

$e = static fn(string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');

$title = null;
$desc = null;
$imgPath = null;
$pageUrl = $baseUrl . ($slug !== '' ? '/product/' . rawurlencode($slug) : '/');

if ($slug !== '') {
    try {
        $pdo = jiajan_db();
        $stmt = $pdo->prepare('SELECT * FROM products WHERE slug = ? LIMIT 1');
        $stmt->execute([$slug]);
        if ($prod = $stmt->fetch()) {
            $vStmt = $pdo->prepare('SELECT weight_label, price FROM product_variants WHERE product_id = ? ORDER BY sort_order ASC');
            $vStmt->execute([(int) $prod['id']]);
            $variants = $vStmt->fetchAll();

            $prices = array_values(array_filter(array_map(fn($v) => $v['price'] !== null ? (int) $v['price'] : null, $variants), fn($x) => $x !== null));
            $sizes = implode(' / ', array_map(fn($v) => (string) $v['weight_label'], $variants));
            $priceStr = '';
            if (!empty($prices)) {
                $minP = min($prices);
                $priceStr = (count($prices) > 1 ? 'from ' : '') . '₹' . number_format($minP);
            }

            $name = trim((string) $prod['name']);
            $type = trim((string) ($prod['type'] ?? ''));
            $full = ($type !== '' && stripos($name, $type) === false) ? "{$name} {$type}" : $name;
            $title = $full . ($priceStr !== '' ? " — {$priceStr}" : '') . ($sizes !== '' ? " ({$sizes})" : '') . ' · JiaJan';

            $claims = json_decode((string) ($prod['claims_json'] ?? '[]'), true) ?: [];
            $tagline = trim((string) ($prod['tagline'] ?? ''));
            $about = trim((string) ($prod['about'] ?? ''));
            $extra = $about !== '' ? $about : implode(' · ', array_slice($claims, 0, 3));
            $desc = trim(implode(' ', array_filter([
                $tagline,
                $extra,
                trim("{$sizes}" . ($priceStr !== '' ? " · {$priceStr}" : '') . '. Handmade by JiaJan in Perumbavoor. Order online (Razorpay / COD).'),
            ])));
            if (mb_strlen($desc) > 280) {
                $desc = mb_substr($desc, 0, 277) . '…';
            }

            $shareRel = "/media/products/{$slug}/jiajan-{$slug}-share.jpg";
            if (is_file(__DIR__ . $shareRel)) {
                $imgPath = $shareRel;
            } else {
                $mStmt = $pdo->prepare('SELECT url_960 FROM product_media WHERE product_id = ? ORDER BY is_main DESC, sort_order ASC LIMIT 1');
                $mStmt->execute([(int) $prod['id']]);
                $imgPath = (string) ($mStmt->fetchColumn() ?: '/media/scenes/jiajan-share.jpg');
            }
        }
    } catch (Throwable) {
        // Fallback to static pre-rendered tags below and make image URL absolute
    }
}

if ($title !== null && $desc !== null && $imgPath !== null) {
    $absImg = str_starts_with($imgPath, 'http') ? $imgPath : ($baseUrl . $imgPath);
    $imgType = str_ends_with(strtolower($imgPath), '.webp') ? 'image/webp' : (str_ends_with(strtolower($imgPath), '.png') ? 'image/png' : 'image/jpeg');
    $ogBlock = implode("\n    ", [
        '<title>' . $e($title) . '</title>',
        '<meta name="description" content="' . $e($desc) . '" />',
        '<link rel="canonical" href="' . $e($pageUrl) . '" />',
        '<meta property="og:url" content="' . $e($pageUrl) . '" />',
        '<meta property="og:site_name" content="JiaJan" />',
        '<meta property="og:type" content="product" />',
        '<meta property="og:title" content="' . $e($title) . '" />',
        '<meta property="og:description" content="' . $e($desc) . '" />',
        '<meta property="og:image" content="' . $e($absImg) . '" />',
        '<meta property="og:image:type" content="' . $e($imgType) . '" />',
        '<meta property="og:image:width" content="960" />',
        '<meta property="og:image:height" content="1200" />',
        '<meta name="twitter:card" content="summary_large_image" />',
        '<meta name="twitter:title" content="' . $e($title) . '" />',
        '<meta name="twitter:description" content="' . $e($desc) . '" />',
        '<meta name="twitter:image" content="' . $e($absImg) . '" />',
    ]);
    // Strip existing title + og/twitter/description tags before injecting fresh absolute tags
    $html = preg_replace('/<title>.*?<\/title>/is', '', $html) ?? $html;
    $html = preg_replace('/<meta\s+(?:name="(?:description|twitter:[^"]+)"|property="og:[^"]+")[^>]*>/i', '', $html) ?? $html;
    $html = preg_replace('/<link\s+rel="canonical"[^>]*>/i', '', $html) ?? $html;
    $html = str_replace('<head>', "<head>\n    " . $ogBlock, $html);
} else {
    // Still convert relative og:image="/..." to absolute https://... for WhatsApp crawlers
    $html = preg_replace(
        '/(property="og:image"|name="twitter:image")\s+content="(\/[^"]+)"/i',
        '$1 content="' . $e($baseUrl) . '$2"',
        $html
    ) ?? $html;
}

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: public, max-age=300');
echo $html;
