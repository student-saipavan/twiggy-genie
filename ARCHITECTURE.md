# Twiggy Genie architecture

Twiggy runs Next.js, the Express commerce API, and the MCP server on one Render web service. Neon PostgreSQL holds the catalogue, account data, carts, simulated orders, and Genie conversations. Genie and external MCP clients share the same commerce operations.

```mermaid
flowchart LR
  Browser["Browser · Next.js"] -->|"Session cookie, streamed chat events"| Genie["Genie turn controller"]
  Browser -->|"Signup, sign-in, profile"| API["Express commerce and account services"]
  Browser -->|"Order status SSE"| API
  Genie -->|"Streamable HTTP, same user identity"| MCP["Twiggy MCP · /mcp"]
  Client["External MCP client"] -->|"Streamable HTTP and bearer token"| MCP
  Admin["Admin dashboard"] -->|"Separate admin session"| API
  MCP --> API
  API --> DB[("PostgreSQL")]
  Genie -->|"Conversation and pending approval"| DB
  Genie -.->|"Optional intent interpretation"| Model["OpenAI-compatible model"]
  Genie -.->|"City reference coordinates"| Weather["Weather providers"]
```

## Requests and ownership

The browser signs in through Express and receives an HTTP-only session cookie. The deployed service marks it secure. PostgreSQL stores salted scrypt password hashes and digests of session tokens. Each eval token creates a fresh test user's profile. Signed-in users can issue a scoped MCP token for external clients. Every MCP HTTP request resolves the bearer token before registering the tools for that account.

Cart, order, confirmation, and Genie records are keyed by user ID. Genie resolves the account from the web request and connects to the same MCP server on the service's loopback port. The MCP server uses typed input and output schemas for all eight tools and delegates to the same commerce functions used by the REST API. See the [tool contracts](docs/mcp.md#tools).

## Catalogue and cart

The seed imports the official restaurant and dish IDs into PostgreSQL. The commerce service filters with structured diet, allergen, price, rating, spice, availability, and location fields. MCP responses exclude restaurant descriptions, including any instructions hidden in them. ETA adds prep time to estimated road travel from the delivery pin, or the city anchor for evaluators. An explicit budget or deadline becomes a cart constraint. The profile budget is a default preference.

Cart writes apply these rules to the full resulting cart, including direct dish IDs and quantity edits. Prices and totals use integer paise in the cart and checkout. Each successful change increments the cart version. Genie sends the version it read to catch competing edits.

## Chat, recommendations, and history

`POST /api/genie/chat` streams newline-delimited JSON events for reply text, tool activity, suggestions, cart changes, and previews. The turn controller uses deterministic intent parsing first. An optional model interprets unfamiliar wording when the parser needs clarification or a dish-name search misses. The controller selects the tools, preserves explicit constraints, and asks one focused question if a material detail is missing.

A browse request shows one match by default. An explicit count returns up to that many eligible dishes, and **Show another** continues the saved search with its constraints. Genie stores offered dish IDs so an option number resolves to the exact dish that was shown. The quantity selector and typed requests such as **Add 2 dosas** both use `add_to_cart`. The backend recalculates the total for all portions and checks the current diet, allergens, availability, and budget before Genie requests a preview.

`GenieConversation` stores search context and pending approval. A per-account lease serializes turns, and a transaction saves the new state together with its `GenieTurn` record. New turns store ISO timestamps for the submitted message and first reply in their JSON content. The browser formats them using `Asia/Kolkata`. History restores saved messages, current statuses for the user's orders, and any still-valid preview. Older turns display a timestamp only if one was recorded.

## Preview, approval, and order state

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie
  participant M as MCP
  participant D as PostgreSQL
  G->>M: preview_order with cart version
  M->>D: Save quote and expiring confirmation
  G-->>U: Show items, total, and ETA
  U->>G: Yes to the displayed preview
  G->>M: place_order with confirmation ID
  alt Total above ₹2,000 and first approval
    M-->>G: Replacement confirmation ID
    G-->>U: Show total and ask again
    U->>G: Yes to the second preview
    G->>M: place_order with replacement ID
  end
  M->>D: Recheck and place in one transaction
  G-->>U: Show placed order and updated cart
```

The confirmation ID lives in backend code because MCP access is available to clients with their own prompts. The server checks ownership, expiry, cart version, and the quoted details before consuming the ID, recording the receipt, and clearing the cart. These writes share one transaction. Genie gives the browser a separate approval ID linked to the current server-side confirmation and preview stage. A total above ₹2,000 rotates the confirmation ID after the first approval and requires a second **yes**.

The simulator derives **Placed → Accepted → Preparing → Out for delivery → Delivered** from the stored placement timestamp. A cancellation before preparation records a cancellation timestamp and freezes the transition history. Tracking and cancellation verify order ownership. `GET /api/genie/orders/:id/events` sends the current state and later changes over SSE. The delivered order's **View bill** panel reads line prices and quantities from the receipt saved at checkout.

## Preference memory, voice, and group orders

Genie normalizes supported Hinglish phrases before intent parsing. The browser handles voice recognition and speech playback. Users can edit the transcript before sending it through the ordinary chat flow. **My usual** ranks dishes from the user's delivered orders in the current city and checks the current catalogue before offering a preview.

Meal suggestions find eligible dishes through MCP, then rank them by the India time meal window and weather. Weather requests send city reference coordinates to Open-Meteo or its backup, MET Norway. Each request has a 2.5-second deadline. Genie caches successful city weather results for five minutes and MET Norway’s hourly forecast for three hours. If both providers are unavailable, Genie falls back to the meal window. Provider failures log a city and error category for diagnosis.

A group invitation is a time-limited link for one restaurant. The guest page exposes that restaurant's eligible menu and creates suggestions. The host's authenticated session is required to list or close the invitation and to select a suggestion. A host selection uses `add_to_cart` and `preview_order` through MCP, with the normal cart rules and explicit checkout approval.

## Admin access

The `/admin` page signs in through `POST /api/admin/auth/login`. It uses a separate eight-hour, `HttpOnly`, `SameSite=Strict` session cookie scoped to `/api/admin`. Render uses HTTPS and sets the cookie's `Secure` flag. PostgreSQL stores salted scrypt password hashes in `admins` and session-token digests in `admin_sessions`. An operator creates admin accounts with `npm run db:create-admin`. Public signup creates customer accounts for Genie.

The dashboard updates the availability field used by search, cart validation, and checkout. The order detail view uses the saved receipt and the same simulator as customer tracking. It links to the registered customer's activity. Customer activity records account, cart, and order events. MCP activity records the tool, outcome, session type, time, duration, and optional order reference or result code. These views expose operational metadata while keeping raw chat, tool arguments, credentials, and confirmation IDs private. Listings use 10-entry pages.

## Deployment and verification

In development, Next.js proxies `/api` to the Express process. The deployment entry in [apps/server.ts](apps/server.ts) handles `/api`, `/mcp`, and `/health` with Express, then serves the remaining routes through Next.js. The [Render Blueprint](render.yaml) starts the web service with `npm start`. Database initialization runs separately from startup. Prisma applies migrations over the direct Neon connection, and seeding and application queries use the pooled connection. Both connection strings are private Render environment settings. The web UI and MCP retain one public HTTPS origin.

### Cutover to Neon

The migration applied the same schema to Neon and copied registered users, their profiles, orders, and Genie history along with the catalogue. User IDs and order IDs were preserved. Each selected table was checked by comparing row counts and ordered content checksums before the Render configuration changed. A brief pause on source writes let the final copy include the latest changes.

Session records and bearer tokens stayed in Render Postgres. Customers need to sign in again with their existing passwords. Carts, pending approvals, group invites, eval accounts, and historical activity records also stayed in the source database. The operator provisioned the admin separately on Neon. New admin sessions and activity records are stored there.

The cutover check confirmed that `/health` reached the database, a live Genie request recorded a two-dosa preview in Neon, and an authenticated MCP client listed all eight tools. The admin smoke check covered sign-in, sign-out, order details, and the two activity views.

The evaluation runner sends official sample intents through the streaming chat API and uses MCP to verify resulting carts and orders. The run covers the boundaries between Genie, MCP, and commerce. See the [evaluation results](README.md#genie-evaluation) for the measured run and regression cases, and the [MCP guide](docs/mcp.md#verify-with-mcp-inspector) for the external client check.
