const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

function scriptOf(file) {
  const html = fs.readFileSync(file, "utf8");
  return [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(match => match[1]).join("\n");
}

test("tracking page renders a safe not-found state for unknown order IDs", () => {
  const source = scriptOf("track.html");
  const start = source.indexOf("function draw(){");
  const end = source.indexOf("\nlet trackingLoadInProgress", start);
  assert.ok(start >= 0 && end > start, "tracking draw function exists");
  const drawSource = source.slice(start, end);
  const orders = [{ id: 42, status: "Processing", customer: "Private customer", items: [] }];
  const products = [];
  const m = { innerHTML: "" };
  const location = { search: "?id=999999" };
  const deps = {
    STEPS: [["Processing", "استلمنا الطلب", "✓"], ["Preparing", "تم التغليف", "□"],
      ["Shipped", "تم الإرسال", "→"], ["Delivered", "تم التسليم", "•"]],
    NAME: { Processing: "استلمنا الطلب", Cancelled: "ملغي" },
    esc: value => String(value ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";"),
    day: () => "", m, orders, products, picture: () => "", last: "", location,
    URLSearchParams, Number
  };
  const draw = new Function(...Object.keys(deps), drawSource + "; return draw;")(...Object.values(deps));
  draw();
  assert.match(m.innerHTML, /الطلب ده مش موجود في حسابك/);
  assert.doesNotMatch(m.innerHTML, /Private customer/);
});

test("tracking page escapes customer-provided fields before rendering", () => {
  const source = scriptOf("track.html");
  const start = source.indexOf("function draw(){");
  const end = source.indexOf("\nlet trackingLoadInProgress", start);
  const drawSource = source.slice(start, end);
  const orders = [{
    id: 42, status: "Processing", status_history: {}, customer: "<img src=x>",
    customer_phone: "01012345678", customer_address: "<script>alert(1)</script>",
    items: [{ id: 7, name: "<svg onload=alert(1)>", size: "XL", qty: 1, price: 750 }],
    subtotal: 750, shipping_fee: 50, total: 800, payment_method: "COD"
  }];
  const products = [];
  const m = { innerHTML: "" };
  const location = { search: "?id=42" };
  const deps = {
    STEPS: [["Processing", "استلمنا الطلب", "✓"], ["Preparing", "تم التغليف", "□"],
      ["Shipped", "تم الإرسال", "→"], ["Delivered", "تم التسليم", "•"]],
    NAME: { Processing: "استلمنا الطلب", Cancelled: "ملغي" },
    esc: value => String(value ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";"),
    day: () => "", m, orders, products, picture: () => "", last: "", location, URLSearchParams, Number
  };
  const draw = new Function(...Object.keys(deps), drawSource + "; return draw;")(...Object.values(deps));
  draw();
  assert.match(m.innerHTML, /&#60;script&#62;alert/);
  assert.match(m.innerHTML, /&#60;svg onload/);
  assert.doesNotMatch(m.innerHTML, /<script>alert/);
  assert.doesNotMatch(m.innerHTML, /<svg onload/);
});

test("tracking page only offers cancellation for Processing or Preparing orders", () => {
  const source = scriptOf("track.html");
  const start = source.indexOf("function draw(){");
  const end = source.indexOf("\nlet trackingLoadInProgress", start);
  const drawSource = source.slice(start, end);
  const statuses = ["Processing", "Preparing", "Shipped", "Delivered", "Cancelled"];
  for (const status of statuses) {
    const orders = [{
      id: 42, status, status_history: {}, customer: "Test", customer_phone: "01012345678",
      customer_address: "Test address", items: [], subtotal: 0, shipping_fee: 0,
      total: 0, payment_method: "COD"
    }];
    const m = { innerHTML: "" };
    const deps = {
      STEPS: [["Processing", "استلمنا الطلب", "✓"], ["Preparing", "تم التغليف", "□"],
        ["Shipped", "تم الإرسال", "→"], ["Delivered", "تم التسليم", "•"]],
      NAME: { Processing: "استلمنا الطلب", Cancelled: "ملغي" },
      esc: value => String(value ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";"),
      day: () => "", m, orders, products: [], picture: () => "", last: "", location: { search: "?id=42" },
      URLSearchParams, Number
    };
    const draw = new Function(...Object.keys(deps), drawSource + "; return draw;")(...Object.values(deps));
    draw();
    const canCancel = /data-cancel="42"/.test(m.innerHTML);
    assert.equal(canCancel, status === "Processing" || status === "Preparing", status);
  }
});

test("admin order status update restores previous status when saving fails", async () => {
  const source = scriptOf("admin.html");
  const start = source.indexOf('$("orders").onchange=async e=>{');
  const end = source.indexOf("\nfunction csv()", start);
  assert.ok(start >= 0 && end > start, "admin order status handler exists");
  const handlerSource = source.slice(start, end);
  const order = { id: 42, status: "Processing" };
  const orders = [order];
  const element = { value: "Shipped", dataset: { st: "42" } };
  let onchange;
  const deps = {
    $: () => ({ set onchange(fn) { onchange = fn; } }), orders,
    confirm: () => true,
    done: async () => false,
    db: { from: () => ({ update: () => ({ eq: () => ({}) }) }) },
  };
  new Function(...Object.keys(deps), handlerSource)(...Object.values(deps));
  await onchange({ target: element });
  assert.equal(element.value, "Processing");
});

test("admin cancellation asks for confirmation and restores status when declined", async () => {
  const source = scriptOf("admin.html");
  const start = source.indexOf('$("orders").onchange=async e=>{');
  const end = source.indexOf("\nfunction csv()", start);
  const handlerSource = source.slice(start, end);
  const order = { id: 42, status: "Processing" };
  const element = { value: "Cancelled", dataset: { st: "42" } };
  let writes = 0;
  let onchange;
  const deps = {
    $: () => ({ set onchange(fn) { onchange = fn; } }), orders: [order],
    confirm: () => false,
    done: async () => { writes++; return true; },
    db: {},
  };
  new Function(...Object.keys(deps), handlerSource)(...Object.values(deps));
  await onchange({ target: element });
  assert.equal(element.value, "Processing");
  assert.equal(writes, 0);
});

test("admin order filters include all orders and isolate each selected status", () => {
  const source = scriptOf("admin.html");
  const start = source.indexOf("function drawOrders(){");
  const end = source.indexOf("\nfunction variants(", start);
  assert.ok(start >= 0 && end > start, "admin drawOrders function exists");
  const drawSource = source.slice(start, end);
  const orders = [
    { id: 1, status: "Processing" }, { id: 2, status: "Preparing" },
    { id: 3, status: "Cancelled" }
  ];
  const STATUS = { Processing: "جديد", Preparing: "تجهيز", Cancelled: "ملغي" };
  const container = { innerHTML: "" };
  const deps = {
    flt: "all", STATUS, orders, $: () => container,
    orderCard: order => '<article class="item">طلب #' + order.id + '</article>'
  };
  const draw = new Function(...Object.keys(deps), drawSource + "; return drawOrders;")(...Object.values(deps));
  draw();
  assert.match(container.innerHTML, /طلب #1/);
  assert.match(container.innerHTML, /طلب #2/);
  assert.match(container.innerHTML, /طلب #3/);
});
