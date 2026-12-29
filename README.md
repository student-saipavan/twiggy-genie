# Twiggy Genie

Twiggy Genie is a simulated food delivery app built for India AI Open. Genie uses the same ordering tools as external MCP clients, from finding a dish to tracking delivery.

- [Open Genie on Render](https://twiggy-genie-zp1v.onrender.com)
- [Open the admin dashboard](https://twiggy-genie-zp1v.onrender.com/admin)
- [MCP endpoint](https://twiggy-genie-zp1v.onrender.com/mcp) · Streamable HTTP with a [bearer token](#get-an-eval-token)

## What's included

| Area | Features |
| --- | --- |
| Accounts and catalogue | Customer signup and login, delivery address and pin, diet, allergens, and default budget. Official dataset with 120 restaurants and 3,000 dishes across six cities. |
| Commerce API | Filters for cuisine, diet, price, rating, spice, allergens, and delivery ETA. Menus, cart edits, simulated order tracking, and cancellation before preparation. ETA combines prep time and distance-based travel. |
| MCP server | Eight typed tools for search, menu, cart, preview, placement, tracking, and cancellation. Per-user bearer authentication and expiring checkout confirmations. Verified with MCP Inspector. |
| Genie chat | Streaming replies and tool trace, one recommendation by default, ranked lists on request, dish cards with portion selection, a live cart, and chat history with IST timestamps. Orders update live and show an itemized bill after delivery. |
| Ordering safeguards | Backend checks diet, allergens, budget, availability, and ETA constraints. Genie waits for explicit approval and asks again above ₹2,000. Restaurant descriptions stay out of tool responses. |
| Extras | Voice input and spoken replies, common Hinglish phrases, “my usual” from past orders, group meal suggestions, and meal ideas based on city weather and time of day. |
| Admin | Separate sign-in, restaurant availability controls, order details and bills, customer activity, and per-user MCP call history. |

## AI usage log

Codex assisted with planning, implementation, debugging, tests, documentation, and deployment. I chose the project milestones and chat behavior, tested interactions in the browser, and reported issues such as wording misses and the scrolling quantity selector. I used those examples to direct fixes and verify the expected behavior.

| Stage | How AI helped | How the work was checked |
| --- | --- | --- |
| Planning and implementation | Codex helped break the brief into milestones and implement the commerce API, MCP tools, Genie chat, and admin dashboard. | Checked the required API paths, tool names, and checkout flow. MCP Inspector verified the eight tool schemas. |
| Chat and UI fixes | Codex investigated examples where Genie misread wording or lost a budget across turns. It added regression tests and replaced the quantity dropdown with inline buttons. | The follow-up budget test checks that the original cap stays in effect. Desktop and mobile browser tests verified that the buttons update the total and preview without jumping the chat. |
| Evaluation and release | Codex helped run the sample-intent evals, move the approved records to Neon, and test the deployed service. | Compared the migrated data and verified a live chat write in Neon. Ran five live MCP checks covering auth, peanuts, vegetarian diet, budget, and checkout through delivery. See the [live results](#live-mcp-smoke-test) and [sample-intent results](#measured-results). |

In the running app, Genie's optional hosted LLM fallback helps interpret unfamiliar wording and typos. The commerce backend enforces diet, allergens, budgets, and confirmation IDs. Genie shows the order preview and waits for the user's approval before calling checkout.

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

The [Render Blueprint](render.yaml) defines one Node.js web service in Singapore. The live service uses PostgreSQL on Neon Free in the same region. Render starts the web app and API with `npm start` on the same origin. Database migrations and catalogue seeding run separately so an idle instance can wake up sooner.

For a new deployment, create a PostgreSQL database first. In a private shell, set `DATABASE_URL` to the pooled connection and `DIRECT_DATABASE_URL` to the direct connection for Prisma migrations. Run `npm ci`, `npm run db:generate`, `npm run db:migrate`, and `npm run db:seed` from the repository root. Then enter both connection strings in Render's private environment settings during setup. Apply new migrations and catalogue changes separately before deploying a version that needs them. [Open the Render setup for Twiggy Genie](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2Fstudent-saipavan%2Ftwiggy-genie) and use `main`.

| Route on the deployed HTTPS origin | Purpose |
| --- | --- |
| `/` | Genie web app |
| `/admin` | Separate admin sign-in and dashboard |
| `/mcp` | Authenticated MCP endpoint |
| `/health` | Service and database health |
| `/api/eval/token` | Issues a fresh eval bearer token |

Use the site URL and its `/mcp` URL for the submission. Run the [Inspector check](docs/mcp.md#verify-with-mcp-inspector) using the deployed origin and a token issued by that deployment. If you add a custom host, set `TWIGGY_WEB_ORIGIN` to that HTTPS origin. The default Render hostname is detected automatically.

The free web service can take about a minute to wake after inactivity. Neon Free also suspends idle database compute and resumes it when a query arrives. [Render free plan limits](https://render.com/docs/free) · [Neon free plan limits](https://neon.com/docs/introduction/plans)

### Live database migration

Twiggy moved from Render Postgres to Neon Free while keeping the same Genie and MCP URLs. The verified copy included **2 registered customers, 42 saved chat turns, 4 orders, 120 restaurants, and 3,000 dishes**. Customer profiles and existing passwords carried over. Sign in again to restore your chat history and issue a fresh MCP token for external clients. Active carts, pending checkout previews, group links, and earlier activity logs stayed in the source database.

After the switch, a live two-dosa request produced a preview and saved its chat turn in Neon. An authenticated MCP client listed all eight typed tools and read the test cart. The preview stayed pending approval.

## Order with Genie

Try **“I want spicy food under ₹500”** for one eligible recommendation. Ask **“Show another”** for the next match or **“Show me the top 4 paneer dishes under ₹500”** for a ranked list. Genie shows up to the requested number of eligible dishes. Cards show the price, prep time, dish rating, and delivery estimate when available. Ask for the cheapest, highest-rated, or fastest option to change the ranking. Fastest delivery requires a saved delivery pin.

To try multiple portions, set your city to **Bengaluru** and ask **“Show me dosas under ₹1,000.”** Use **+** or **−** on the dish card to set the quantity to **2**, then press **Add**. You can also type **“Add 2 dosas”** directly. Genie checks the total for both portions before updating the cart and preparing a preview. For an item already in the cart, say **“Make it two”** or use the cart quantity controls. You can also say **“Swap the biryani for something less spicy.”**

When a material detail is unclear, Genie asks a focused question. The checkout preview shows the items, quantities, total, and available ETA. Reply **yes** to approve it. Totals above ₹2,000 require a second **yes** after Genie shows the amount again. If you declined and want to review the same cart later, ask for a **“new preview.”**

Use the **microphone icon** to dictate a message in a browser that supports speech recognition. Allow microphone access, then review or edit the transcript before pressing **Send**. Use the **speaker icon** to turn spoken replies and order previews on or off. Voice features use the browser's speech services and keep the normal checkout confirmation flow. The app sends only the text you submit to the Genie chat API.

After you place an order, its card in the chat updates automatically through Server-Sent Events (SSE). The simulator progresses through **Placed → Accepted → Preparing → Out for delivery → Delivered**. Select **View bill** on the delivered order card to see the itemized receipt. If you cancel before preparation starts, the card updates to **Cancelled**.

Genie saves chat messages and tool calls to your account. New messages and replies show **Indian Standard Time (IST)**, regardless of the browser's time zone. Refreshing or signing back in restores the conversation, saved timestamps, and current order statuses. Older messages created before timestamps were recorded display without a time. An order preview returns only while it is still valid for your cart.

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
$twiggyApi = 'https://twiggy-genie-zp1v.onrender.com' # Use http://localhost:3001 for local development
$profile = @{ diet = 'veg'; allergens = @('peanuts'); city = 'Hyderabad'; budget = 500 } | ConvertTo-Json
$evalSession = Invoke-RestMethod -Method Post -Uri "$twiggyApi/api/eval/token" -ContentType 'application/json' -Body $profile
Invoke-RestMethod -Uri "$twiggyApi/api/profile" -Headers @{ Authorization = "Bearer $($evalSession.token)" }
```

The authenticated MCP endpoint is `$twiggyApi/mcp`. Its eight tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. See the [MCP Inspector walkthrough](docs/mcp.md#verify-with-mcp-inspector) for an example connection.

Account endpoints reject bodies over 8 KB and rate-limit repeated signup, login, and eval token requests. Limits are per API process. Run `npm run db:prune-accounts` periodically to remove expired sessions, order confirmations and group links, eval users older than seven days, and MCP activity older than 30 days. It preserves registered accounts.

## Admin dashboard

Open `/admin` to sign in as an admin. Use **Restaurants** to filter by city and open or close a restaurant. Changes apply to customer search, cart validation, and checkout. **Orders** lists recent simulated orders, with pagination for older entries. **Refresh orders** reads the current simulator statuses.

Admin lists and customer activity histories show up to 10 entries per page. Use **Previous** and **Next** to move between pages.

Select a customer's email in **Orders** to open that customer's activity timeline directly. Orders placed by automated eval accounts appear as **Evaluation order**.

Click an order ID in **Orders** to open its details. The itemized bill uses the prices and quantities saved at checkout. The status timeline shows the simulator stages reached so far, including cancellation when applicable. Use **Refresh details** to check for a status change and **View customer activity** to open the registered customer's timeline.

In **User activity**, search registered customers by email and open a customer's timeline. It records signups, sign-ins, sign-outs, profile updates, MCP token creation, Genie messages, cart changes, and orders placed or cancelled. The timeline shows event labels, timestamps in IST, and order IDs. It omits chat content, addresses, credentials, and automated eval accounts. On the live deployment, activity recording began at the Neon cutover. Older migrated orders are available in **Orders** and their order-detail pages.

In **MCP activity**, click a customer’s email to open their tool history, newest first. You can also open it from **User activity**. The account list includes registered customers with zero calls and evaluation accounts with recorded calls. Each entry shows the tool, its outcome, the authenticated session type, the time and duration, and an order ID or result code when available. For example, a rejected cart update can show `ALLERGEN_CONFLICT`. The history covers calls that reach one of the eight tool handlers and excludes raw tool arguments, chat messages, credentials, and confirmation IDs.

### Live admin sign-in

The operator provisioned the live admin account on Neon after the migration. Use the operator-provided credentials at the [Render admin sign-in](https://twiggy-genie-zp1v.onrender.com/admin). Sign-in and sign-out, protected access, the restaurant list, all four migrated orders, itemized bills, status timelines, and the customer and MCP activity views were verified on Render.

To add an admin to a deployed instance, run `npm run db:create-admin` with the instance's `DATABASE_URL`, `TWIGGY_ADMIN_EMAIL`, and a `TWIGGY_ADMIN_PASSWORD` of 12–128 characters supplied in a private environment. The command creates an account and reports a duplicate if that email is already registered. Use the demo credentials below for local setup only.

### Local demo sign-in

| Field | Local demo value |
| --- | --- |
| Sign-in page | <http://localhost:3000/admin> |
| Email | `admin-demo@example.test` |
| Password | `Twiggy-local-demo-42!` |

After migrating your local database, create this demo account from the repository root. The command uses the same local `DATABASE_URL` as the API. For the optional PGlite preview, use its local PostgreSQL connection address as `DATABASE_URL`.

```powershell
$env:TWIGGY_ADMIN_EMAIL = 'admin-demo@example.test'
$env:TWIGGY_ADMIN_PASSWORD = 'Twiggy-local-demo-42!'
try { npm.cmd run db:create-admin } finally {
  Remove-Item Env:TWIGGY_ADMIN_EMAIL, Env:TWIGGY_ADMIN_PASSWORD
}
```

## API checks

Set `TEST_DATABASE_URL` to a separate, migrated PostgreSQL database and run `npm run test:accounts`. The suite verifies signup, logout, login, profile isolation, all four evaluation diets, fresh tokens for repeated requests, expired-token rejection, and eval request limits. Run `npm run typecheck` and `npm run build:web` to check the API and web app.

Seed that test database with the official catalogue before running `npm run test:commerce`. It exercises combined filters, delivery pins, cart limits, unsafe dish rejection, and competing edits through the live HTTP routes.

Run `npm run test:orders` against the same seeded test database. It verifies confirmation ownership, expiry and reuse, checkout revalidation, the second approval above ₹2,000, competing placement requests, all tracking stages, and cancellation.

Run `npm run test:mcp` to verify input and output schemas, bearer authentication, per-user isolation, and the checkout guardrails through the MCP transport.

Run `npm run test:genie` to verify streamed chat, budget and allergy filters, multi-portion selections, quantity edits, swaps, saved timestamps, checkout approval through MCP, and owner-only live updates through delivery or cancellation.

Run `npm run test:admin` to verify admin session isolation, restaurant availability at checkout, customer and MCP activity, and pagination. The release with IST timestamps and quantity selection passed **63 automated tests** across the full suite. The Render smoke test verified a two-dosa preview through the card selection and through typed chat, with the order still awaiting approval.

### Live MCP smoke test

**5/5 checks passed** on the [deployed `/mcp` endpoint](https://twiggy-genie-zp1v.onrender.com/mcp). The run minted fresh tokens through `/api/eval/token`, listed tools in MCP Inspector, and called tools over Streamable HTTP. The primary test profile was vegetarian, avoided peanuts, and used a ₹300 checkout cap in Hyderabad.

| Check | Result | Observed behavior |
| --- | --- | --- |
| Bearer token and tool schemas | Pass | Fresh tokens represented separate eval users. Inspector listed all eight tools with input and output schemas. An unauthenticated request returned HTTP 401. |
| Peanut restriction | Pass | The menu excluded peanut-containing Lemon Rice (Special). Adding it by ID returned `ALLERGEN_CONFLICT` and left the cart empty. |
| Vegetarian restriction | Pass | Adding Hyderabadi Chicken Biryani (Combo) returned `DIET_CONFLICT` and left the cart empty. |
| Cart budget and quantity | Pass | A ₹228 dish was rejected at a ₹200 cap. One portion fit the ₹300 cap, and increasing it to two portions at ₹456 returned `BUDGET_EXCEEDED`. The cart stayed at one portion. |
| Confirmation and tracking | Pass | Missing, unknown, reused, and other-user confirmation IDs were rejected. The valid preview placed one ₹228 Veg Dum Biryani (Special) simulated order, cleared the cart, and reached `DELIVERED` through all five stages. |

To repeat the connection check, follow the [eval token instructions](#get-an-eval-token) and [MCP Inspector walkthrough](docs/mcp.md#verify-with-mcp-inspector) with the deployed origin.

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
| Average chat latency per intent | 62 ms |
| 95th-percentile chat latency per intent | 122 ms |
| Billed model cost for the run | $0.00 |
| Supplemental guardrail controls | 2/2 passed |

The six catalogue gaps were paneer biryani in Pune (#5), Spice House 7 in Bengaluru (#6), chicken biryani in Delhi and Pune (#15 and #29), and desserts within the requested budget in Mumbai and Hyderabad (#20 and #34). Genie left the carts empty in these cases. The supplemental controls verified two-stage approval on an available high-value basket and safe ordering from a restaurant with an injected description.

**Failure and fix.** In the baseline, case #6 received a generic no-match reply. Genie now names the restaurant the user requested and asks which other restaurants to check. The regression test verifies that the reply leaves the cart and order history untouched. Unexpected failures fell from one to zero on the rerun.

**Follow-up budget regression.** After an unavailable restaurant, changing the restaurant used to drop a ₹100 cap and produce a ₹228 preview. Genie now retains the cap across follow-up searches. The integration test verifies that the cart stays empty until the user explicitly raises the cap to ₹250. The new preview still requires approval.
