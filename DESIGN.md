---
# gstack: design-md-format=spec
name: Twiggy Genie · Market Counter
description: A chat-first ordering workspace with pale green surfaces, forest green actions, and clearly labeled dish comparisons.
colors:
  primary: "#155744"
  on-primary: "#FFFFFF"
  background: "#F4F8ED"
  surface: "#FFFFFF"
  surface-soft: "#E5F1E6"
  text: "#172E24"
  text-muted: "#425A4E"
  line: "#CBD8C9"
  control-border: "#647B6E"
  focus: "#155744"
  success: "#155744"
  warning: "#77490E"
  warning-surface: "#FFF1D8"
  error: "#8C2929"
  error-surface: "#FBECEB"
typography:
  display:
    fontFamily: Bricolage Grotesque
    fontWeight: 800
    fontSize: "clamp(2rem, 5vw, 3.5rem)"
    lineHeight: 1.08
    letterSpacing: "-0.035em"
  body:
    fontFamily: DM Sans
    fontSize: 1rem
    lineHeight: 1.5
  label:
    fontFamily: DM Sans
    fontWeight: 600
    fontSize: 0.875rem
    lineHeight: 1.4
rounded:
  sm: 4px
  md: 8px
  lg: 12px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
  button-secondary:
    backgroundColor: "{colors.surface-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.md}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    borderColor: "{colors.control-border}"
    rounded: "{rounded.md}"
  dish-card:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line}"
    rounded: "{rounded.lg}"
  cart:
    backgroundColor: "{colors.surface-soft}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
---

# Twiggy Genie

## Overview

Buying through Genie should feel like asking for food at a counter where you can compare what is available and check the price before you order. Customers use Genie to browse and order from the seeded catalogue. Admins use Twiggy to manage restaurants and review orders and user activity. All product screens are task-focused app surfaces.

The approved direction is **A · Market Counter**. Its preview supplies the typefaces, five core colors, and desktop chat/cart composition. The proposal adds semantic feedback colors, touch targets, responsive rules, form states, and an admin layout as implementation defaults. Neither live restaurant photography nor decorative hero imagery is needed for this direction.

## Colors

Use pale green for the app canvas, white for working areas, and the soft green surface for the cart, selected navigation, and neutral positive feedback. Forest green identifies the primary action and focus. Keep error, warning, and status text explicit alongside color. Light surfaces suit ordering in a range of daylight and indoor conditions.

## Typography

Use Bricolage Grotesque for the wordmark and page headings. Keep active chat headings compact enough to leave room for dish options. Use DM Sans for forms, chat, dish names, pricing, and the admin tables. Use tabular numerals for prices, ratings, times, and quantity controls. Both faces are available from Google Fonts under the SIL Open Font License. Verify the production font files, retain their licenses, and prefer serving the required subsets with the app using swap behavior.

## Layout

- **Sign-in and signup.** Use one clearly labeled form with a forest-green submit action. Start with credentials and group delivery address, budget, diet, and allergens below them when creating an account. Keep the separate admin entry easy to find.
- **Genie chat.** On desktop, give the conversation the flexible column and the cart a narrow right rail. Keep the composer visible and show the ordering city and dietary constraints near the chat heading. New results start at the first dish. Each dish keeps price and Add together, with labeled ETA, prep time, and dish rating in the same order. Keep the tool trace expandable.
- **Cart and checkout.** Keep quantities and line prices aligned. The preview shows items, total, address, and ETA above the approval action. When a second approval is required, keep the exact amount visible and distinguish the approval step with text. The mobile cart opens from a visible Cart control and returns focus when closed.
- **Live tracking.** Put the current status first and show progress in order beneath it. Keep the order reference available for support.
- **Profile.** Group delivery location and food preferences so changes are easy to find. Keep labels visible and mark any optional delivery pin clearly.
- **Admin.** Use the same palette and typefaces with a denser layout. Keep Restaurants, Orders, and User activity in a consistent navigation area. Use readable rows, clear Open or Closed text, and an activity timeline with dates and order references.

Use a consistent spacing scale, with compact gaps inside one item and larger gaps between sections. Collapse to one customer column on narrow screens. Let admin rows wrap on mobile instead of leaking across the viewport. Verify widths from 320 px through desktop.

## Elevation & Depth

Use borders and surface tints for separation. Add a restrained, offset shadow only where an overlay needs to sit above the page, such as the mobile cart.

## Shapes

Reserve the largest radius for dish cards and major panels. Use the medium radius for buttons and fields and the small radius for labels. Keep dense admin rows flat.

## Components

Controls have visible labels, clear focus indicators, and a minimum 44 px target. Use a solid primary action, lighter secondary actions, and explicit disabled states. Show loading, empty, and error states within their normal layout. Keep dietary and allergen labels tied to the catalogue wording, including “No allergens listed” when applicable.

## Do’s and Don’ts

- Keep dish names, prices, and purchase controls grouped.
- Display preparation time and estimated delivery as separate measurements.
- Keep alerts and order statuses understandable without their background color.
- Avoid hiding cart totals, dietary details, or approval requirements behind affordances that users must discover.
- Avoid ornamental cards, decorative badges, and gradients on everyday ordering screens.

## Motion

Use short, functional transitions only for opening the mobile cart and giving feedback on state changes. Enter and exit with an ease-out curve, keep animations between 150 and 220 ms, and honor reduced motion. Order tracking updates its labels and progress without moving the composer or taking focus.

## Decisions Log

| Decision | Rationale |
|---|---|
| Market Counter selected from the comparison board | Chat remains the main way to order and the cart stays visible during desktop comparisons. |
| Shared tokens across customer screens and admin | Both experiences look like Twiggy while admin can use a denser row layout. |
| Live catalogue data throughout | Prices, ratings, and prep times stay tied to the selected dish ID. |

### Selected component options

| Area | Choices from the Market Counter board |
|---|---|
| Shared | Balanced visual foundation, solid and tinted controls, inline field feedback |
| Account | Single sign-in form, two-step signup, grouped profile and delivery pin, labeled diet and budget fields with allergen controls |
| Shopping | Top navigation, starter prompt panel, chat bubbles and fixed composer, collapsible tool trace, dish comparison list, inline next steps for empty results |
| Checkout | Cart rail with phone drawer, inline receipt, amount-first second confirmation, status timeline |
| Admin | Straight sign-in form, top tabs, city-filtered restaurant rows, compact order rows with pagination, customer search with inline timeline |
