# 1. KuboStay: Beach Resort Cottage Reservation System

Online cottage and room reservations for Lingayen beach resorts: live availability per date, no double bookings, weekend and holiday rates, down payment tracking, check-in and check-out, and occupancy and income reports.

**Live URL:** https://kubostay.onrender.com · **Architecture page:** `/architecture` · **ELEC3 Case Study CS-22 · Group 7**

![Node](https://img.shields.io/badge/node-22%2B-2f928e) ![Express](https://img.shields.io/badge/express-5-1f5e5d) ![Tests](https://img.shields.io/badge/tests-131%20passing-1a7f4e)

---

## 2. Problem statement, objectives and users

**Problem.** Resorts along Lingayen beach take cottage bookings through chat messages. On weekends and holidays the same nipa hut gets promised to two families, down payments are tracked in notebooks, and the owner has no clear picture of occupancy or income.

**Objectives**
1. Show guests which nipa huts and rooms are free on a chosen date, with the full price before they book.
2. Make double bookings impossible: the server checks every booking against existing ones inside a database transaction.
3. Track the 30% down payment that confirms a booking, and the balance paid at check-in.
4. Give the front desk one screen for today's arrivals, in-house guests and pending payments.
5. Give the owner occupancy and income reports.

**Intended users**

| Role | What they do |
|---|---|
| Guest | Sign up, check availability, book, pay the down payment online (test mode), change or cancel pending bookings |
| Front desk staff | Book for walk-ins, record cash/GCash/bank payments, check guests in and out, edit, cancel and delete bookings |
| Resort owner | Everything staff do, plus manage cottages and rates, user accounts, and reports |

## 3. Features

| | |
|---|---|
| **Availability search**: day use or overnight, dates, guests; weather and PH holiday notes | ![Booking page](docs/screenshots/kubostay-results-desktop.jpg) |
| **My bookings**: tabs (upcoming, past, cancelled), progress tracker (Reserved → Paid 30% → Checked in → Done), payment bar, pay online with GCash, Maya or card, change dates, cancel | ![My bookings](docs/screenshots/my-bookings.jpg) |
| **Front desk**: one-click filter tiles (arriving today, in-house, leaving today, with balance, upcoming, all), a sortable table that scrolls inside the page with actions on every row (Collect, Check in, Check out), a unit board of all 29 units, and walk-in bookings | ![Front desk](docs/screenshots/front-desk.jpg) |
| **Booking detail**: collect payment (cash, GCash, Maya, card, bank) and **Collect & check in** in one click, check out, edit, cancel, delete | ![Booking detail](docs/screenshots/booking-detail.jpg) |
| **Reports**: occupancy per day, income per day and method, top cottages, CSV export | ![Reports](docs/screenshots/reports.jpg) |

Business rules:
- **Cottage types with numbered units.** Like a real beach resort, each type has several identical units: 6 types and 29 units in all (for example **Kubo Pamilya**, 8 guests, No. 1 to No. 7). The booking page shows one card per type with how many are free, and the guest taps a free unit number to book it.
- **No double booking.** Stays are half-open ranges `[check-in, check-out)`, so a check-out day can be the next guest's check-in day. Cancelled bookings free the cottage.
- **Next free dates.** When a cottage is taken, the API suggests the next free dates (recursive search, up to 30 days ahead).
- **Rates.** Weekend +20% (Fri/Sat nights, or Sat/Sun day use). PH public holiday +30%. The highest surcharge wins per date.
- **Two ways to pay.** When booking, the guest chooses **Pay 30% now, cashless** (GCash, Maya or card) or **Reserve now, pay on arrival** at the front desk (cash, GCash, Maya, card or bank transfer; arrive by 2 PM). Guests can also pay the full balance online before arriving.
- **Down payment.** 30% (rounded up) confirms a booking. Check-in needs a confirmed booking on or after the check-in date, so for pay-on-arrival guests the front desk uses **Collect & check in**. Check-out needs the balance at ₱0.
- **Demo login.** The login page has one-click buttons for the owner, front desk and guest sample accounts.
- **Sign-up with an email code (OTP).** Guests enter first name, last name, email and password, then type the 6-digit code sent to their email. The account is only created after the right code. The code is stored as a hash, expires in 10 minutes, allows 5 wrong tries, and a new one can be sent every 30 seconds. Without an email service key the site runs in a labelled **demo mode** that shows the code on screen.
- **Money trail.** Bookings with payments cannot be deleted (cancel instead). Cottages with bookings cannot be deleted (set inactive).

## 4. Tech stack

| Part | Choice |
|---|---|
| Language / runtime | JavaScript (ES Modules, `"type": "module"`), Node.js 22.13 or newer (see `.nvmrc`) |
| Backend framework | Express 5 |
| Database | SQLite through Node's built-in `node:sqlite` module (no extra package, no C++ compiler needed) |
| Frontend | HTML pages, Tailwind CSS v4 (built to `public/css/app.css`), plain JavaScript ES modules, `fetch` |
| Testing | Node.js built-in test runner (`node:test`, `node:assert`) |
| Hosting | Render (free web service) |

**npm packages** (from `npm ls --depth=0`, same as `package.json`):

| Package | Version | Type | Used for |
|---|---|---|---|
| express | 5.3.0 | dependency | Web server, routing, REST API |
| bcryptjs | 3.0.3 | dependency | Password hashing |
| jsonwebtoken | 9.0.3 | dependency | Login token in an httpOnly cookie |
| cookie-parser | 1.4.7 | dependency | Reading the login cookie |
| helmet | 8.3.1 | dependency | Security headers (third-party middleware) |
| tailwindcss, @tailwindcss/cli | 4.3.5 | devDependency | Building the CSS (`npm run build:css`) |

Built-in Node.js modules used: `node:sqlite` (database), `fs`, `fs/promises`, `path`, `url`, `crypto`, `events`, `os`, `node:test`, `node:assert`. On start, Node prints `ExperimentalWarning: SQLite is an experimental feature`; this is normal and does not affect the app. Environment variables are loaded with Node's own `--env-file` flag, so `dotenv` is not needed.

## 5. System architecture

Full page: **`/architecture`** on the live site, or [`docs/architecture.html`](docs/architecture.html).

```mermaid
flowchart TB
  U[Guest · Front desk · Owner] -->|HTTPS| R[Render free web service]
  R --> F[Pages in public/: HTML + Tailwind + JS modules]
  F -->|fetch JSON /api/*  + httpOnly JWT cookie| B[Express 5 app: routes → services → models]
  B -->|SQL with ? placeholders| D[(SQLite: users, cottages, bookings, payments)]
  B -->|HTTPS, timeout, cache| H[Nager.Date: PH holidays]
  B -->|HTTPS, timeout, cache| W[Open-Meteo: Lingayen forecast]
  B -->|HTTPS test mode| X[Xendit hosted checkout]
  X -->|webhook + token| B
```

```
src/
  server.js            starts the app (seeds an empty database first)
  app.js               Express app: middleware, routes, error handler
  routes/              one file per resource: auth, cottages, availability, bookings,
                       payments, reports, users, guests, holidays, weather (+ index.js)
  controllers/         request handling: read req, call a service, send JSON + status
  services/            business logic: bookingService, pricing, paymentService,
                       reportService, authService, userService, cottageService,
                       events (EventEmitter + audit log), holidays (Nager.Date),
                       weather (Open-Meteo), xendit
  middleware/          auth (loadUser, requireRole), logger, validate, errorHandler
  models/              Booking, RateRule (WeekendRule, HolidayRule)
  db/                  index.js (schema, connection), seed.js (sample data)
  utils/               dates, errors (custom error classes), validate
public/                pages, js/, css/app.css, img/
test/                  *.test.js (node:test) + helpers.js
ai-slop/               unreviewed AI version (never deployed) + compare.slop.js
docs/                  architecture.html, screenshots, test results
```

**What happens when a guest presses "Book":**

```mermaid
flowchart LR
  A[POST /api/bookings] --> V[Validate input<br/>readBookingInput, checkStayDates, checkDateWindow]
  V -->|invalid| E1[400 ValidationError]
  V --> H[Get holidays<br/>holidayService.getHolidaySet]
  H --> P[Price<br/>quoteStay + RateRule subclasses]
  P --> T[Transaction: overlap check<br/>isAvailable]
  T -->|taken| E2[409 BookingConflictError<br/>+ suggestNextAvailable]
  T --> S[(INSERT booking: pending)]
  S --> J[201 JSON]
```

Files and functions that run: `routes/bookings.js` → `requireAuth` → `controllers/bookingController.create` → `services/bookingService.createBooking` (`readBookingInput`, `checkStayDates`, `holidayService.getHolidaySet`, `quoteStay`, transaction with `isAvailable`) → `emitBookingEvent` (audit log) → `201` JSON.

## 6. Course topics map

| ELEC3 syllabus topic | Where it is used (file → function) |
|---|---|
| **JavaScript fundamentals**: variables, constants, data types, operators, conditionals, loops, arrays, objects | `src/services/pricing.js` → `quoteStay` (totals, `Math.round`); `src/models/Booking.js` → `computeDownPayment` (`Math.ceil(total * 0.3)`), `checkInOn` / `checkOutNow` / `cancel` (if/else rules); `src/services/reportService.js` → `occupancyReport` (`for...of` loops); `src/utils/dates.js` → `eachDate` (`for` loop); constants such as `DOWN_PAYMENT_RATE`, `MAX_NIGHTS`, `ACTIVE_STATUSES` |
| **Functions and methods**: parameters, return values, arrow functions, built-in string/array/object methods | `src/utils/validate.js` → `requireString` (`trim`, `toLowerCase`, default parameters); `src/services/pricing.js` → `quoteStay` (`map`, `filter`, `reduce`); `src/services/reportService.js` → `occupancyReport` (`sort`, `Map`, `Set`); `src/db/seed.js` → `allFallbackHolidays` (`Object.values`, `flat`); `public/js/reports.js` → `load` (`Object.entries`) |
| **Callback functions** | Array callbacks in `quoteStay` (`rules.filter((rule) => …)`); event handler `res.on('finish', …)` in `src/middleware/logger.js` → `requestLogger`; **Node.js callback API**: `src/services/events.js` → `bookingEvents.on('booking', writeAuditLine)` (EventEmitter listener) and `fs.appendFile(file, line, (err) => …)`; browser `addEventListener` in `public/js/*.js` |
| **Synchronous vs. asynchronous, blocking vs. non-blocking** | *Async (non-blocking):* `authService.createUser` / `login` use `await bcrypt.hash/compare` (not `hashSync`); `holidays.js` / `weather.js` use `await fetch`; `reportService.incomeCsv` uses `fs/promises`; `events.js` uses the `fs.appendFile` callback. *Sync helper:* `src/utils/dates.js` (`addDays`, `diffDays`) and `pricing.quoteStay` are pure, fast calculations. *Our choice:* `node:sqlite` queries (`DatabaseSync`) are synchronous on purpose. The database is a local file, each query takes well under a millisecond, and running the overlap check and INSERT in one synchronous transaction (`bookingService.createBooking`) is what makes double bookings impossible. |
| **Promises**: `.then()`, `.catch()`, `.finally()`, async/await | `.then/.catch/.finally` chain: `src/services/holidays.js` → `getHolidays` (API → cache, fallback on error, clear the pending request in `finally`) and the `npm run seed` entry in `src/db/seed.js`. `Promise.all` in `holidays.getHolidaySet`, `Promise.allSettled` in `public/js/home.js` → `loadDateInfo`. async/await in every controller and service that calls the database, bcrypt, `fs` or an API |
| **Error handling**: throw, try...catch...finally, errors in async code | `throw new ValidationError(...)` in `src/utils/validate.js`; `throw new ConflictError(...)` in `src/models/Booking.js`; `try...catch...finally` in `src/services/reportService.js` → `incomeCsv` (temp file always removed in `finally`); `try/catch` around `fetch` in `holidays.js`, `weather.js`, `xendit.js`; rejected Promises from async handlers go to `src/middleware/errorHandler.js` → `errorHandler` (clean JSON) |
| **Modules**: ES Modules, CommonJS awareness | Every file uses `import` / `export` (`"type": "module"` in `package.json`). CommonJS awareness: the unreviewed `ai-slop/server.cjs` uses `require`, and `ai-slop/compare.slop.js` loads it with `createRequire` |
| **npm and package.json** | `dependencies`, `devDependencies` and the required `scripts` (`prestart`, `start`, `dev`, `test`, `seed`) in `package.json` |
| **Built-in modules**: fs, path, events, crypto, url | `fs` → `src/services/events.js` (audit log), `src/db/index.js` (data folder); `fs/promises` → `reportService.incomeCsv`; `path` + `url` (`fileURLToPath`) → `src/app.js`, `src/db/index.js`; `crypto` → `bookingService.newRef` (`randomBytes` for booking codes), `xendit.verifyWebhookToken` (`timingSafeEqual`); `events` → `src/services/events.js` (`EventEmitter`) |
| **Web server, HTTP methods, REST, endpoints, JSON** | `src/app.js` → `createApp`; `src/routes/*.js` (GET, POST, PUT, DELETE); `src/controllers/*.js` send JSON and status codes (section 7) |
| **Middleware**: built-in, custom, third-party, error-handling; request-response cycle | `src/app.js` shows the order: `helmet` (third-party) → `express.json()` (built-in) → `cookieParser` (third-party) → `loadUser` and `requestLogger` (custom) → routes with `requireAuth` / `requireRole` / `validateIdParam` (custom) → `express.static` (built-in) → `errorHandler` (error-handling, last) |
| **Git and GitHub** | This repository: feature branches, pull requests, every member committing (section 16) |
| *Also used (case study concepts)* | **Date handling** → `src/utils/dates.js`; **classes, private fields, inheritance, polymorphism** → `Booking` (`#status`), `RateRule` → `WeekendRule` / `HolidayRule`, `AppError` → `ValidationError`, …; **recursion** → `bookingService.suggestNextAvailable` |

## 7. RESTful API

All responses are JSON. Errors always look like `{ "error": "message" }` (plus `details.field` for form errors). Login sets an httpOnly cookie `kubostay_token`.

| Method | Path | Description | Request body | Sample response | Role |
|---|---|---|---|---|---|
| GET | `/api/health` | Server status | – | `{"status":"ok","today":"2026-12-11"}` | public |
| POST | `/api/auth/register` | Sign-up step 1: check the form and send a 6-digit code | `{firstName,lastName,email,phone?,password}` | `202 {"email":"...","delivery":"email"\|"demo","resendInSeconds":30}` / `400` / `409` | public |
| POST | `/api/auth/register/verify` | Sign-up step 2: the code creates the account and logs in | `{email,code}` | `201 {"user":{...,"firstName":"Ana","lastName":"Cruz"}}` / `400` wrong or expired / `429` after 5 wrong codes | public |
| POST | `/api/auth/register/resend` | Send a new code (every 30 s at most) | `{email}` | `200` / `429` | public |
| POST | `/api/auth/login` | Log in | `{email,password}` | `{"user":{...}}` / `401` | public |
| POST | `/api/auth/logout` | Log out | – | `204` | any |
| GET | `/api/auth/me` | Current user | – | `{"user":{...}}` or `{"user":null}` | public |
| GET | `/api/cottages` | List cottages (`?type=`, owner `?all=1`) | – | `{"cottages":[{"id":7,"code":"KPM-01","name":"Kubo Pamilya No. 1","category":"Kubo Pamilya","unitNo":1,...}]}` | public |
| GET | `/api/cottages/:id` | One cottage | – | `{"cottage":{...}}` / `404` | public |
| POST | `/api/cottages` | Add cottage | `{code,name,type,capacity,dayRate,overnightRate,description?,isActive?}` | `201 {"cottage":{...}}` / `409` duplicate code | owner |
| PUT | `/api/cottages/:id` | Edit cottage | any cottage fields | `{"cottage":{...}}` | owner |
| DELETE | `/api/cottages/:id` | Delete unused cottage | – | `204` / `409` if it has bookings | owner |
| GET | `/api/availability` | Cottages with availability + quote | query `stayType, checkIn, checkOut?, guests` | `{"cottages":[{"available":true,"quote":{"total":3600,"downPayment":1080}}]}` | public |
| GET | `/api/quote` | Price for one cottage | query `cottageId, stayType, checkIn, checkOut?` | `{"quote":{"lines":[...],"total":3600}}` | public |
| GET | `/api/bookings` | List (guests: own only). Filters `?status=a,b&date=&checkIn=&departing=&unpaid=1&q=`, sorting `?sort=checkIn\|guest\|cottage\|status\|balance&dir=asc\|desc`, `?page=&limit=` | – | `{"total":416,"page":1,"bookings":[...]}` | logged in |
| GET | `/api/bookings/:id` | One booking | – | `{"booking":{...}}` / `403` / `404` | owner of booking, staff, owner |
| POST | `/api/bookings` | Create booking | `{cottageId,stayType,checkIn,checkOut?,guests,notes?,paymentPlan:"pay_now"\|"on_arrival",guestId (staff)}` | `201 {"booking":{"status":"pending"},"quote":{...}}` / `409 {"error":"...","details":{"suggestion":{...}}}` | logged in |
| PUT | `/api/bookings/:id` | Change dates/cottage/guests/notes (re-priced) | same fields | `{"booking":{...}}` | guest (pending), staff, owner |
| DELETE | `/api/bookings/:id` | Delete booking with no payments | – | `204` / `409` | staff, owner |
| POST | `/api/bookings/:id/cancel` | Cancel | – | `{"booking":{"status":"cancelled"}}` | guest (pending), staff, owner |
| POST | `/api/bookings/:id/check-in` | Check in | – | `{"booking":{"status":"checked_in"}}` / `409` | staff, owner |
| POST | `/api/bookings/:id/check-out` | Check out (balance must be 0) | – | `{"booking":{"status":"checked_out"}}` / `409` | staff, owner |
| GET | `/api/bookings/:id/payments` | Payments of a booking | – | `{"payments":[...]}` | owner of booking, staff, owner |
| POST | `/api/bookings/:id/payments` | Record desk payment | `{amount,method:"cash"\|"gcash"\|"maya"\|"card"\|"bank",reference? (required except cash)}` | `201 {"payment":{"reference":"OR-000575"},"booking":{...}}` | staff, owner |
| POST | `/api/bookings/:id/pay-online` | Start a cashless payment (30% or full balance) | `{method:"gcash"\|"maya"\|"card",full?}` | `201 {"paymentId":51,"amount":648,"mode":"simulated","checkoutUrl":".../checkout.html?payment=51"}` / `503` if off | guest |
| GET | `/api/payments` | Payments list (`?status&method&from&to`) | – | `{"payments":[...]}` | staff, owner |
| GET | `/api/payments/online/status` | Which online payment is on | – | `{"enabled":true,"mode":"simulated","methods":["gcash","maya","card"]}` | public |
| GET | `/api/payments/online/:id` | Checkout details | – | `{"payment":{...},"booking":{...},"mode":"simulated"}` | guest who owns it, staff |
| POST | `/api/payments/online/:id/simulate` | Demo checkout result (only without a Xendit key) | `{outcome:"paid"\|"failed",method?}` | `{"payment":{"status":"paid","reference":"SIM-..."},"booking":{"status":"confirmed"}}` / `409` | guest who owns it |
| POST | `/api/payments/online/:id/verify` | Re-check invoice with Xendit | – | `{"payment":{"status":"paid"}}` | logged in |
| POST | `/api/payments/xendit/webhook` | Xendit callback (token checked) | Xendit invoice JSON | `{"received":true,"status":"paid"}` / `403` | Xendit |
| GET | `/api/reports/occupancy` | Occupancy per day (`?from&to`) | – | `{"averageRate":31.7,"days":[...]}` | owner |
| GET | `/api/reports/income` | Income per day and method | – | `{"collected":741078,"byMethod":{...}}` | owner |
| GET | `/api/reports/income.csv` | Income CSV download | – | CSV file | owner |
| GET | `/api/guests` | Search guests (`?q=`) | – | `{"users":[...]}` | staff, owner |
| GET | `/api/users` | List users (`?role&q`) | – | `{"users":[...]}` | owner |
| POST | `/api/users` | Add user | `{name,email,phone?,password,role}` | `201 {"user":{...}}` (staff: guests only) | staff, owner |
| PUT | `/api/users/:id` | Edit user | `{name?,email?,phone?}` | `{"user":{...}}` | owner |
| DELETE | `/api/users/:id` | Delete unused account | – | `204` / `409` | owner |
| GET | `/api/holidays?year=2026` | PH holidays (via Nager.Date) | – | `{"source":"api","holidays":[...]}` | public |
| GET | `/api/weather?date=` | Lingayen forecast (via Open-Meteo) | – | `{"day":{"label":"Clear sky","rainChance":5}}` / `503` | public |

Status codes used: 200, 201, 204, 400, 401, 403, 404, 409, 500, 503.

## 8. External APIs and payment provider

| API | Link | Used for | Key? |
|---|---|---|---|
| Nager.Date | https://date.nager.at | PH public holidays → holiday rate (+30%) and holiday notes | No |
| Open-Meteo | https://open-meteo.com | 16-day Lingayen forecast on the booking page | No |
| Brevo (email) | https://developers.brevo.com | Sends the 6-digit sign-up code | Yes, `BREVO_API_KEY` (free plan); without it, demo mode |
| Xendit (test mode) | https://developers.xendit.co | Hosted checkout for cashless payments (GCash, Maya, card) | Yes, `xnd_development_...` test key only |

All three are called **from the server only**, with a timeout (5 s, Xendit 10 s). A failure never crashes the system:
- **Holidays.** Cached 12 hours. If the API fails, a built-in list of 2026–2027 regular holidays is used. *Nager.Date has announced that v3 ends on 31 January 2027; switch to its newer version after that.*
- **Weather.** Cached 30 minutes. If the API fails, the page shows "Weather unavailable… You can still book" and the route returns `503 {"error": ...}`.
- **Online payment has three modes.** With a Xendit **test** key: Xendit's hosted checkout (test mode). Without a key: a **demo checkout** on our own site, clearly labelled *simulated, no real money*, so the flow can be shown in class; it asks for no card or wallet details. With `ONLINE_PAYMENTS=off`: online payment is hidden and guests pay on arrival.
- **Xendit.** Stays *Inactive* until a test key is set; live keys are refused. The amount always comes from the database. A payment is marked paid only after the server asks Xendit for the invoice status. A webhook alone is not trusted, and the browser redirect is not trusted.

**Turning on Xendit test mode:** create a free Xendit account → switch the dashboard to **Test mode** → Settings → API keys → generate a secret key with *Money-in write* permission → set `XENDIT_SECRET_KEY`. For the webhook: Settings → Webhooks → Invoices paid → `https://YOUR-SERVICE.onrender.com/api/payments/xendit/webhook`, then copy the verification token to `XENDIT_WEBHOOK_TOKEN`. Also set `PUBLIC_URL`. No real money moves in test mode.

**Turning on real sign-up emails (Brevo):** create a free Brevo account → Senders, domains & dedicated IPs → **Senders** → add and verify your own email address → SMTP & API → **API keys** → create a key → set `BREVO_API_KEY` and `MAIL_FROM` (the verified address) on Render. Render's free plan blocks SMTP ports, which is why the code is sent through Brevo's HTTP API. Emails from a free Gmail sender may land in Spam.

## 9. Installation and run

Requires **Node.js 22.13 or newer** (`node -v`; Node 24 works too). Nothing needs compiling, so `npm install` works on any Windows PC.

```bash
git clone https://github.com/nckirizz/ELEC3-GROUP7-CS-22.git
cd ELEC3-GROUP7-CS-22
npm start          # runs "prestart" (npm install) first, then starts on http://localhost:3000
```

For development (auto-restart on save, reads `.env`):

```bash
cp .env.example .env      # Windows: copy .env.example .env
npm run dev               # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm start` | `prestart` installs every dependency, then `node src/server.js` starts the server. Used on Render and on presentation day |
| `npm run dev` | `node --watch --env-file=.env src/server.js`: restarts when a file is saved. Needs a `.env` file |
| `npm test` | `node --test`: runs every `test/*.test.js` file |
| `npm run seed` | Erases and reloads the sample data (`node src/db/seed.js`) |
| `npm run test:slop` | Runs the same booking checks on the AI slop version and the real one |
| `npm run build:css` | Rebuilds Tailwind CSS after changing classes in `public/` |
| `npm ls --depth=0` | Lists the installed npm packages |

The first start loads the sample data automatically when the database is empty.

## 10. Environment variables

| Variable | Required | Example | Purpose |
|---|---|---|---|
| `PORT` | no | `3000` | Port (Render sets it automatically) |
| `NODE_ENV` | no | `production` | Turns on secure cookies |
| `JWT_SECRET` | **yes in production** | long random string | Signs login tokens |
| `DB_PATH` | no | `data/kubostay.db` | SQLite file location |
| `PUBLIC_URL` | for Xendit | `https://kubostay.onrender.com` | Return links after checkout |
| `XENDIT_SECRET_KEY` | no | `xnd_development_...` | Turns on online test payments |
| `XENDIT_WEBHOOK_TOKEN` | with Xendit | from Xendit dashboard | Verifies webhook calls |
| `ONLINE_PAYMENTS` | no | `off` | Hides online payment when there is no Xendit key (the demo checkout is on by default) |
| `BREVO_API_KEY` | no | `xkeysib-...` | Emails the sign-up code. Blank = demo mode (code shown on screen) |
| `MAIL_FROM` | with Brevo | `you@gmail.com` | Sender address, verified in Brevo (Senders) |
| `MAIL_FROM_NAME` | no | `KuboStay` | Sender name in the email |

## 11. Database and sample data

```mermaid
erDiagram
  users ||--o{ bookings : "books (guest_id)"
  users ||--o{ payments : "receives (received_by)"
  cottages ||--o{ bookings : "is booked"
  bookings ||--o{ payments : "has"
  users {
    int id PK
    text name
    text email UK
    text phone
    text password_hash
    text role
  }
  cottages {
    int id PK
    text code UK
    text name
    text category
    int unit_no
    text type
    int capacity
    int day_rate
    int overnight_rate
    int is_active
  }
  bookings {
    int id PK
    text ref UK
    int guest_id FK
    int cottage_id FK
    text check_in
    text check_out
    text stay_type
    int guests
    int total_amount
    int amount_paid
    text status
  }
  payments {
    int id PK
    int booking_id FK
    int amount
    text method
    text kind
    text status
    text reference
    text provider_invoice_id
  }
```

Seed command: `npm run seed` (also runs automatically when the database is empty). The dates are relative to today, so the demo always has arrivals today and upcoming bookings. All names, emails and phone numbers are made up, and every password is stored as a bcrypt hash.

| Role / table | Records |
|---|---|
| Owners | 21 |
| Front desk staff | 22 |
| Guests | 46 |
| Nipa huts and rooms | 29 units in 6 types (e.g. Kubo Pamilya No. 1–7) |
| Bookings | 500+ (45 days back to 30 days ahead) |
| Payments | 700+ (cash, GCash, Maya, card, bank; online and at the desk) |

**Cottage types**

| Type | Kind | Guests | Units | Day / overnight rate |
|---|---|---|---|---|
| Kubo Pares | nipa hut | 4 | 5 | ₱500 / ₱1,200 |
| Kubo Pamilya | nipa hut | 8 | 7 | ₱800 / ₱1,800 |
| Kubo Barkada | nipa hut | 12 | 5 | ₱1,200 / ₱2,500 |
| Kubo Reunion | nipa hut | 20 | 3 | ₱2,000 / ₱3,800 |
| Silid Aircon | room | 2 | 5 | ₱1,200 / ₱2,500 |
| Silid Pamilya | room | 4 | 4 | ₱1,800 / ₱3,500 |

Pictures: each type uses `public/img/cottages/<type-name>.jpg` (for example `kubo-pamilya.jpg`) when that photo exists, and the drawn `<type-name>.svg` otherwise.

**Test accounts for the panel**

| Role | Email | Password |
|---|---|---|
| Owner | `owner@kubostay.test` | `Owner1234` |
| Front desk | `staff@kubostay.test` | `Staff1234` |
| Guest | `guest@kubostay.test` | `Guest1234` |
| Any other sample user | see the Users page | `Password123` |

## 12. Testing

```bash
npm test
```

131 tests in 8 files with the Node.js built-in test runner (`node:test` + `node:assert`). Output saved with `npm test > docs/test-results.txt`, see [`docs/test-results.txt`](docs/test-results.txt).

| File | Covers |
|---|---|
| `test/dates.test.js` | Date helpers: valid / invalid / leap-year boundary, crossing year end, Manila "today", touching ranges |
| `test/pricing.test.js` | `RateRule` base class, overridden `appliesTo()`, inherited `apply()` / `label()`; quotes: positive (weekday), weekend, holiday beats weekend, negative (bad dates), boundary (exactly 14 nights) |
| `test/booking-model.test.js` | `Booking` methods (30% boundary, overpaying, check-in/out rules, private status) and every custom error class |
| `test/external-apis.test.js` | Nager.Date, Open-Meteo and Xendit with **`mock.fn()` fake fetch**: resolved and rejected Promises, cache, shared in-flight request, fallback, timeout, bad reply, test-key rules, webhook token |
| `test/events.test.js` | EventEmitter + `fs.appendFile` callback writes the audit log |
| `test/api.test.js` | Starts the app on a test port and calls the endpoints with **`fetch`**: 200/201/204, validation 400, 401, 403, not found 404, double booking 409, payments (cash, Maya, card), pay now vs pay on arrival, demo checkout (paid, failed, someone else's), full-balance payment, sorting and filters, check-in/out, Xendit webhook with **`mock.method()`**, reports, CSV |
| `test/db-migration.test.js` | An old database file upgrades itself (new columns, payment methods, first and last names) without losing rows |
| `test/seed-and-recursion.test.js` | 20+ users per role and records per table, no double bookings in the seed, hashed passwords, recursive next-free-date search |

`test/helpers.js` holds the shared setup (in-memory database, test server, small fetch client); it has no tests of its own.

![Test results](docs/screenshots/test-results.jpg)

## 13. Deployment (Render)

1. Push the repository to GitHub.
2. On render.com: **New → Blueprint**, pick the repository. `render.yaml` sets Node 22, start command `npm start` (which runs `npm install` through `prestart`) and a random `JWT_SECRET`.
3. In the service's **Environment** tab set `PUBLIC_URL` (and the Xendit test values if used).
4. Open `/api/health`, then log in with the test accounts.
5. Put the live URL in this README, the repository's About box, and the sign-up sheet Remarks column (done: https://kubostay.onrender.com).

Free-tier limits we ran into:
- The service sleeps after 15 minutes without traffic and takes about a minute to wake. **Open the live URL a few minutes before presenting.**
- The free plan has no permanent disk, so the SQLite file resets on every restart or redeploy. The server reloads the sample data automatically, but bookings made during a demo disappear after a restart.

## 14. AI slop vs. engineered comparison

The unreviewed version is in [`ai-slop/`](ai-slop/), generated from one short prompt and kept as is. It is never deployed. The live **Compare** page (`/compare.html`) shows the screenshots side by side.

| Main screen | AI slop | Engineered |
|---|---|---|
| Desktop | ![](docs/screenshots/slop-desktop.jpg) | ![](docs/screenshots/kubostay-desktop.jpg) |
| Phone | ![](docs/screenshots/slop-phone.jpg) | ![](docs/screenshots/kubostay-phone.jpg) |

**Same tests on both** (`npm run test:slop` runs `ai-slop/compare.slop.js` with `node:test`; output in [`docs/slop-test-results.txt`](docs/slop-test-results.txt)): engineered **10/10**, AI slop **0/10**. The slop version accepts double bookings, empty dates, check-out before check-in and 50 guests in a 2-person room. It crashes with a 500 on an unknown cottage, and it marks every booking "confirmed" without payment.

| Area | AI slop | Engineered |
|---|---|---|
| Code structure | One CommonJS file mixing routes, data and logic | ES modules: routes / controllers / services / models / middleware / utils |
| Readability | Minified inline script, no comments | Small named functions, comments explain why |
| Validation | None | Server-side on every POST/PUT, field errors in the form |
| Error handling | Crashes, `alert()` | Custom error classes, one JSON format, API fallbacks |
| Security | Hard-coded `admin123`, no auth | bcrypt, httpOnly JWT cookie, roles, helmet, `?` placeholders, `.env` |
| Accessibility | No labels, low contrast | Labels, focus rings, `aria-live`, keyboard dialogs |
| Responsiveness | Fixed 1100 px | Mobile-first Tailwind, collapsible menu |
| Performance | No caching | Cached holidays/weather, parallel requests, built CSS |
| Tests | None | 131 `node:test` tests |
| Documentation | None | README, endpoint table, architecture page |

## 15. AI usage disclosure

| Tool | Used for |
|---|---|
| Claude (Anthropic) | Generating the first version of the code, tests, seed data, architecture page and this README from the case study and the ELEC3 requirements; drawing the cottage illustrations (`.svg`) in `public/img/cottages/`; generating the `ai-slop/` version |
| *(add any other tools you used)* | |

Every member reviewed the code, ran the tests, and can explain each part in their own words.

## 16. Contributors

| Name | GitHub username | Role |
|---|---|---|
| Marielle Caburao Caampued (leader) | `@...` | *e.g. backend: bookings, pricing, availability* |
| Jc Argel Pascua Balcarse | `@...` | *e.g. payments, Xendit, reports* |
| Nick Irish Paceño Perez | `nckirizz` | *e.g. frontend pages, tests, deployment* |

---

MIT license, for school use. Sample data only; no real guests or payments.
