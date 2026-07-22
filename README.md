# ReplyPilot AI — Complete Full-Stack SaaS

This is the full working project, not a static demo. It includes:

- Account signup, login and logout
- Secure password hashing and HTTP-only signed session cookies
- Separate data for each business account
- AI WhatsApp replies with 3 options
- Instagram captions, short captions and hashtags
- WhatsApp broadcast messages
- Product catalog with verified price, stock and details
- Saved generation history
- Daily usage limits for Free and Pro accounts
- Razorpay order creation and server-side payment signature verification
- Responsive landing page and mobile dashboard
- A persistent local JSON database
- Docker support

## Zero dependency setup

The project uses only Node.js built-in modules. No `npm install` is required.

### Requirements

- Node.js 20 or newer

### Run

```bash
cp .env.example .env
node server.mjs
```

Then open:

```text
http://localhost:3000
```

Windows: double-click `start.bat`.
macOS/Linux: run `./start.sh`.

## Live OpenAI setup

Add your key in `.env`:

```env
OPENAI_API_KEY=your_openai_api_key
OPENAI_MODEL=gpt-5-mini
```

The API key stays on the server. It is never sent to the browser. Without a key, the app uses a built-in local safe-reply engine so the complete workflow can still be tested.

## Razorpay setup

Start with Razorpay Test Mode keys:

```env
RAZORPAY_KEY_ID=rzp_test_xxxxx
RAZORPAY_KEY_SECRET=xxxxx
RAZORPAY_PLAN_AMOUNT=19900
```

`19900` paise means ₹199. The server creates the order and verifies the returned HMAC signature before activating Pro.

## Environment file

```env
PORT=3000
NODE_ENV=development
APP_URL=http://localhost:3000
JWT_SECRET=replace-with-a-long-random-secret-at-least-32-characters
OPENAI_API_KEY=
OPENAI_MODEL=gpt-5-mini
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_PLAN_AMOUNT=19900
```

## Data

The database is created automatically at:

```text
data/replypilot.json
```

It stores users, products, generation history and payment records. Keep this directory persistent when deploying with Docker.

## Before charging real customers

Add these production features:

- Email verification and password reset
- Razorpay recurring subscriptions and webhooks
- Privacy, terms and refund pages
- Automated backups
- Managed PostgreSQL when usage grows
- Admin dashboard, abuse monitoring and error tracking
- CSRF tokens for high-risk account actions
- HTTPS and a custom domain

## Project structure

```text
replypilot-ai-full/
├── server.mjs             # Web server, auth, APIs and Razorpay
├── ai.mjs                 # OpenAI Responses API and local fallback
├── db.mjs                 # Persistent JSON data layer
├── public/
│   ├── index.html         # Landing page and full dashboard
│   ├── styles.css         # Responsive product design
│   └── app.js             # Frontend app logic
├── data/                  # Runtime database
├── .env.example
├── Dockerfile
├── start.bat
└── start.sh
```
