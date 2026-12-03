const express = require("express");
const http = require("http");
const path = require("path");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const { Server } = require("socket.io");
const db = require("./src/db");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: __dirname }),
  secret: process.env.SESSION_SECRET || "replace-this-development-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));

function requireUser(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Please sign in." });
  next();
}
function requireRole(role) {
  return (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ error: "Please sign in." });
    if (req.session.user.role !== role) return res.status(403).json({ error: "Not allowed for this role." });
    next();
  };
}
function publicUser(user) {
  return { id: user.id, name: user.name, role: user.role };
}

app.post("/api/auth/login", (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  const bcrypt = require("bcryptjs");
  if (!user || !bcrypt.compareSync(password || "", user.password_hash)) {
    return res.status(401).json({ error: "Invalid email or password." });
  }
  req.session.user = publicUser(user);
  res.json({ user: req.session.user });
});
app.post("/api/auth/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get("/api/auth/me", (req, res) => res.json({ user: req.session.user || null }));

app.get("/api/menu", requireUser, (req, res) => {
  const { category, type, available } = req.query;
  let sql = "SELECT * FROM menu_items WHERE 1=1";
  const args = [];
  if (category && category !== "All") { sql += " AND category = ?"; args.push(category); }
  if (type && type !== "all") { sql += " AND food_type = ?"; args.push(type); }
  if (available === "true") sql += " AND available = 1";
  sql += " ORDER BY category, name";
  res.json({ items: db.prepare(sql).all(...args) });
});
app.get("/api/orders/mine", requireRole("customer"), (req, res) => {
  const orders = db.prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC").all(req.session.user.id);
  res.json({ orders: orders.map(o => ({ ...o, items: db.prepare(
    "SELECT oi.*, mi.name FROM order_items oi JOIN menu_items mi ON mi.id=oi.menu_item_id WHERE oi.order_id=?"
  ).all(o.id) })) });
});
app.post("/api/orders", requireRole("customer"), (req, res) => {
  const { items, pickup_note = "" } = req.body || {};
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: "Cart is empty." });
  const getItem = db.prepare("SELECT * FROM menu_items WHERE id = ? AND available = 1");
  const insertOrder = db.prepare("INSERT INTO orders (user_id, status, total, pickup_note) VALUES (?, 'Placed', ?, ?)");
  const insertLine = db.prepare("INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, customization) VALUES (?, ?, ?, ?, ?)");
  try {
    const create = db.transaction(() => {
      let total = 0;
      const valid = items.map(line => {
        const menu = getItem.get(Number(line.menu_item_id));
        const qty = Math.max(1, Math.min(20, Number(line.quantity) || 1));
        if (!menu) throw new Error("One or more items are unavailable. Refresh the menu.");
        total += menu.price * qty;
        return { menu, qty, customization: String(line.customization || "").slice(0, 200) };
      });
      const result = insertOrder.run(req.session.user.id, total, String(pickup_note).slice(0, 200));
      valid.forEach(line => insertLine.run(result.lastInsertRowid, line.menu.id, line.qty, line.menu.price, line.customization));
      return Number(result.lastInsertRowid);
    });
    const id = create();
    const order = db.prepare("SELECT * FROM orders WHERE id=?").get(id);
    io.emit("order:new", order);
    res.status(201).json({ order });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get("/api/kitchen/orders", requireRole("kitchen"), (req, res) => {
  const orders = db.prepare("SELECT o.*, u.name AS customer_name FROM orders o JOIN users u ON u.id=o.user_id WHERE o.status != 'Picked Up' ORDER BY o.created_at ASC").all();
  res.json({ orders: orders.map(o => ({ ...o, items: db.prepare(
    "SELECT oi.*, mi.name FROM order_items oi JOIN menu_items mi ON mi.id=oi.menu_item_id WHERE oi.order_id=?"
  ).all(o.id) })) });
});
app.patch("/api/kitchen/orders/:id/status", requireRole("kitchen"), (req, res) => {
  const allowed = ["Preparing", "Ready for Pickup", "Picked Up"];
  const { status } = req.body || {};
  if (!allowed.includes(status)) return res.status(400).json({ error: "Invalid status transition." });
  const result = db.prepare("UPDATE orders SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status != 'Picked Up'").run(status, Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: "Active order not found." });
  const order = db.prepare("SELECT * FROM orders WHERE id=?").get(Number(req.params.id));
  io.emit("order:updated", order);
  res.json({ order });
});
app.patch("/api/kitchen/menu/:id/availability", requireRole("kitchen"), (req, res) => {
  const available = req.body.available ? 1 : 0;
  const result = db.prepare("UPDATE menu_items SET available=? WHERE id=?").run(available, Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: "Menu item not found." });
  const item = db.prepare("SELECT * FROM menu_items WHERE id=?").get(Number(req.params.id));
  io.emit("menu:updated", item);
  res.json({ item });
});

io.on("connection", socket => {
  // Session authentication is checked by API routes; events are broadcasts only.
  socket.emit("connected", { ok: true });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Campus Bites running at http://localhost:${PORT}`));
