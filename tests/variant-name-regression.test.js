const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const admin = fs.readFileSync("admin.html", "utf8");
const index = fs.readFileSync("index.html", "utf8");

test("admin stores an optional product name per color", () => {
  assert.match(admin, /data-pn="\$\{k\}"/);
  assert.match(admin, /colors\[pn\]\.product_name/);
  assert.match(admin, /c\.product_name=String\(c\.product_name\|\|""\)\.trim\(\)/);
  assert.match(admin, /product_name\|\|""/);
});

test("selected color name falls back to the base product name", () => {
  assert.match(index, /const colorProductName = p => String\(p\?\.colors\?\.\[colorSel\[p\.id\] \|\| 0\]\?\.product_name \|\| ""\)\.trim\(\) \|\| p\?\.name \|\| ""/);
});

test("changing color updates the product page title", () => {
  assert.match(index, /title\.textContent = colorProductName\(p\)/);
});

test("cart items store the selected color's product name", () => {
  assert.match(index, /const itemName = String\(selectedVariant\?\.product_name \|\| ""\)\.trim\(\) \|\| prod\.name/);
  assert.match(index, /name: itemName/);
});

test("cart refresh preserves the selected color's product name", () => {
  assert.match(index, /item\.name = String\(variant\?\.product_name \|\| ""\)\.trim\(\) \|\| product\.name/);
});

test("checkout sends product id, color and size so the database can resolve the variant name", () => {
  assert.match(index, /p_items: state\.cart\.map\(i => \(\{ id: i\.id, size: i\.size, qty: i\.qty, color: i\.color \|\| "" \}\)\)/);
});
