import { HOUSE } from '../data/catalog'
import { POLICIES } from '../data/policies'
import { whatsappLink } from '../lib/order'
import { Link } from '../lib/router'

const Chat = ({ text = `Hello ${HOUSE.brand}, I need help with my order.` }) => (
  <a href={whatsappLink(text)} target="_blank" rel="noreferrer">WhatsApp {HOUSE.phoneDisplay}</a>
)
const Address = () => <address>{HOUSE.addressLines.map((line) => <span key={line}>{line}</span>)}<span>Kerala, India</span></address>

const Contact = () => (
  <>
    <p>For orders, refunds or anything else, WhatsApp is the quickest way to reach us. Please include your order number if you have one.</p>
    <h2>WhatsApp</h2>
    <p><Chat /></p>
    <h2>Phone</h2>
    <p><a href={`tel:${HOUSE.phoneHref}`}>{HOUSE.phoneDisplay}</a></p>
    <h2>Address</h2>
    <Address />
  </>
)

const Shipping = () => (
  <>
    <h2>Where we deliver</h2>
    <p>We deliver across India, to every PIN code our courier partners serve. Checkout tells you if yours is not covered. We do not ship outside India.</p>
    <h2>Delivery fee</h2>
    <p>The fee depends on your PIN code and the weight of your parcel. You see it at checkout before you pay.</p>
    <h2>How long it takes</h2>
    <ul>
      <li><strong>Packing and dispatch:</strong> 1 to 3 days after your order is confirmed.</li>
      <li><strong>Delivery:</strong> usually 3 to 7 days after dispatch.</li>
    </ul>
    <p>Holidays, weather or courier problems can add time. If your order is running late, message us and we will check on it.</p>
    <h2>Tracking</h2>
    <p>Once the courier is booked, the tracking number is shown on your order page.</p>
    <h2>If a delivery fails</h2>
    <p>The courier will try to reach you on the phone number you gave. If a parcel comes back because of a wrong address or no answer, message us and we will arrange what to do next. Sending it again may cost another delivery fee.</p>
  </>
)

const Refunds = () => (
  <>
    <h2>Cancelling an order</h2>
    <p>You can cancel until the courier picks up your parcel. Message us on <Chat text={`Hello ${HOUSE.brand}, I want to cancel my order.`} /> with your order number. If you paid online, you get the full amount back. After pickup an order cannot be cancelled.</p>
    <h2>Returns</h2>
    <p>Because our products are for personal care and hygiene, we cannot take them back once delivered.</p>
    <h2>Damaged, leaking, wrong or missing items</h2>
    <p>Message us within 48 hours of delivery with your order number and photos of the product and its packing. We will send a replacement or refund you for those items, at no cost to you.</p>
    <h2>Parcels that never arrive</h2>
    <p>If the courier loses your parcel, we will send it again or refund you in full.</p>
    <h2>How refunds are paid</h2>
    <p>Refunds for online payments go back to the card, UPI or bank account you paid with. For cash on delivery, we send the refund to your UPI or bank account. Once we approve a refund, it normally reaches you in 5 to 7 working days.</p>
  </>
)

const Terms = () => (
  <>
    <p>This website is run by {HOUSE.brand}, a home business in Kerala, India. By placing an order you agree to these terms.</p>
    <h2>Our products</h2>
    <p>Everything is handmade in small batches, so colour, scent and shape can differ a little from the photos. Read the ingredients on the label and try a little on your skin first. Stop using a product if it irritates you. Our products are not medicines.</p>
    <h2>Prices and payment</h2>
    <p>Prices are in Indian rupees. The delivery fee is added at checkout, before you confirm. You can pay online through Razorpay, or in cash on delivery where it is offered.</p>
    <h2>Your order</h2>
    <p>Your order is accepted when we confirm it. If we cannot make or deliver it, or a price was clearly wrong, we will tell you, cancel it and return anything you paid. Please give a correct address and a phone number that works.</p>
    <h2>Your account and reviews</h2>
    <p>Keep your password and sign-in codes to yourself. Reviews must be honest and polite. We may remove one that is abusive or false.</p>
    <h2>Cancellations, refunds and delivery</h2>
    <p>See <Link to="/refunds">Cancellation &amp; refunds</Link> and our <Link to="/shipping">Shipping policy</Link>. How we handle your details is in our <Link to="/privacy">Privacy policy</Link>.</p>
    <h2>Law</h2>
    <p>These terms follow the laws of India. They do not take away any right you have as a consumer. If something goes wrong, please <Link to="/contact">contact us</Link> first so we can put it right.</p>
  </>
)

// Keep this in step with what the server really stores and sends out.
const Privacy = () => (
  <>
    <p>{HOUSE.brand} runs this website from home in Kerala, India. This page says which personal details we keep, why, and how to have them removed.</p>
    <h2>What we keep</h2>
    <ul>
      <li><strong>Your account:</strong> name, email address, mobile number and saved addresses. Your password is stored scrambled, so we cannot read it.</li>
      <li><strong>Your orders:</strong> what you bought, the delivery name, phone number, email and address, any note you add, and whether it is paid.</li>
      <li><strong>Your reviews:</strong> the rating, your words and your account name. These are shown publicly on the product’s page.</li>
      <li><strong>Sign-in safety:</strong> one-time codes and records of sign-in attempts, stored scrambled and used to stop misuse.</li>
    </ul>
    <p>Card, UPI and bank details go directly to Razorpay. We never see or store them.</p>
    <h2>Why we use it</h2>
    <p>To take payment, pack and deliver your order, send you sign-in codes and order updates by WhatsApp or email, and answer your questions. We do not sell your details.</p>
    <h2>Who else receives it</h2>
    <ul>
      <li><strong>Razorpay</strong>, to take online payments.</li>
      <li><strong>Shiprocket and its couriers</strong>, to deliver your parcel.</li>
      <li><strong>WhatsApp (Meta)</strong>, to send codes and order messages, and to receive the messages you send us there.</li>
      <li><strong>Hostinger</strong>, which hosts this website and its database.</li>
    </ul>
    <p>Each gets only what it needs for that job. We may also share details when the law requires it.</p>
    <h2>Cookies</h2>
    <p>We use a cookie only to keep you signed in. Your bag and delivery details are also remembered in your own browser. We do not use advertising or tracking cookies. Razorpay may set its own cookies when you pay.</p>
    <h2>How long we keep it</h2>
    <p>We keep your account until you ask us to delete it. We keep order records for as long as we need them for accounts, tax and complaints.</p>
    <h2 id="delete">See, correct or delete your details</h2>
    <p>Message us on <Chat text={`Hello ${HOUSE.brand}, I have a question about my personal details.`} /> from the number on your account or order, and tell us what you want. We will first check that the details are yours. We then delete your account, saved addresses and reviews, and keep only the order records the law requires.</p>
    <h2>Contact</h2>
    <Address />
    <p><Chat /></p>
    <p>If this policy changes, we will update this page and its date.</p>
  </>
)

const TEXTS = { '/contact': Contact, '/shipping': Shipping, '/refunds': Refunds, '/terms': Terms, '/privacy': Privacy }

export function PolicyPage({ path }) {
  const Text = TEXTS[path]
  return (
    <article className="wrap policy">
      <h1>{POLICIES.find((p) => p.path === path).name}</h1>
      {path !== '/contact' && <p className="meta">Last updated: 31 December 2026</p>}
      <Text />
    </article>
  )
}
