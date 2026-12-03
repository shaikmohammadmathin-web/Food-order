# Campus Bites — Campus Food Pre-ordering App

A local-first student project demonstrating customer ordering, a persistent cart, a kitchen queue, role-based access and real-time order updates.

## 1. Run locally

Requirements: Node.js 18+ and npm.

```bash
npm install
npm start
```

Open http://localhost:3000.

Demo accounts:
- Student: `student@campus.test` / `student123`
- Kitchen: `kitchen@campus.test` / `kitchen123`

The SQLite database is created automatically on first run. To reset demo data, stop the server and delete `campus-bites.db` and `sessions.sqlite`.

## 2. System architecture

- Browser: vanilla JavaScript ES modules; separate customer and kitchen modules.
- HTTP API: Express handles login, menu reads, order creation, order history, kitchen queue and status/availability changes.
- Realtime: Socket.IO broadcasts `order:new`, `order:updated`, and `menu:updated`.
- Persistence: SQLite stores users, menu items, orders, order lines and sessions.
- Authorization: Express session cookie plus role checks (`customer` / `kitchen`).

## 3. Database schema

- `users(id, name, email, password_hash, role)`
- `menu_items(id, name, description, category, food_type, price, available, image)`
- `orders(id, user_id, status, total, pickup_note, created_at, updated_at)`
- `order_items(id, order_id, menu_item_id, quantity, unit_price, customization)`

`orders.user_id` references `users.id`; `order_items.order_id` references `orders.id`; `order_items.menu_item_id` references `menu_items.id`.

## 4. Cart & order state logic

1. Cart changes are saved in browser `localStorage` under `campus-bites-cart-v1`, so refreshes retain the cart.
2. Checkout sends item IDs and quantities; the server re-reads current menu prices and availability and calculates the total (never trust browser totals).
3. An order starts at `Placed`.
4. Kitchen advances it to `Preparing`, then `Ready for Pickup`, then `Picked Up`.
5. Each successful update is persisted in SQLite and broadcast to connected browsers. Customer order history refreshes when an update arrives.
6. Menu availability can be switched by kitchen; unavailable items cannot be ordered.

## 5. API documentation

All routes are same-origin JSON endpoints. Sign-in is required except login.

| Method | Endpoint | Role | Purpose |
|---|---|---|---|
| POST | `/api/auth/login` | Public | Sign in with email/password |
| POST | `/api/auth/logout` | Signed in | End session |
| GET | `/api/auth/me` | Public | Current session user |
| GET | `/api/menu?category=Rice&type=veg&available=true` | Signed in | Filter menu |
| POST | `/api/orders` | Customer | Create order from `{items:[{menu_item_id,quantity,customization}],pickup_note}` |
| GET | `/api/orders/mine` | Customer | Customer's orders and lines |
| GET | `/api/kitchen/orders` | Kitchen | Active kitchen queue |
| PATCH | `/api/kitchen/orders/:id/status` | Kitchen | Set `Preparing`, `Ready for Pickup` or `Picked Up` |
| PATCH | `/api/kitchen/menu/:id/availability` | Kitchen | Set `{available:true|false}` |

Socket.IO events:
- `order:new`: newly created order
- `order:updated`: status change
- `menu:updated`: availability change

## 6. Frontend modules

- `public/index.html`: login, customer and kitchen shells.
- `public/js/app.js`: session bootstrap, role-based view selection and socket event wiring.
- `public/js/api.js`: shared JSON API helper.
- `public/js/cart.js`: localStorage cart operations.
- `public/js/customer.js`: menu filters, cart rendering, checkout and order history.
- `public/js/kitchen.js`: live queue, status buttons and menu availability.
- `public/css/styles.css`: responsive interface styles.

## 7. Suggested local tests

1. Sign in as student in one browser window; add two dishes; refresh and verify the cart remains.
2. Open a private/incognito window and sign in as kitchen.
3. Place an order from the student window. It should appear in the kitchen queue without refreshing.
4. Click **Start preparing**, then **Mark ready**. The student's order history should update live.
5. In kitchen menu availability, switch an item off. The customer menu should update and the item should disappear when “Available now” is checked.
6. Try opening a kitchen API endpoint while signed in as a student; it should return HTTP 403.

## 8. Production hardening checklist

This is a learning/demo foundation, not a production payment system. Before deployment:
- Set a long random `SESSION_SECRET`; use HTTPS and secure cookie settings behind a trusted proxy.
- Add CSRF protection, rate limiting, input validation and audit logging.
- Restrict Socket.IO room subscriptions by authenticated user/role rather than broadcasting all events.
- Validate legal status transitions server-side and add optimistic concurrency/version checks.
- Add admin-managed menu CRUD, kitchen staffing, pickup slots, order cancellation/refunds and notifications.
- Integrate a compliant payment provider only after server-side payment verification; never store card data.
- Use managed database/backups and monitoring for production.
