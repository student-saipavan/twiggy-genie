# Commerce API

Run the API and seed the database using the [README](../README.md). Every route below accepts the browser session cookie or `Authorization: Bearer <token>` from a fresh eval user. Search, menus, and carts use the authenticated user's city and saved dietary restrictions.

| Method and path | Result |
| --- | --- |
| `GET /api/restaurants` | Restaurants with at least one dish matching all requested filters. Includes the number of matches, lowest matching dish price, and fastest matching ETA for each restaurant. |
| `GET /api/restaurants/:id/menu` | Restaurant information and matching dishes with price, diet, known allergens, spice level, and ETA. |
| `GET /api/cart` | The authenticated user's cart, current revision, total in paise, ETA, saved request constraints, and any issues. |
| `POST /api/cart/items` | Applies one cart operation and returns the resulting cart. |

## Filter search and menus

Use `diet`, `veg=true`, `veg_type=veg|egg|nonveg`, `jain_friendly=true`, `exclude_allergens` (comma-separated), `min_price`, `max_price`, `max_eta_minutes`, `min_spice_level`, `max_spice_level`, and `query`. Price filters are in whole rupees and use inclusive limits. `query` matches a restaurant or dish name. Requests can narrow the profile's restrictions. An allergen the dataset cannot verify returns `ALLERGEN_UNVERIFIED`.

Search also supports `cuisine`, `min_rating` (restaurant rating), `open_only` (defaults to `true`), and `limit` (1–50, defaults to 20). On menus, `min_rating` filters dish ratings. The saved budget helps rank search suggestions. An explicit limit is needed to set a hard cart cap. A closed restaurant's menu is readable but its dishes cannot be added. Restaurant descriptions are excluded from these responses.

These PowerShell examples use `$evalSession` from the [README](../README.md#get-an-eval-token).

```powershell
$api = 'http://localhost:3001/api'
$headers = @{ Authorization = "Bearer $($evalSession.token)" }
Invoke-RestMethod "$api/restaurants?cuisine=Biryani&veg=true&max_price=300&min_rating=4&max_eta_minutes=40" -Headers $headers
Invoke-RestMethod "$api/restaurants/R004/menu" -Headers $headers
```

The same constraints must hold for one dish. A restaurant does not qualify just because one dish is cheap and another is fast.

## Delivery estimate

ETA is dish prep time plus simulated travel. Travel starts with the great-circle distance between the restaurant and delivery pin. Twiggy multiplies that distance by `1.25` for an approximate road route, models travel at `27 km/h`, rounds travel up to whole minutes, and adds three minutes for handoff. A cart uses the longest prep time in its single restaurant.

Registered users can set a delivery pin in their profile or send `{"delivery_location":{"lat":17.385,"lng":78.4867}}` to `PATCH /api/profile`. A location-free request returns null ETA unless it carries a time limit, in which case the API asks for a pin. Changing a saved address or city retires the previous pin unless a new one is provided. Eval users start with a documented city anchor from [the ETA policy](../apps/api/commerce/eta.ts). `eta_source` is `profile_pin`, `city_anchor`, or `null`. These are estimates for the simulator.

## Edit a cart

Send `operation` and the fields below as JSON to `POST /api/cart/items`. Omit `operation` for a simple add. Any operation can include `expected_version` from the latest cart to catch stale edits. Start at version `0` for a new user. If two edits target the same version, the losing edit gets `CART_CHANGED` and should read the cart again.

| Operation | Fields | Effect |
| --- | --- | --- |
| `add` | `dish_id`, optional `quantity` (defaults to 1) | Adds portions to that dish. |
| `set_quantity` | `dish_id`, `quantity` | Sets the total portions for an existing dish. Zero removes it. |
| `replace` | `dish_id`, `replacement_dish_id` | Swaps an existing dish and preserves its quantity. The old item stays if the swap fails. |
| `remove` | `dish_id` | Removes one dish from the cart. |
| `clear` | None | Empties the cart and retains request constraints. |
| `set_constraints` | `constraints` | Explicitly updates request constraints after a user correction. |
| `start_new` | Optional `constraints` | Clears the cart and starts a new request. |

`constraints` can contain `max_total_paise`, `max_eta_minutes`, `diet`, and `exclude_allergens` (an array). Add, quantity, and swap operations keep omitted limits and can only tighten existing ones. To change a limit after a user correction, send `set_constraints` with the new value or `null` to clear that request limit. An empty `exclude_allergens` array clears extra request allergies; saved profile allergies still apply. Checkout and order placement will recheck these rules in the next milestone.

One cart holds dishes from one restaurant. The API rejects closed restaurants, cross-city dishes, diet and allergen conflicts, and totals or ETAs above the request limit. A rejected edit leaves the old items and revision intact. If a profile change makes an existing item unsafe, the cart lists the issue and still lets the user remove items. Cart totals are the sum of item prices and quantities, with no fees in this milestone.

```powershell
$cart = Invoke-RestMethod "$api/cart" -Headers $headers
$edit = @{ dish_id = 'D0084'; expected_version = $cart.version; constraints = @{ max_total_paise = 30000; max_eta_minutes = 40 } } | ConvertTo-Json
Invoke-RestMethod "$api/cart/items" -Method Post -Headers $headers -ContentType 'application/json' -Body $edit
```
