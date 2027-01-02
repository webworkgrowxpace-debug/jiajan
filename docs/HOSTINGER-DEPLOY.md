# Deploying JiaJan on Hostinger (Node.js + MySQL)

The website and the API are one Node.js program (`server/index.js`). It runs on Hostinger's Web and Cloud plans, also on Unlimited, so no extra server is needed.

---

## 1. Create the Node.js App
1. **hPanel → Websites → Add Website → Node.js Apps**. Choose **Import Git Repository** and pick the JiaJan repository, branch `main`.
2. Check the build settings:

| Setting | Value |
| --- | --- |
| Application type | Express |
| Node version | 24 (22 also works) |
| Package manager | npm |
| Build script | `build` |
| Output directory | leave empty |
| Entry file | `server/index.js` |

3. Add the environment variables from step 3 **before** the first deployment, then press **Deploy**.

After that, every push to `main` updates the live site by itself. If a build fails, the old version stays online.

---

## 2. Create the MySQL Database
1. Open the new app in hPanel → **Databases** → **Hostinger MySQL → Create**. Name the database and its user, save the password that is shown, tick the box and press **Add to app**. Hostinger then adds `DATABASE_URL` to the app by itself, and the shop uses it. No `DB_` setting is needed.
2. Open **phpMyAdmin** for that database:
   - Import **`database/schema.sql`** first (creates all tables).
   - Import **`database/seed.sql`** second (loads all 38 products, variants, weights, and photos).
   - Products already in that database? Import **`database/upgrade-2026-12-23-labels.sql`** once instead: it adds the products and label pictures from the label PDFs and sets the face wash to ₹120, and keeps your other prices, stock and orders.
   - Already have a live database from an older version? Do not import again. The first visit adds the new columns and tables by itself and keeps all orders and accounts.

---

## 3. Environment Variables
Add these in the app's **Environment variables** screen. They stay on the server and never go to Git. Saving them starts a new deployment.

```env
# The live address, no slash at the end. Links in WhatsApp and email messages use it.
SITE_URL=https://yourdomain.com

# MySQL: leave these four out when the app has DATABASE_URL (step 2). DATABASE_URL wins when both are there.
# Not "localhost": Hostinger's database refuses that for Node.js
DB_HOST=127.0.0.1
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
# The first sign-in with this email and password makes the owner's account
ADMIN_PASSWORD=choose-a-long-password

# Order emails, and the code that new customers get when they create an account with email (Hostinger free mailbox -> smtp.hostinger.com:465)
# New customers choose email or WhatsApp for the code. With only one of the two set up, that one is used; with none, an account is made without a code
SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_USER=orders@yourdomain.com
SMTP_PASS=your-mailbox-password
MAIL_FROM=orders@yourdomain.com
MAIL_FROM_NAME=JiaJan Herbal Care
```

Photos that you upload in Admin are kept in the database, so an update never deletes them.

---

## 4. Connect Razorpay Webhook (Safety Net)
1. In **Razorpay Dashboard → Account & Settings → Webhooks → Add New Webhook**:
   - **Webhook URL:** `https://yourdomain.com/api/razorpay-webhook`
   - **Secret:** Same string as `RAZORPAY_WEBHOOK_SECRET`
   - **Active Events:** Check **`payment.captured`**
2. The Razorpay account is shared with Mama Coco, so keep the Mama Coco webhook and add this one as a second webhook. Each site ignores payments that are not its own (JiaJan orders start with `JJ-`, Mama Coco orders with `MC-`).
3. The site also asks Razorpay by itself, once a minute, about online orders that are not paid yet (for three days). So an order becomes paid even if the webhook is missing, as long as the payment shows as **Captured** in Razorpay.

---

## 5. Connect Meta WhatsApp Cloud API ("Ready to Pick Up" Button → Shiprocket)
1. Go to [developers.facebook.com](https://developers.facebook.com) → Create a **Business App** → Add **WhatsApp**.
2. Generate a **Permanent System User Token** (`whatsapp_business_messaging` permission) and copy `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and `WHATSAPP_APP_SECRET` into the environment variables.
3. **Connect the Webhook** (Meta App → WhatsApp → Configuration → Webhook → Edit):
   - **Callback URL:** `https://yourdomain.com/api/whatsapp-webhook`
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
   - *(When you tap **Ready to Pick Up** on WhatsApp, Meta immediately calls `/api/whatsapp-webhook` → creates the Shiprocket shipment → assigns AWB → schedules courier pickup → replies back on WhatsApp with the AWB tracking number & printable Label PDF link!)*
5. **Create the WhatsApp Login OTP Template (Recommended for 24/7 Customer OTP Login):**
   - In **WhatsApp Manager → Message Templates → Create Template → Authentication**, name it `jiajan_login_otp` (Language: `English`), select **Copy code** button, and set `WHATSAPP_OTP_TEMPLATE=jiajan_login_otp` in the environment variables.
   - Customers can now sign in with just their 10-digit WhatsApp number + 6-digit OTP! New customers can also choose WhatsApp for the code when they create an account.

---

## 6. Create Your Admin Account
1. Visit `https://yourdomain.com/account` and sign in with the exact email in `ADMIN_EMAIL` and the exact password in `ADMIN_PASSWORD`. The first sign-in makes the owner's account. Changing `ADMIN_PASSWORD` later does not change the password of an account that already exists.
2. Open `https://yourdomain.com/admin` to edit product prices, gross weights (g), box dimensions (cm), view live integration statuses, and also trigger **Ready to Pick Up** directly from the Orders tab.

---

## 7. Check the Live Site
1. Open `https://yourdomain.com/admin`: Razorpay, Shiprocket, WhatsApp and Email should all show as connected.
2. Send yourself a product link on WhatsApp: the photo and price should show.
3. If something fails, open the app's **Logs** in hPanel. Every message from the shop starts with `JiaJan`.
