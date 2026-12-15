# Switching on Xendit (real-time online payments)

KuboStay already has the Xendit code. It turns on as soon as a Xendit **test** secret key is set. In test mode the checkout page, the GCash/Maya/card flow, the webhook and the status checks are all real Xendit. Only the money is fake, so nobody is charged. Live keys (`xnd_production_...`) are refused on purpose.

## 1. Make a Xendit account (free)

1. Go to https://dashboard.xendit.co/register and sign up with an email (country: Philippines).
2. After you log in, check the switch at the top of the dashboard. It must say **Test mode**.

## 2. Get the secret key

1. Open **Settings → Developers → API Keys**.
2. Click **Generate secret key**.
3. Name it `kubostay`. Set **Money-in** to **Write** and everything else to **None**.
4. Copy the key. It starts with `xnd_development_`. Xendit shows it **only once**, so paste it somewhere safe right away.

## 3. Set up the webhook

The webhook is how Xendit tells KuboStay "this invoice is paid" in real time.

1. Open **Settings → Webhooks**.
2. Find **Invoices → Invoices paid** and enter:
   `https://kubostay.onrender.com/api/payments/xendit/webhook`
3. Click **Test and save**.
   If the test fails, Render was probably asleep. Open https://kubostay.onrender.com once, wait for it to load, then try again.
4. On the same page, click **View webhook verification token**, confirm your password, and copy the token.

## 4. Put the values on Render

1. Open https://dashboard.render.com, then **kubostay**, then **Environment**.
2. Add or edit these three variables:

| Key | Value |
|---|---|
| `XENDIT_SECRET_KEY` | the `xnd_development_...` key from step 2 |
| `XENDIT_WEBHOOK_TOKEN` | the token from step 3 |
| `PUBLIC_URL` | `https://kubostay.onrender.com` |

3. Click **Save, rebuild and deploy**.

To use it on your laptop too, put the same three lines in `.env`, with `PUBLIC_URL=http://localhost:3000`. The webhook can't reach your laptop, but that's fine: the return page asks Xendit directly.

## 5. Check it works

1. Open https://kubostay.onrender.com/api/payments/online/status. It should say `"mode":"test"` and `"provider":"Xendit"`.
2. Log in as the demo guest, book a unit, choose **Pay 30% now, cashless**, pick GCash, and click **Book**.
3. You land on **Xendit's** checkout page (checkout-staging.xendit.co). In test mode it shows a button to simulate a successful payment. Click it.
4. Xendit sends you back to **My bookings**. The banner says "Waiting for Xendit to confirm…". Within a few seconds it changes to **Payment received … Your booking is confirmed**, and the card shows the paid amount.
5. As the owner, open **Activity** and **Reports**. The payment is there, counted once.

## What to say to the panel

- "The amount comes from our database, not the browser, so a guest can't change the price."
- "We only mark a payment as paid after our server asks Xendit for the invoice status. A fake webhook or a fake redirect can't confirm a booking."
- "Real time: Xendit's webhook and the guest's return page both trigger the check. Whichever is first confirms it, and the update is guarded so the money is never counted twice."
- "We use Xendit's test mode because live mode needs a registered business. The code is the same; only the key changes."
