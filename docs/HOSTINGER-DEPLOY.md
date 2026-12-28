# Deploying JiaJan on Hostinger Unlimited (PHP 8 + MySQL)

Everything runs natively on your Hostinger ₹249/mo Unlimited Shared Hosting plan — **₹0 extra monthly server cost**.

---

## 1. Create MySQL Database in Hostinger hPanel
1. Go to **hPanel → Databases → Management** and create a new MySQL database + user (note down `DB_NAME`, `DB_USER`, `DB_PASS`).
2. Open **phpMyAdmin** for that database:
   - Import **`database/schema.sql`** first (creates all tables including Razorpay, WhatsApp, and Shiprocket AWB/pickup columns).
   - Import **`database/seed.sql`** second (loads all 38 products, variants, weights, and photos).
   - Products already in that database? Import **`database/upgrade-2026-12-23-labels.sql`** once instead: it adds the products and label pictures from the label PDFs and sets the face wash to ₹120, and keeps your other prices, stock and orders.
   - Already have a live database from an older version? Do not import again. Just upload the new files: the first visit adds the new columns and tables by itself and keeps all orders and accounts.

---

## 2. Create Server-Only Config File (Outside `public_html/`)
In **hPanel → File Manager**, go one level **above** `public_html/` (i.e. `/domains/yourdomain.com/`) and create **`jiajan-config.env`** (copy from `.env.example`):

```env
# MySQL
DB_HOST=localhost
DB_NAME=u123456789_jiajan
DB_USER=u123456789_admin
DB_PASS=your-mysql-password

# Shiprocket: same account as Mama Coco. Copy these three lines from mamacoco-config.env
SHIPROCKET_EMAIL=your-shiprocket-api-user@example.com
SHIPROCKET_PASSWORD=your-shiprocket-api-password
# Exact Pickup Address nickname from Shiprocket -> Settings -> Pickup Addresses
SHIPROCKET_PICKUP_LOCATION=Primary
PICKUP_PINCODE=683550
PACKAGING_TARE_GRAMS=60
FREE_SHIPPING_THRESHOLD=0

# Razorpay: same account as Mama Coco. Copy the key id and key secret from mamacoco-config.env
RAZORPAY_KEY_ID=rzp_live_xxxxxxxxxxxxxx
RAZORPAY_KEY_SECRET=your-razorpay-key-secret
RAZORPAY_WEBHOOK_SECRET=your-razorpay-webhook-secret

# Meta WhatsApp Cloud API (Owner "Ready to Pick Up" notification + Webhook)
WHATSAPP_ACCESS_TOKEN=EAAG...permanent-system-user-token
WHATSAPP_PHONE_NUMBER_ID=123456789012345
# Required: without it the "Ready to Pick Up" button is refused, so nobody else can book your courier
WHATSAPP_APP_SECRET=your-meta-app-secret
WHATSAPP_VERIFY_TOKEN=jiajan_wa_verify_2026
OWNER_WHATSAPP_NUMBER=917558888422
# Optional: approved Utility template name (recommended so alerts work 24/7)
WHATSAPP_ORDER_TEMPLATE=jiajan_new_order_pickup

# Admin
ADMIN_EMAIL=your-admin-email@example.com
# Only somebody who signs up with this exact password can become admin
ADMIN_PASSWORD=choose-a-long-password

# Customer Email Order Receipts (Hostinger free mailbox -> smtp.hostinger.com:465)
SITE_URL=https://yourdomain.com
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_USER=orders@yourdomain.com
SMTP_PASS=your-mailbox-password
MAIL_FROM=orders@yourdomain.com
MAIL_FROM_NAME=JiaJan Herbal Care
```

---

## 3. Build & Upload `dist/` to `public_html/`
1. Set your live domain in `site.config.js` (e.g. `export const SITE_URL = 'https://jiajan.in'`).
2. Run `npm run build` locally.
3. Upload everything inside **`dist/`** into Hostinger's **`public_html/`** (automatically includes `.htaccess`, `api/*.php`, and `media/`).
4. In **hPanel → Advanced → PHP Configuration**, select **PHP 8.1+**.

---

## 4. Connect Razorpay Webhook (Safety Net)
1. In **Razorpay Dashboard → Account & Settings → Webhooks → Add New Webhook**:
   - **Webhook URL:** `https://yourdomain.com/api/razorpay-webhook.php`
   - **Secret:** Same string as `RAZORPAY_WEBHOOK_SECRET`
   - **Active Events:** Check **`payment.captured`**
2. The Razorpay account is shared with Mama Coco, so keep the Mama Coco webhook and add this one as a second webhook. Each site ignores payments that are not its own (JiaJan orders start with `JJ-`, Mama Coco orders with `MC-`).

---

## 5. Connect Meta WhatsApp Cloud API ("Ready to Pick Up" Button → Shiprocket)
1. Go to [developers.facebook.com](https://developers.facebook.com) → Create a **Business App** → Add **WhatsApp**.
2. Generate a **Permanent System User Token** (`whatsapp_business_messaging` permission) and copy `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and `WHATSAPP_APP_SECRET` into `jiajan-config.env`.
3. **Connect the Webhook** (Meta App → WhatsApp → Configuration → Webhook → Edit):
   - **Callback URL:** `https://yourdomain.com/api/whatsapp-webhook.php`
   - **Verify Token:** Same value as `WHATSAPP_VERIFY_TOKEN` (`jiajan_wa_verify_2026`)
   - Click **Verify and Save**, then subscribe to the **`messages`** webhook field.
4. **Create the 24/7 Utility Template (Recommended)** (WhatsApp Manager → Message Templates → Create Template → **Utility**, Name: `jiajan_new_order_pickup`, Language: `English`):
   - **Body:**
     ```
     New JiaJan Order Confirmed!
     Order: #{{1}}
     Customer: {{2}}
     Address: {{3}}
     Items: {{4}}
     Total: {{5}}
     ```
   - **Button:** Add 1 **Quick Reply** button titled **`Ready to Pick Up`**
   - Once approved (usually 1–5 minutes), set `WHATSAPP_ORDER_TEMPLATE=jiajan_new_order_pickup`.
   - *(When you tap **Ready to Pick Up** on WhatsApp, Meta immediately calls `/api/whatsapp-webhook.php` → creates the Shiprocket shipment → assigns AWB → schedules courier pickup → replies back on WhatsApp with the AWB tracking number & printable Label PDF link!)*
5. **Create the WhatsApp Login OTP Template (Recommended for 24/7 Customer OTP Login):**
   - In **WhatsApp Manager → Message Templates → Create Template → Authentication**, name it `jiajan_login_otp` (Language: `English`), select **Copy code** button, and set `WHATSAPP_OTP_TEMPLATE=jiajan_login_otp` in `jiajan-config.env`.
   - Customers can now sign in with just their 10-digit WhatsApp number + 6-digit OTP!

---

## 6. Create Your Admin Account
1. Visit `https://yourdomain.com/account` and sign up using the exact email in `ADMIN_EMAIL` and the exact password in `ADMIN_PASSWORD` (auto-promoted to `admin`). Do this before you share the shop link.
2. Open `https://yourdomain.com/admin` to edit product prices, gross weights (g), box dimensions (cm), view live integration statuses, and also trigger **Ready to Pick Up** directly from the Orders tab.
