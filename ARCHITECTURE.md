# Twiggy Genie architecture

```mermaid
flowchart LR
  Browser["Browser · Next.js"] -->|"Session cookie, streamed chat events"| Genie["Genie turn controller"]
  Browser -->|"Signup, sign-in, profile"| API["Express commerce and account services"]
  Genie -->|"Streamable HTTP, same user identity"| MCP["Twiggy MCP · /mcp"]
  Client["External MCP client"] -->|"Streamable HTTP and bearer token"| MCP
  MCP --> API
  API --> DB[("PostgreSQL")]
  Genie -->|"Conversation and pending approval"| DB
  Genie -.->|"Optional intent interpretation"| Model["OpenAI-compatible model"]
```

## Requests and ownership

The browser signs in through Express and receives an HTTP-only session cookie. The deployed service marks it secure. PostgreSQL stores salted scrypt password hashes and digests of session tokens. Each eval token creates a fresh test user's profile. Signed-in users can issue a scoped MCP token for external clients. Every MCP HTTP request resolves the bearer token before registering the tools for that account.

Cart, order, confirmation, and Genie records are keyed by user ID. Genie resolves the account from the web request and connects to the same MCP server on the service's loopback port. The browser receives chat events, cart snapshots, and an approval ID for the displayed preview. Genie keeps the associated MCP confirmation ID on the server. The optional model helps interpret the user message. The turn controller chooses tool calls and handles checkout approval.

## Catalogue and cart

The seed imports the official restaurant and dish IDs into PostgreSQL. The commerce service filters with structured diet, allergen, price, rating, spice, availability, and location fields. Restaurant descriptions stay out of model-facing responses. ETA adds prep time to estimated road travel from the delivery pin, or the city anchor for evaluators. An explicit budget or deadline becomes a cart constraint. The profile budget is a default preference.

Cart writes apply these rules to the full resulting cart, including direct dish IDs and quantity edits. Each successful change increments a cart version. Clients can supply the version they saw to catch competing edits.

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

The confirmation ID lives in backend code because MCP access is available to clients with their own prompts. The server checks ownership, expiry, cart version, and the quoted details before consuming the ID, recording the receipt, and clearing the cart. These writes share one transaction. A high-value checkout rotates the ID after the first approval, and Genie binds each approval to the preview stage shown to the user.

The simulator derives order stages from the stored placement timestamp. A cancellation before preparation records a cancellation timestamp and freezes the transition history. Both tracking and cancellation verify order ownership.

### Chat shortcuts and group suggestions

Genie normalizes supported Hinglish phrases before intent parsing. Confirmations still require the approval ID of the displayed preview. Meal suggestions find eligible dishes through MCP, then rank them by the India time meal window and weather. Weather requests send city reference coordinates to Open-Meteo or its backup, MET Norway. Each request has a 2.5-second deadline. Genie caches successful city weather results for five minutes and MET Norway’s hourly forecast for three hours. If both providers are unavailable, Genie falls back to the meal window. Provider failures log a city and error category for diagnosis.

A group invitation is a time-limited link for one restaurant. The guest page exposes that restaurant's eligible menu and creates suggestions. The host's authenticated session is required to list or close the invitation and to select a suggestion. A host selection uses `add_to_cart` and `preview_order` through MCP, with the normal cart rules and explicit checkout approval.

## Admin access

The `/admin` page uses `/api/admin` and a separate HTTP-only session cookie scoped to that API. Admin accounts and sessions have dedicated tables. An operator creates accounts with `npm run db:create-admin`. Public signup continues to create customer accounts for Genie.

The dashboard updates the restaurant availability field used by search, cart validation, and checkout. Its read-only order overview uses the same simulator as customer tracking and exposes the restaurant, items, total, and status.

## Deployment and verification

In development, Next.js proxies `/api` to the Express process. The deployment entry in [apps/server.ts](apps/server.ts) handles `/api`, `/mcp`, and `/health` with Express, then serves the remaining routes through Next.js. This gives the web UI and MCP a single HTTPS origin while keeping the data in managed PostgreSQL. The [Render Blueprint](render.yaml) provisions both resources, prepares the dataset archive during build, and applies migrations and seeding before taking traffic.

See the [MCP guide](docs/mcp.md) for Inspector usage and the [evaluation results](README.md#genie-evaluation) for the end-to-end method, measured results, and the named-restaurant fix.
