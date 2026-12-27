# Twiggy MCP

Connect to `http://127.0.0.1:3001/mcp` with the **Streamable HTTP** transport. For a deployment, use the HTTPS origin of the commerce API followed by `/mcp`. Each request uses `Authorization: Bearer <token>` to identify the user. Cart and order state is stored in PostgreSQL, so tools can be called from separate client connections.

## Get a token

Use [the eval token command](../README.md#get-an-eval-token) for a fresh test account. Its profile determines the city, diet, allergens, and default budget. For your registered account, send `POST /api/auth/mcp-token` with `Content-Type: application/json` and body `{}` from your signed-in Twiggy web session. The returned token grants access to `/mcp` for six hours. Keep it private because it can place and cancel orders for that account.

## Verify with MCP Inspector

Start the migrated, seeded API from the repository root. After minting a token with the PowerShell command in the README, run:

```powershell
$mcpUrl = 'http://127.0.0.1:3001/mcp'
$authHeader = "Authorization: Bearer $($evalSession.token)"
npm.cmd exec --yes --package=@modelcontextprotocol/inspector@2.12.0 -- mcp-inspector --cli $mcpUrl --transport http --header $authHeader --method tools/list --strict
npm.cmd exec --yes --package=@modelcontextprotocol/inspector@2.12.0 -- mcp-inspector --cli $mcpUrl --transport http --header $authHeader --method tools/call --tool-name get_menu --tool-arg restaurant_id=R004
```

The menu example uses the Hyderabad profile from the README. Inspector 2.12.0 verified all eight typed tools with both `--protocol-era legacy` and `--protocol-era modern`. The full search, menu, cart, preview, placement, tracking, and cancellation flow was verified over Streamable HTTP.

## Tools

| Tool | Arguments | Success result |
| --- | --- | --- |
| `search_restaurants` | Optional `cuisine`, `query`, `dish_query`, `diet`, `veg`, `veg_type`, `jain_friendly`, `exclude_allergens`, `min_price`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice_level`, `max_spice_level`, `open_only`, and `limit` | Matching restaurants in the authenticated user's city. Use `dish_query` to require a match in the dish name. |
| `get_menu` | `restaurant_id` plus the dish filters from search. | Restaurant and matching dishes. |
| `add_to_cart` | `dish_id` and optional `quantity` for an add. Supports the operations and fields in [Edit a cart](commerce-api.md#edit-a-cart). | Updated cart with its version, total, ETA, and constraints. |
| `view_cart` | Empty object. | Current cart. |
| `preview_order` | Optional `expected_version`. | Receipt preview with the confirmation ID and expiry. |
| `place_order` | `confirmation_id` from the approved preview. | `outcome: "placed"` and an `order`, or `outcome: "second_confirmation_required"` and a replacement confirmation ID. |
| `track_order` | `order_id` from `order.id`. | Current status, history, and cancellation availability. |
| `cancel_order` | `order_id` from `order.id`. | Cancelled order. |

Set `rank_dishes_by` on `search_restaurants` to rank restaurants by their best eligible dish. Accepted values are `rating`, `delivery`, `price`, and `spice`. Delivery ranking requires a delivery location.

Search and menu price filters use whole rupees. For a user's explicit ₹300 total budget, pass `"constraints":{"max_total_paise":30000}` to the cart tool. Carry over any request-specific diet, allergens, and time limit when adding dishes. The server applies the signed-in profile on every relevant operation, and restaurant descriptions are excluded from tool responses.

Show the preview and wait for explicit user approval before calling `place_order`. Above ₹2,000, show the total again and wait for a separate approval before submitting the replacement confirmation ID. Successful tool results contain structured data plus matching JSON in the text content for client compatibility. Commerce rule failures return `isError: true` with a JSON error code and message in the text content. Missing, invalid, and expired bearer credentials receive HTTP 401.
