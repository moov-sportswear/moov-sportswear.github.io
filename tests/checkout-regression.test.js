const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const html = fs.readFileSync("index.html", "utf8");
const start = html.indexOf("let sending = false;\nasync function placeOrder");
const end = html.indexOf("\n}\n\nconst tabLogin", start) + 2;
assert.ok(start >= 0 && end > 1, "placeOrder function must be present");
const source = html.slice(start, end);

class SearchParams {
  constructor(value) { this.value = value; }
  has(key) { return key === "preview" && this.value.includes("preview"); }
}

function harness({ preflight, rpc, changed = false, preview = false } = {}) {
  const state = {
    cart: [{ id: 7, size: "XL", qty: 1, color: "", price: 750 }],
    orders: [], paymentMethod: "InstaPay", shippingMethod: "InstaPay",
    promoCode: "", products: []
  };
  const counts = {
    fromCalls: 0, rpcCalls: 0, opened: 0, closed: 0,
    saved: 0, whatsappShippingNotice: null
  };
  const promoMsg = { textContent: "" };
  const orderMsg = { textContent: "" };
  const popup = {
    location: { href: "" },
    close() { counts.closed += 1; }
  };
  const location = { search: preview ? "?preview" : "", href: "" };
  const db = {
    from() {
      counts.fromCalls += 1;
      return { select: () => ({ order: () => preflight }) };
    },
    async rpc(name, args) {
      counts.rpcCalls += 1;
      if (typeof rpc === "function") return rpc(name, args);
      return rpc || {
        data: { id: 123, created_at: "2026-12-27T10:00:00Z", items: [] },
        error: null
      };
    }
  };
  const deps = {
    state,
    validateCustomerInfo: () => ({
      name: "Test Customer", phone: "01012345678",
      address: "Test address, Cairo"
    }),
    db, promoMsg, orderMsg,
    syncCartWithProducts: () => ({ changed, removed: 0, adjusted: 0, repriced: 0 }),
    normalizeProducts: value => value,
    save: () => { counts.saved += 1; },
    renderPaymentMethod: () => {},
    window: { open: () => { counts.opened += 1; return popup; } },
    location, URLSearchParams: SearchParams,
    alert: () => {}, toOrder: value => value,
    closeOverlays: () => {},
    buildWhatsAppMessage: (order, shippingNotice) => {
      counts.whatsappShippingNotice = shippingNotice;
      return "https://wa.me/test";
    }
  };
  const instance = new Function(
    ...Object.keys(deps),
    source + "; return { placeOrder, getSending: () => sending };"
  )(...Object.values(deps));
  return { ...instance, state, counts, promoMsg, location };
}

test("blocks a second tap while stock preflight is pending", async () => {
  let resolve;
  const pending = new Promise(r => { resolve = r; });
  const app = harness({ preflight: pending });
  const first = app.placeOrder(true, false);
  const second = app.placeOrder(true, false);
  assert.equal(app.counts.fromCalls, 1);
  assert.equal(app.counts.rpcCalls, 0);
  resolve({ data: [{ id: 7 }], error: null });
  await Promise.all([first, second]);
  assert.equal(app.counts.rpcCalls, 1);
  assert.equal(app.state.cart.length, 0);
});

test("handles a rejected stock preflight without creating an order", async () => {
  const app = harness({ preflight: Promise.reject(new Error("offline")) });
  await app.placeOrder(true, false);
  assert.equal(app.counts.rpcCalls, 0);
  assert.equal(app.counts.closed, 1);
  assert.equal(app.getSending(), false);
  assert.match(app.promoMsg.textContent, /مشكلة في الاتصال/);
});

test("handles a Supabase preflight error response", async () => {
  const app = harness({
    preflight: Promise.resolve({ data: null, error: { message: "offline" } })
  });
  await app.placeOrder(true, false);
  assert.equal(app.counts.rpcCalls, 0);
  assert.equal(app.counts.closed, 1);
  assert.equal(app.getSending(), false);
});

test("does not create an order when the cart changed during preflight", async () => {
  const app = harness({
    preflight: Promise.resolve({ data: [{ id: 7 }], error: null }),
    changed: true
  });
  await app.placeOrder(true, false);
  assert.equal(app.counts.rpcCalls, 0);
  assert.equal(app.state.cart.length, 1);
  assert.equal(app.counts.saved, 1);
  assert.equal(app.getSending(), false);
});

test("preserves the cart if the order RPC rejects", async () => {
  const app = harness({
    preflight: Promise.resolve({ data: [{ id: 7 }], error: null }),
    rpc: async () => { throw new Error("RPC offline"); }
  });
  await app.placeOrder(true, false);
  assert.equal(app.counts.rpcCalls, 1);
  assert.equal(app.counts.closed, 1);
  assert.equal(app.state.cart.length, 1);
  assert.equal(app.getSending(), false);
});

test("prepaid success clears cart and routes to tracking plus WhatsApp", async () => {
  const app = harness({
    preflight: Promise.resolve({ data: [{ id: 7 }], error: null })
  });
  await app.placeOrder(true, false);
  assert.equal(app.counts.opened, 1);
  assert.equal(app.state.cart.length, 0);
  assert.equal(app.location.href, "track.html?id=123");
  assert.equal(app.counts.whatsappShippingNotice, false);
});

test("cash-on-delivery success routes to tracking without opening WhatsApp", async () => {
  const app = harness({
    preflight: Promise.resolve({ data: [{ id: 7 }], error: null })
  });
  app.state.paymentMethod = "COD";
  await app.placeOrder(false, false);
  assert.equal(app.counts.opened, 0);
  assert.equal(app.state.cart.length, 0);
  assert.equal(app.location.href, "track.html?id=123");
});

test("preview mode never queries stock or creates an order", async () => {
  const app = harness({ preflight: Promise.resolve({ data: [], error: null }), preview: true });
  await app.placeOrder(true, false);
  assert.equal(app.counts.fromCalls, 0);
  assert.equal(app.counts.rpcCalls, 0);
});

test("all inline JavaScript blocks in storefront pages parse", () => {
  for (const file of ["index.html", "admin.html", "track.html"]) {
    const page = fs.readFileSync(file, "utf8");
    const blocks = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    let checked = 0;
    for (const [, attrs, body] of blocks) {
      if (/\bsrc\s*=/.test(attrs) || /application\/(?:ld\+json|json)/.test(attrs)) continue;
      new Function(body);
      checked += 1;
    }
    assert.ok(checked > 0, file + " should contain inline scripts");
  }
});


test("checkout restores a valid saved shipping zone and rejects invalid values", () => {
  const html = fs.readFileSync("index.html", "utf8");
  const start = html.indexOf("const savedRaw = (() => {");
  const end = html.indexOf("\nlet isDev = false;", start);
  assert.ok(start >= 0 && end > start, "storefront state initializer exists");
  const initializer = html.slice(start, end);
  const load = saved => new Function("localStorage", "SHIPPING_ZONES", "normalizeProducts",
    initializer + "; return state;")(
      { getItem: () => JSON.stringify(saved), removeItem: () => {} },
      { cairo: { label: "Cairo", fee: 80 }, delta: { label: "Delta", fee: 100 } },
      value => value
    );
  assert.equal(load({ zone: "cairo" }).zone, "cairo");
  assert.equal(load({ zone: "unknown" }).zone, "");
});
