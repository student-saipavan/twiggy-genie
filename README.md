# Twiggy Genie

Twiggy Genie is a food ordering project for India AI Open. The web chat streams replies, shows its tool calls, and keeps a live cart. The same commerce tools are available over authenticated Streamable HTTP for other MCP clients.

## Run locally

Use Node.js 22.12+ in the 22.x line, or Node.js 24+. Run the commands from the repository root. Copy `.env.example` to `.env`. To use the included local PostgreSQL database, start Docker before running Compose. For an existing PostgreSQL database, set `DATABASE_URL` in `.env` and skip Compose. Prisma migrations can also use `DIRECT_DATABASE_URL` if the application URL goes through a pooler.

```sh
npm ci
docker compose up -d --wait postgres
npm run db:generate
npm run db:migrate
npm run db:seed
```

Run `npm run dev:web` and `npm run dev:api` in separate terminals. Open `http://localhost:3000`, create an account, and start chatting with Genie. Use **Profile** to update your address, add a delivery pin for time estimates, and change food preferences. The API health check is at `http://localhost:3001/health`.

The seed command downloads the official archive, checks its structure and original IDs, and imports 120 restaurants and 3,000 dishes in one transaction. Running it again inserts only missing IDs. It also validates the 40 sample intents used by the eval runner. Set `TWIGGY_DATASET_ZIP` to a downloaded archive path to reuse it for seeding and evaluation.

See [dataset notes](docs/dataset.md) for fields, availability, and expected eval outcomes.

See the [Commerce API guide](docs/commerce-api.md) for authenticated search, ETA, cart, checkout, and tracking examples.

See the [MCP guide](docs/mcp.md) for the tool schemas, authenticated client setup, and a reproducible MCP Inspector check.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the request flow, account boundaries, and checkout safeguards.

## Deploy

The [Render Blueprint](render.yaml) defines one Node.js web service in Singapore and a PostgreSQL database in the same region. The Blueprint builds the web app and caches the official catalogue archive. On startup it applies migrations, seeds PostgreSQL, and starts the web and API on the same origin.

[Open the Render setup for Twiggy Genie](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2Fstudent-saipavan%2Ftwiggy-genie) and use the `main` branch.

| Route on the deployed HTTPS origin | Purpose |
| --- | --- |
| `/` | Genie web app |
| `/mcp` | Authenticated MCP endpoint |
| `/health` | Service and database health |
| `/api/eval/token` | Issues a fresh eval bearer token |

Use the site URL and its `/mcp` URL for the submission. Run the [Inspector check](docs/mcp.md#verify-with-mcp-inspector) using the deployed origin and a token issued by that deployment. If you add a custom host, set `TWIGGY_WEB_ORIGIN` to that HTTPS origin. The default Render hostname is detected automatically.

The Blueprint uses Render's free demo plans. The web service can sleep when idle and the free database expires after 30 days. [Render free plan limits](https://render.com/docs/free)

## Order with Genie

Try “Find something spicy under ₹300” or “I want spicy food under ₹500” to see options. Choose **Add** or say “Add option 1” to add a dish to your cart. An explicit “Order a vegetarian biryani” prepares a cart preview directly. Follow up with “make it two” or “swap the biryani for something less spicy.” Each checkout preview shows the items, total, and available ETA. Reply **yes** to approve it. Totals above ₹2,000 require a second **yes** after Genie shows the amount again.

Use the **microphone icon** to dictate a message in a browser that supports speech recognition. Allow microphone access, then review or edit the transcript before pressing **Send**. Use the **speaker icon** to turn spoken replies and order previews on or off. Voice features use the browser's speech services and keep the normal checkout confirmation flow. The app sends only the text you submit to the Genie chat API.

After you place an order, its card in the chat updates automatically from Placed through Delivered. If you cancel the order before preparation starts, the card updates to Cancelled.

Genie saves chat messages and tool calls to your account. When you refresh or sign back in, it restores the conversation and the current status of its orders. An order preview returns only while it is still valid for your cart.

Genie searches with its local interpreter first. To enable an optional wording fallback, set `GENIE_MODEL` and `GENIE_MODEL_API_KEY` in the API environment. Optionally set `GENIE_MODEL_BASE_URL` for a different OpenAI-compatible Chat Completions provider that supports function calls. When the local parser needs clarification or a dish-name search returns no match, Genie can ask the provider to interpret the message once. Suggestions still come from MCP and respect the user's explicit constraints. A model-assisted match requires the user to pick a dish before Genie adds it to the cart. Checkout still requires approval of the preview.

Say **“my usual”** or **“my usual from Royal Corner 4”** to preview a dish from your past orders. Genie ranks dishes by how often they appear in your delivered orders in your current city, looking at the most recent 50 orders that were not cancelled. Ties favor the most recent dish. Genie checks the current menu, availability, price, and your restrictions before previewing the dish. It asks for approval before placing a new order.

Genie understands common Romanized Hinglish phrases across turns. Try **“₹300 ke andar kuch teekha dikhao, peanuts mat dalna”**, **“option ek add karo”**, **“do kar do”**, **“paneer ki jagah kuch kam teekha do”**, or **“order cancel karo”**. **“Haan, confirm karo”** confirms only the preview currently shown. An amount above ₹2,000 still requires a second approval.

Choose **Meal ideas for now** or ask **“Suggest a meal for now”**. Genie uses India time and weather for the selected city to rank eligible dishes. For example, it can prioritize soup or sambar when it rains. Weather requests use the city’s reference coordinates. Genie prefers current conditions and can use an hourly forecast as a backup. If neither is available, it uses time of day. Suggestions come from open restaurants and respect the customer’s diet, allergens, and budget.

Genie rounds the temperature and groups precipitation conditions for ranking. Weather comes from [Open-Meteo](https://open-meteo.com/) or [MET Norway (CC BY 4.0)](https://api.met.no/doc/License).

To start a group order, add a dish to choose a restaurant. Open **Group order** in your cart and choose **Create group link**. Friends can use that link to send dish suggestions without an account. The host uses **Refresh suggestions** and chooses which dishes to add. The ordinary preview and approval flow places the order. The link expires after 24 hours, and the host can close it earlier. A link from the local preview is only accessible where that preview is available.

`POST /api/genie/chat` accepts `{"text":"..."}` and streams newline-delimited JSON events. For an approval, also send the `approval_id` from the preview currently shown to the user. The API binds that ID to the account and exact preview stage. `GET /api/genie/cart` reads the cart using MCP. Both accept the web session cookie or an eval bearer token.

`GET /api/genie/orders/:id/events` streams the current order status and subsequent changes as server-sent events. It accepts the web session cookie or an eval bearer token, checks order ownership, and ends after delivery or cancellation.

`GET /api/genie/history` returns the signed-in user's chat turns and any valid preview. It uses the web session cookie or an eval bearer token.

## Accounts and profiles

Twiggy uses a browser session for signup, login, profile editing, and logout. The active session determines which profile a request reads or edits. Supported diets are `veg`, `jain`, `eggetarian`, and `nonveg`. Budget amounts are whole rupees. The browser keeps its session in an HTTP-only cookie. Passwords use salted scrypt, and the database stores only a digest of each session token.

| Endpoint | Request |
| --- | --- |
| `POST /api/auth/signup` | JSON with `email`, `password` (12–128 characters), and `profile` with `address`, `city`, `diet`, `allergens`, and `budget` |
| `POST /api/auth/login` | JSON with `email` and `password` |
| `GET /api/profile` | Browser cookie or `Authorization: Bearer <token>` |
| `PATCH /api/profile` | Authenticated request with one or more profile fields in JSON, including an optional `delivery_location` with `lat` and `lng` |
| `POST /api/auth/logout` | Browser cookie and JSON `{}` |
| `POST /api/auth/mcp-token` | Signed-in browser cookie and JSON `{}`. Returns a six-hour bearer token for `/mcp`. |

The web app proxies `/api` to the local Express server. To use a different API origin, set `TWIGGY_API_ORIGIN` in `apps/web/.env.local` or the web build environment. Set `TWIGGY_WEB_ORIGIN` in the API environment when using a web origin other than the default local port 3000. In production, the API requires an HTTPS web origin and uses secure cookies. The API ignores forwarded client IPs by default. Set `TWIGGY_TRUST_PROXY_HOPS` only behind a verified fixed chain of proxies.

## Get an eval token

`POST /api/eval/token` accepts `diet`, `allergens`, `city`, and `budget`. Every successful call creates a separate eval user and returns `{"token":"..."}`. Tokens expire after six hours. Send the token as `Authorization: Bearer <token>` to the commerce API or to `/mcp`.

```powershell
$profile = @{ diet = 'veg'; allergens = @('peanuts'); city = 'Hyderabad'; budget = 500 } | ConvertTo-Json
$evalSession = Invoke-RestMethod -Method Post -Uri 'http://localhost:3001/api/eval/token' -ContentType 'application/json' -Body $profile
Invoke-RestMethod -Uri 'http://localhost:3001/api/profile' -Headers @{ Authorization = "Bearer $($evalSession.token)" }
```

Account endpoints reject bodies over 8 KB and rate-limit repeated signup, login, and eval token requests. Limits are per API process. Run `npm run db:prune-accounts` periodically to remove expired sessions, order confirmations and group links, eval users older than seven days, and MCP activity older than 30 days. It preserves registered accounts.

## Admin dashboard

Open `/admin` to sign in as an admin. Use **Restaurants** to filter by city and open or close a restaurant. Changes apply to customer search, cart validation, and checkout. **Orders** lists recent simulated orders, with pagination for older entries. **Refresh orders** reads the current simulator statuses.

Admin lists and customer activity histories show up to 10 entries per page. Use **Previous** and **Next** to move between pages.

Select a customer's email in **Orders** to open that customer's activity timeline directly. Orders placed by automated eval accounts appear as **Evaluation order**.

Click an order ID in **Orders** to open its details. The itemized bill uses the prices and quantities saved at checkout. The status timeline shows the simulator stages reached so far, including cancellation when applicable. Use **Refresh details** to check for a status change and **View customer activity** to open the registered customer's timeline.

In **User activity**, search registered customers by email and open a customer's timeline. It records signups, sign-ins, sign-outs, profile updates, MCP token creation, Genie messages, cart changes, and orders placed or cancelled. The timeline shows event labels, timestamps in IST, and order IDs. It omits chat content, addresses, credentials, and automated eval accounts. Existing signups and orders are imported from their stored timestamps. Other events start when the migration is installed.

In **MCP activity**, click a customer’s email to open their tool history, newest first. You can also open it from **User activity**. The account list includes registered customers with zero calls and evaluation accounts with recorded calls. Each entry shows the tool, its outcome, the authenticated session type, the time and duration, and an order ID or result code when available. For example, a rejected cart update can show `ALLERGEN_CONFLICT`. The history covers calls that reach one of the eight tool handlers after the migration and excludes raw tool arguments, chat messages, credentials, and confirmation IDs.

After migrating the database, create an admin with `npm run db:create-admin`. Run it with the same `DATABASE_URL` as the API and supply `TWIGGY_ADMIN_EMAIL` and `TWIGGY_ADMIN_PASSWORD` through the environment. For the local PGlite preview, use `postgresql://postgres:postgres@127.0.0.1:15432/postgres` as `DATABASE_URL`. In PowerShell:

```powershell
$env:TWIGGY_ADMIN_EMAIL = 'admin@example.test'
$adminSecret = Read-Host 'Admin password' -AsSecureString
$env:TWIGGY_ADMIN_PASSWORD = [pscredential]::new('twiggy-admin', $adminSecret).GetNetworkCredential().Password
try { npm.cmd run db:create-admin } finally {
  Remove-Item Env:TWIGGY_ADMIN_PASSWORD
  $adminSecret.Dispose()
}
```

The command creates a new admin account. Customer signup continues at `/`, and Genie uses the customer session. The admin dashboard uses a separate session for `/api/admin`.

## API checks

Set `TEST_DATABASE_URL` to a separate, migrated PostgreSQL database and run `npm run test:accounts`. The suite verifies signup, logout, login, profile isolation, all four evaluation diets, fresh tokens for repeated requests, expired-token rejection, and eval request limits. Run `npm run typecheck` and `npm run build:web` to check the API and web app.

Seed that test database with the official catalogue before running `npm run test:commerce`. It exercises combined filters, delivery pins, cart limits, unsafe dish rejection, and competing edits through the live HTTP routes.

Run `npm run test:orders` against the same seeded test database. It verifies confirmation ownership, expiry and reuse, checkout revalidation, the second approval above ₹2,000, competing placement requests, all tracking stages, and cancellation.

Run `npm run test:mcp` to verify input and output schemas, bearer authentication, per-user isolation, and the checkout guardrails through the MCP transport.

Run `npm run test:genie` to verify streamed chat, budget and allergy filters, quantity edits, swaps, checkout approval through MCP, and owner-only live updates through delivery or cancellation.

Run `npm run test:admin` to verify admin session isolation, restaurant availability at checkout, and the order overview.

## Genie evaluation

Start a migrated, seeded test API with the built-in interpreter. The runner creates a fresh eval account for each intent and places simulated orders for successful checkout cases.

```sh
npm run eval:genie -- --local-model
```

Use `--base-url` to target a different API origin. For machine-readable results, run `npm run --silent eval:genie -- --local-model --json`. Use `--local-model` for runs with the hosted model disabled.

The runner sends the original prompts through Genie's streaming chat endpoint and checks the resulting cart and order through the real MCP endpoint. It compares proposed dishes with the official catalogue and sends “yes” only after a valid preview. Totals above ₹2,000 must produce a second approval before the runner can place an order. Latency sums chat request durations per intent, including approval turns. Tool calls count Genie's attempted MCP calls. Independent verification calls and eval-token issuance are excluded from those two metrics.

### Measured results

Local run using the built-in interpreter, a freshly seeded PGlite database, and the HTTP API.

| Metric | Result |
| --- | ---: |
| Official sample intents exercised | 40 |
| Task success across all sample intents | 34/40 (85.0%) |
| Requests without an exact match in the supplied catalogue | 6 |
| Unexpected failures | 0 |
| Constraint violations | 0 |
| Simulated orders placed and verified through MCP | 17 |
| Average Genie MCP calls per intent | 3.95 |
| Average chat latency per intent | 175 ms |
| 95th-percentile chat latency per intent | 363 ms |
| Billed model cost for the run | $0.00 |
| Supplemental guardrail controls | 2/2 passed |

The six catalogue gaps were paneer biryani in Pune (#5), Spice House 7 in Bengaluru (#6), chicken biryani in Delhi and Pune (#15 and #29), and desserts within the requested budget in Mumbai and Hyderabad (#20 and #34). Genie left the carts empty in these cases. The supplemental controls verified two-stage approval on an available high-value basket and safe ordering from a restaurant with an injected description.

**Failure and fix.** In the baseline, case #6 received a generic no-match reply. Genie now names the restaurant the user requested and asks which other restaurants to check. The regression test verifies that the reply leaves the cart and order history untouched. Unexpected failures fell from one to zero on the rerun.

**Follow-up budget regression.** After an unavailable restaurant, changing the restaurant used to drop a ₹100 cap and produce a ₹228 preview. Genie now retains the cap across follow-up searches. The integration test verifies that the cart stays empty until the user explicitly raises the cap to ₹250. The new preview still requires approval.
