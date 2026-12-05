require("dotenv").config();
const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
let couriersSvc = {
  getConfiguredCouriers: () => ({}),
  bookParcel: async () => ({ ok: false, error: "Couriers module not found" }),
  trackParcel: async () => ({ ok: false, error: "Couriers module not found" })
};
for (const cPath of ["./services/couriers", "./couriers"]) {
  try { couriersSvc = require(cPath); break; } catch (_) {}
}
const { getConfiguredCouriers, bookParcel, trackParcel } = couriersSvc;

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ADMIN_KEY = process.env.ADMIN_KEY || "aureva-admin-2026";

const DATA_DIR = path.join(__dirname, "data");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const CONSULTATIONS_FILE = path.join(DATA_DIR, "consultations.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const DEFAULT_PRODUCTS_FILE = [
  path.join(DATA_DIR, "default-products.json"),
  path.join(__dirname, "Data", "default-products.json"),
  path.join(__dirname, "default-products.json")
].find(p => fs.existsSync(p)) || path.join(DATA_DIR, "default-products.json");
const SITE_CONFIG_FILE = path.join(DATA_DIR, "site-config.json");
const COUPONS_FILE = path.join(DATA_DIR, "coupons.json");
const CUSTOMERS_FILE = path.join(DATA_DIR, "customers.json");
const VISITORS_FILE = path.join(DATA_DIR, "visitors.json");
const ABANDONED_FILE = path.join(DATA_DIR, "abandoned-carts.json");
const INVENTORY_LOGS_FILE = path.join(DATA_DIR, "inventory-logs.json");
const EXPENSES_FILE = path.join(DATA_DIR, "expenses.json");

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJson(filePath, fallback = []) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw || JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/$/, "");
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || "";
const REDIS_MAP = {
  [ORDERS_FILE]: "aureva:orders",
  [CONSULTATIONS_FILE]: "aureva:consultations",
  [SETTINGS_FILE]: "aureva:settings",
  [PRODUCTS_FILE]: "aureva:products",
  [SITE_CONFIG_FILE]: "aureva:site_config",
  [COUPONS_FILE]: "aureva:coupons",
  [CUSTOMERS_FILE]: "aureva:customers",
  [VISITORS_FILE]: "aureva:visitors",
  [ABANDONED_FILE]: "aureva:abandoned",
  [INVENTORY_LOGS_FILE]: "aureva:inventory_logs",
  [EXPENSES_FILE]: "aureva:expenses"
};

function hasUpstash() {
  return Boolean(UPSTASH_URL && UPSTASH_TOKEN);
}

async function upstashCmd(cmdArray) {
  if (!hasUpstash()) return null;
  const res = await fetch(UPSTASH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(cmdArray)
  });
  return res.json();
}

function writeJson(filePath, data) {
  const jsonStr = JSON.stringify(data, null, 2);
  fs.writeFileSync(filePath, jsonStr, "utf-8");
  const rKey = REDIS_MAP[filePath];
  if (rKey && hasUpstash()) {
    upstashCmd(["SET", rKey, jsonStr]).catch(err => console.error("Upstash sync error:", err));
  }
}

async function initUpstashSync() {
  if (!hasUpstash()) return;
  for (const [filePath, rKey] of Object.entries(REDIS_MAP)) {
    try {
      const data = await upstashCmd(["GET", rKey]);
      if (data && typeof data.result === "string" && data.result.length > 0) {
        fs.writeFileSync(filePath, data.result, "utf-8");
      }
    } catch (err) {
      console.error("Upstash restore error for", rKey, err);
    }
  }
  console.log("Upstash permanent database synced!");
}

const LEGACY_SKU_MAP = {"AUR-SK-001": "AUR-COS-001", "AUR-SK-002": "AUR-COS-002", "AUR-SK-003": "AUR-TFS-003", "AUR-SK-004": "AUR-TFS-004", "AUR-SK-005": "AUR-ANU-005", "AUR-SK-006": "AUR-IMF-006", "AUR-SK-007": "AUR-COS-007", "AUR-SK-008": "AUR-COS-008", "AUR-SK-009": "AUR-BOJ-009", "AUR-SK-010": "AUR-BOJ-010", "AUR-SK-011": "AUR-SKI-011", "AUR-SK-012": "AUR-SKI-012", "AUR-SK-013": "AUR-APL-013", "AUR-SK-014": "AUR-APL-014", "AUR-SK-015": "AUR-COS-015", "AUR-SK-016": "AUR-ALH-016", "AUR-SK-017": "AUR-SKI-017", "AUR-SK-018": "AUR-SKI-018", "AUR-SK-019": "AUR-SKI-019", "AUR-SK-020": "AUR-APL-020", "AUR-SK-021": "AUR-APL-021", "AUR-SK-022": "AUR-APL-022", "AUR-SK-023": "AUR-ANU-023", "AUR-SK-024": "AUR-ANU-024", "AUR-SK-025": "AUR-KSC-025", "AUR-SK-026": "AUR-ARE-026", "AUR-SK-027": "AUR-COS-027", "AUR-SK-030": "AUR-SKI-028", "AUR-SK-031": "AUR-NEL-029"};
function getProducts() {
  if (fs.existsSync(PRODUCTS_FILE)) {
    const list = readJson(PRODUCTS_FILE, []);
    let changed = false;
    const brandMap = {
      "cosrx": "COS", "skin1004": "SKI", "beauty of joseon": "BOJ", "anua": "ANU",
      "aplb": "APL", "the face shop": "TFS", "i'm from": "IMF", "dr. althea": "ALH",
      "ksecret": "KSC", "arencia": "ARE", "nella": "NEL"
    };
    list.forEach(p => {
      if (LEGACY_SKU_MAP[p.id]) {
        p.id = LEGACY_SKU_MAP[p.id];
        changed = true;
      } else if (/^AUR-SK-\d+$/.test(String(p.id || ""))) {
        const cb = String(p.brand || "").trim().toLowerCase();
        const bCode = brandMap[cb] || cb.replace(/[^a-z0-9]/g, "").slice(0, 3).toUpperCase() || "GEN";
        const num = String(p.id).split("-").pop().padStart(3, "0");
        p.id = `AUR-${bCode}-${num}`;
        changed = true;
      }
    });
    if (changed) writeJson(PRODUCTS_FILE, list);
    return list;
  }
  const defaults = readJson(DEFAULT_PRODUCTS_FILE, []);
  if (defaults.length > 0) {
    writeJson(PRODUCTS_FILE, defaults);
  }
  return defaults;
}

function getSettings() {
  const saved = readJson(SETTINGS_FILE, {});
  return {
    ...saved,
    GEMINI_API_KEY: saved.GEMINI_API_KEY || process.env.GEMINI_API_KEY || "",
    FB_PIXEL_ID: saved.FB_PIXEL_ID || process.env.FB_PIXEL_ID || "",
    FB_CAPI_TOKEN: saved.FB_CAPI_TOKEN || process.env.FB_CAPI_TOKEN || "",
    SSLCOMMERZ_STORE_ID: saved.SSLCOMMERZ_STORE_ID || process.env.SSLCOMMERZ_STORE_ID || "",
    SSLCOMMERZ_STORE_PASSWD: saved.SSLCOMMERZ_STORE_PASSWD || process.env.SSLCOMMERZ_STORE_PASSWD || "",
    SSLCOMMERZ_IS_LIVE: saved.SSLCOMMERZ_IS_LIVE ?? process.env.SSLCOMMERZ_IS_LIVE ?? "false",
    COURIER_PROVIDER: saved.COURIER_PROVIDER || process.env.COURIER_PROVIDER || "auto",
    COURIER_AUTO_BOOK: saved.COURIER_AUTO_BOOK ?? process.env.COURIER_AUTO_BOOK ?? "true",
    STEADFAST_API_KEY: saved.STEADFAST_API_KEY || process.env.STEADFAST_API_KEY || "",
    STEADFAST_SECRET_KEY: saved.STEADFAST_SECRET_KEY || process.env.STEADFAST_SECRET_KEY || "",
    PATHAO_IS_LIVE: saved.PATHAO_IS_LIVE ?? process.env.PATHAO_IS_LIVE ?? "true",
    PATHAO_CLIENT_ID: saved.PATHAO_CLIENT_ID || process.env.PATHAO_CLIENT_ID || "",
    PATHAO_CLIENT_SECRET: saved.PATHAO_CLIENT_SECRET || process.env.PATHAO_CLIENT_SECRET || "",
    PATHAO_USERNAME: saved.PATHAO_USERNAME || process.env.PATHAO_USERNAME || "",
    PATHAO_PASSWORD: saved.PATHAO_PASSWORD || process.env.PATHAO_PASSWORD || "",
    PATHAO_STORE_ID: saved.PATHAO_STORE_ID || process.env.PATHAO_STORE_ID || "",
    REDX_IS_LIVE: saved.REDX_IS_LIVE ?? process.env.REDX_IS_LIVE ?? "true",
    REDX_API_TOKEN: saved.REDX_API_TOKEN || process.env.REDX_API_TOKEN || "",
    REDX_DEFAULT_AREA: saved.REDX_DEFAULT_AREA || process.env.REDX_DEFAULT_AREA || "Dhaka",
    REDX_DEFAULT_AREA_ID: saved.REDX_DEFAULT_AREA_ID || process.env.REDX_DEFAULT_AREA_ID || "1",
    ECOURIER_IS_LIVE: saved.ECOURIER_IS_LIVE ?? process.env.ECOURIER_IS_LIVE ?? "true",
    ECOURIER_API_KEY: saved.ECOURIER_API_KEY || process.env.ECOURIER_API_KEY || "",
    ECOURIER_API_SECRET: saved.ECOURIER_API_SECRET || process.env.ECOURIER_API_SECRET || "",
    ECOURIER_USER_ID: saved.ECOURIER_USER_ID || process.env.ECOURIER_USER_ID || "",
    ECOURIER_PACKAGE_CODE: saved.ECOURIER_PACKAGE_CODE || process.env.ECOURIER_PACKAGE_CODE || ""
  };
}

function getSslUrls(settings) {
  const isLive = String(settings.SSLCOMMERZ_IS_LIVE).toLowerCase() === "true";
  return {
    isLive,
    initUrl: isLive
      ? "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
      : "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
    validateUrl: isLive
      ? "https://securepay.sslcommerz.com/validator/api/validationserverAPI.php"
      : "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php"
  };
}

async function autoBookOrder(orderRef, preferredProvider) {
  const orders = readJson(ORDERS_FILE, []);
  const idx = orders.findIndex(o => o.orderRef === orderRef);
  if (idx === -1) return { booked: false, reason: "Order not found" };

  const settings = getSettings();
  const result = await bookParcel(orders[idx], preferredProvider, settings);
  if (result.booked && result.courier) {
    orders[idx].courier = result.courier;
    writeJson(ORDERS_FILE, orders);
  }
  return result;
}

app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));
app.use((req, res, next) => {
  if (req.path === "/" || req.path === "/index.html" || req.path === "/admin") {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  }
  next();
});
const INDEX_HTML_PATH = [
  path.join(__dirname, "public", "index.html"),
  path.join(__dirname, "index.html")
].find(p => fs.existsSync(p)) || path.join(__dirname, "public", "index.html");
let cachedIndexHtml = null;
function getIndexHtmlTemplate() {
  if (!cachedIndexHtml && fs.existsSync(INDEX_HTML_PATH)) {
    cachedIndexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  }
  return cachedIndexHtml || "";
}
function safeJsonForHtml(data) {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

app.get(["/", "/index.html"], (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  const tpl = getIndexHtmlTemplate();
  if (!tpl) return res.status(404).send("Not found");
  const cfg = readJson(SITE_CONFIG_FILE, {});
  const products = getProducts();
  const fbPixelId = String(getSettings().FB_PIXEL_ID || "").trim();
  let renderedTpl = tpl;
  {
    const favHref = (cfg && cfg.faviconUrl && !String(cfg.faviconUrl).startsWith("data:"))
      ? String(cfg.faviconUrl).replace(/"/g, "&quot;")
      : "/favicon.png";
    renderedTpl = renderedTpl
      .replace('<link id="siteFavicon" rel="icon" href="/assets/hero.jpg" />', `<link id="siteFavicon" rel="icon" type="image/png" href="${favHref}" />`)
      .replace('<link id="siteAppleIcon" rel="apple-touch-icon" href="/assets/hero.jpg" />', `<link id="siteAppleIcon" rel="apple-touch-icon" href="${favHref}" />`);
  }
  const gaId = String(getSettings().GA_MEASUREMENT_ID || "").trim();
  const gaScript = /^G-[A-Z0-9]+$/i.test(gaId)
    ? `<script>if(localStorage.getItem('aureva_admin_key')||localStorage.getItem('aureva_ignore_visits')==='1'){window['ga-disable-${gaId}']=true;}</script><script async src="https://www.googletagmanager.com/gtag/js?id=${gaId}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}');</script>`
    : "";
  const siteOrigin = (req.headers["x-forwarded-proto"] ? `${req.headers["x-forwarded-proto"].split(",")[0]}://${req.get("host")}` : (BASE_URL || "https://aurevaskincarebd.com")).replace(/\/+$/, "");
  const escAttr = (s) => String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const seoTitle = (cfg && cfg.seoTitle) ? String(cfg.seoTitle).trim() : "Aureva — Authentic Korean Skincare & Personalized Routine in Bangladesh";
  const seoDesc = (cfg && cfg.seoDescription) ? String(cfg.seoDescription).trim() : "Shop 100% authentic Korean skincare in Bangladesh. COSRX, SKIN1004, Beauty of Joseon, ANUA & more with batch verification, 3-step routine finder & fast COD delivery.";
  const seoKw = (cfg && cfg.seoKeywords) ? String(cfg.seoKeywords).trim() : "Korean skincare Bangladesh, K-Beauty Dhaka, COSRX Bangladesh, SKIN1004 Bangladesh, Beauty of Joseon, ANUA, Aureva Skincare";
  const rawOg = (cfg && cfg.seoOgImage) ? String(cfg.seoOgImage).trim() : "/assets/hero.jpg";
  const seoOgImg = rawOg.startsWith("http") || rawOg.startsWith("data:") ? rawOg : `${siteOrigin}${rawOg.startsWith("/") ? "" : "/"}${rawOg}`;
  let gscCode = (cfg && cfg.googleSiteVerification) ? String(cfg.googleSiteVerification).trim() : "";
  const gscMatch = gscCode.match(/content=["']([^"']+)["']/i);
  if (gscMatch) gscCode = gscMatch[1];

  const schemaGraph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "name": "Aureva",
        "url": siteOrigin,
        "logo": `${siteOrigin}/favicon.png`
      },
      {
        "@type": "WebSite",
        "name": "Aureva",
        "url": siteOrigin
      },
      {
        "@type": "ItemList",
        "itemListElement": products.slice(0, 50).map((p, i) => ({
          "@type": "ListItem",
          "position": i + 1,
          "item": {
            "@type": "Product",
            "name": `${p.brand ? p.brand + " " : ""}${p.name}`.trim(),
            "sku": p.id,
            "brand": { "@type": "Brand", "name": p.brand || "Aureva" },
            "description": p.desc || seoDesc,
            "url": `${siteOrigin}/?product=${encodeURIComponent(p.id)}`,
            "offers": {
              "@type": "Offer",
              "priceCurrency": "BDT",
              "price": Number(p.offerPrice && Number(p.offerPrice) > 0 && Number(p.offerPrice) < Number(p.price) ? p.offerPrice : p.price) || 0,
              "availability": Number(p.stock) > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock"
            }
          }
        }))
      }
    ]
  };

  const seoMetaHtml = [
    `<meta name="description" content="${escAttr(seoDesc)}" />`,
    `<meta name="keywords" content="${escAttr(seoKw)}" />`,
    `<meta name="robots" content="index, follow" />`,
    `<link rel="canonical" href="${escAttr(siteOrigin)}/" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Aureva" />`,
    `<meta property="og:title" content="${escAttr(seoTitle)}" />`,
    `<meta property="og:description" content="${escAttr(seoDesc)}" />`,
    `<meta property="og:url" content="${escAttr(siteOrigin)}/" />`,
    `<meta property="og:image" content="${escAttr(seoOgImg)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escAttr(seoTitle)}" />`,
    `<meta name="twitter:description" content="${escAttr(seoDesc)}" />`,
    `<meta name="twitter:image" content="${escAttr(seoOgImg)}" />`,
    gscCode ? `<meta name="google-site-verification" content="${escAttr(gscCode)}" />` : "",
    `<script type="application/ld+json">${safeJsonForHtml(schemaGraph)}</script>`
  ].filter(Boolean).join("\n  ");

  renderedTpl = renderedTpl.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escAttr(seoTitle)}</title>`);
  const waNum = String(getSettings().FOLLOWUP_WHATSAPP || cfg.whatsappNumber || "").trim();
  const bootScript = `${seoMetaHtml}\n${gaScript}<script>window.__INITIAL_SITE_CONFIG__=${safeJsonForHtml(cfg)};window.__INITIAL_PRODUCTS__=${safeJsonForHtml(products)};window.__INITIAL_PIXEL_ID__=${safeJsonForHtml(fbPixelId)};window.__AUREVA_WHATSAPP__=${safeJsonForHtml(waNum)};window.__INITIAL_PUBLIC_COUPONS__=${safeJsonForHtml(getPublicCouponsList())};window.__INITIAL_DISCOUNT_RULES__=${safeJsonForHtml(getDiscountRules())};</script>`;
  const out = renderedTpl.includes("</head>") ? renderedTpl.replace("</head>", bootScript + "\n</head>") : bootScript + renderedTpl;
  res.type("html").send(out);
});

app.get(/^\/(google[a-z0-9]+\.html)$/i, (req, res, next) => {
  const fname = req.params[0];
  const cfg = readJson(SITE_CONFIG_FILE, {});
  const gsc = String(cfg.googleSiteVerification || "").trim();
  if (gsc && gsc.includes(fname)) {
    return res.type("text/html").send(`google-site-verification: ${fname}`);
  }
  return next();
});

app.get("/robots.txt", (req, res) => {
  const origin = (req.headers["x-forwarded-proto"] ? `${req.headers["x-forwarded-proto"].split(",")[0]}://${req.get("host")}` : (BASE_URL || "https://aurevaskincarebd.com")).replace(/\/+$/, "");
  res.type("text/plain").send([
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin",
    "Disallow: /api/",
    `Sitemap: ${origin}/sitemap.xml`
  ].join("\n"));
});

app.get("/sitemap.xml", (req, res) => {
  const origin = (req.headers["x-forwarded-proto"] ? `${req.headers["x-forwarded-proto"].split(",")[0]}://${req.get("host")}` : (BASE_URL || "https://aurevaskincarebd.com")).replace(/\/+$/, "");
  const prods = getProducts();
  const today = new Date().toISOString().slice(0, 10);
  const escXml = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const urls = [
    `<url><loc>${escXml(origin)}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    ...prods.map(p => `<url><loc>${escXml(origin)}/?product=${encodeURIComponent(p.id)}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`)
  ];
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`);
});

app.use(express.static(path.join(__dirname, "public")));

// Root-folder fallbacks when files are uploaded to repo root without public/ or assets/ folders
app.get("/assets/:filename", (req, res, next) => {
  const safeName = path.basename(String(req.params.filename || ""));
  if (!/\.(jpg|jpeg|png|webp|gif|svg|ico)$/i.test(safeName)) return next();
  const f = [path.join(__dirname, "public", "assets", safeName), path.join(__dirname, safeName)].find(p => fs.existsSync(p));
  return f ? res.sendFile(f) : next();
});

// Crawlable Favicon Endpoints for Google Search & Browsers
app.get(["/favicon.png", "/favicon.ico", "/apple-touch-icon.png"], (req, res) => {
  const cfg = readJson(SITE_CONFIG_FILE, {});
  const fav = String(cfg?.faviconUrl || "").trim();
  const m = fav.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (m) {
    res.setHeader("Content-Type", m[1]);
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(Buffer.from(m[2], "base64"));
  }
  if (/^https?:\/\//i.test(fav)) {
    return res.redirect(302, fav);
  }
  const fallback = [
    path.join(__dirname, "public", "assets", "hero.jpg"),
    path.join(__dirname, "hero.jpg")
  ].find(p => fs.existsSync(p));
  if (fallback) {
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.sendFile(fallback);
  }
  res.status(404).end();
});

app.get("/googleda0eaf82be4cbf94.html", (req, res, next) => {
  const f = [path.join(__dirname, "public", "googleda0eaf82be4cbf94.html"), path.join(__dirname, "googleda0eaf82be4cbf94.html")].find(p => fs.existsSync(p));
  return f ? res.sendFile(f) : next();
});

const ADMIN_HTML_PATH = [
  path.join(__dirname, "public", "admin.html"),
  path.join(__dirname, "admin.html")
].find(p => fs.existsSync(p)) || path.join(__dirname, "public", "admin.html");

// Clean Control Panel route: /admin
app.get(["/admin", "/admin.html"], (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  if (!fs.existsSync(ADMIN_HTML_PATH)) return res.status(404).send("Admin page not found");
  res.sendFile(ADMIN_HTML_PATH);
});

// Health check
app.post("/api/ai/autofill-product", async (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });

  const s = getSettings();
  const apiKey = String(s.GEMINI_API_KEY || process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(400).json({ error: "Please set your Gemini API Key in Payment & Courier Setup (Settings tab) first." });
  }

  const { name, brand, category, size } = req.body || {};
  if (!name) return res.status(400).json({ error: "Product name is required for AI Auto-Fill." });

  const prompt = `You are a Korean skincare (K-Beauty) product specialist for Aureva Bangladesh.
Given this product:
- Name: ${name}
- Brand: ${brand || "Unknown"}
- Category: ${category || "Skincare"}
- Size: ${size || ""}

Return ONLY valid JSON with these exact keys:
{
  "desc": "2-sentence natural, persuasive product overview in Bengali (NO English sentences). Do NOT include the product name or brand name anywhere in desc. Match this exact style and tone: \"মুখের জেদি মেছতা, ব্রণের কালো দাগ এবং অসমান স্কিন টোন দূর করে ত্বককে ভেতর থেকে উজ্জ্বল ও প্রাণবন্ত করতে অত্যন্ত জনপ্রিয় একটি কোরিয়ান ময়েশ্চারাইজিং ফেসিয়াল ক্রিম। সক্রিয় গ্লুটাথিয়ন এবং নিয়াসিনামাইডের শক্তিশালী মেলবন্ধনে তৈরি এই ক্রিমটি ত্বকের প্রতিরক্ষামূলক স্তর মেরামত করার পাশাপাশি একটি মসৃণ, সফট ও রেডিয়েন্ট গ্লাস স্কিন গ্লো এনে দেয়।\"",
  "ingredients": "Key active ingredients in English + short Bengali benefit (e.g. Niacinamide 10%, TXA 4% — দাগ হালকা করে ও উজ্জ্বলতা বাড়ায়।)",
  "howToUse": "Clear step-by-step usage instructions in natural Bengali.",
  "skinType": "Suitable skin types in English + Bengali (e.g. Oily, Combination, Sensitive ত্বকের জন্য উপযোগী।)",
  "routineMatch": {
    "skinType": "one of: oily, dry, combo, sensitive",
    "concern": "one of: acne, glow, barrier, sun",
    "step": 1 or 2 or 3
  }
}`;

  try {
    const preferredModels = [
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-2.5-flash"
    ];

    async function callGeminiModel(modelName) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        const apiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" }
          })
        });
        const rawBody = await apiRes.text();
        let json = {};
        try { json = JSON.parse(rawBody); } catch {}
        if (!apiRes.ok) {
          return { ok: false, status: apiRes.status, error: json?.error?.message || `Model ${modelName} failed (${apiRes.status})` };
        }
        let rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        rawText = rawText.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
        const firstBrace = rawText.indexOf("{");
        const lastBrace = rawText.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace !== -1) rawText = rawText.slice(firstBrace, lastBrace + 1);
        if (!rawText) return { ok: false, status: 502, error: `Model ${modelName} returned empty output.` };
        return { ok: true, data: JSON.parse(rawText) };
      } catch (e) {
        return { ok: false, status: 504, error: e?.name === "AbortError" ? `Model ${modelName} timed out.` : (e?.message || `Model ${modelName} error.`) };
      } finally {
        clearTimeout(timer);
      }
    }

    let lastErr = "Gemini API error.";
    let parsed = null;
    for (const model of preferredModels) {
      const attempt = await callGeminiModel(model);
      if (attempt.ok) { parsed = attempt.data; break; }
      lastErr = attempt.error;
      if (attempt.status === 400 && /API key|API_KEY_INVALID/i.test(lastErr)) break;
      if (attempt.status === 401 || attempt.status === 403) break;
    }

    if (!parsed && !/API key|API_KEY_INVALID/i.test(lastErr)) {
      const lctrl = new AbortController();
      const ltimer = setTimeout(() => lctrl.abort(), 8000);
      try {
        const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, { signal: lctrl.signal });
        if (listRes.ok) {
          const listJson = await listRes.json();
          const candidates = (listJson.models || [])
            .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
            .map(m => String(m.name || "").replace(/^models\//, ""))
            .filter(name => name && !preferredModels.includes(name) && /gemini/i.test(name) && !/tts|live|image|vision|embedding|audio|robotics/i.test(name));
          candidates.sort((a, b) => ((/flash-lite/i.test(b) ? 2 : /flash/i.test(b) ? 1 : 0) - (/flash-lite/i.test(a) ? 2 : /flash/i.test(a) ? 1 : 0)));
          for (const model of candidates.slice(0, 2)) {
            const attempt = await callGeminiModel(model);
            if (attempt.ok) { parsed = attempt.data; break; }
            lastErr = attempt.error;
          }
        }
      } catch {} finally {
        clearTimeout(ltimer);
      }
    }

    if (!parsed) return res.status(502).json({ error: lastErr });
    res.json({ status: "success", data: parsed });
  } catch (err) {
    res.status(500).json({ error: err.message || "Failed to generate product details." });
  }
});



// Two-Way Google Sheet Sync Helpers
async function pushToGoogleSheet(action, payload = {}) {
  const s = getSettings();
  const url = String(s.GOOGLE_SHEET_SYNC_URL || "").trim();
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, skipped: true };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({ action, ...payload })
    });
    clearTimeout(timer);
    const txt = await res.text();
    let json = {};
    try { json = JSON.parse(txt); } catch {}
    return { ok: res.ok, response: json, raw: txt };
  } catch (err) {
    console.error("Google Sheet sync error:", err?.message || err);
    return { ok: false, error: err?.message || "Sync failed" };
  }
}

// Inventory Management System APIs (Enterprise Level)
const MASTER_SHEET_DEFAULTS = [
  { sku: "AUR-COS-001", legacySku: "AUR-SK-001", match: "low ph good morning", costPrice: 780, lowStockThreshold: 1, expiryDate: "2028-06-30", storageLocation: "Shelf-A1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-COS-002", legacySku: "AUR-SK-002", match: "salicylic acid daily gentle", costPrice: 770, lowStockThreshold: 1, expiryDate: "2028-05-30", storageLocation: "Shelf-A1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-TFS-003", legacySku: "AUR-SK-003", match: "rice water bright cleansing", costPrice: 750, lowStockThreshold: 1, expiryDate: "2028-04-15", storageLocation: "Shelf-A2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-TFS-004", legacySku: "AUR-SK-004", match: "rice ceramide moisture cream", costPrice: 780, lowStockThreshold: 1, expiryDate: "2028-07-20", storageLocation: "Shelf-B1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-ANU-005", legacySku: "AUR-SK-005", match: "rice milky toner", costPrice: 580, lowStockThreshold: 1, expiryDate: "2028-08-10", storageLocation: "Shelf-B2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-IMF-006", legacySku: "AUR-SK-006", match: "im from rice toner", costPrice: 450, lowStockThreshold: 1, expiryDate: "2028-09-01", storageLocation: "Shelf-B2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-COS-007", legacySku: "AUR-SK-007", match: "snail 92 all in one cream 50", costPrice: 650, lowStockThreshold: 1, expiryDate: "2028-06-15", storageLocation: "Shelf-B1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-COS-008", legacySku: "AUR-SK-008", match: "snail 92 all in one cream 100", costPrice: 1200, lowStockThreshold: 1, expiryDate: "2028-06-15", storageLocation: "Shelf-B1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-BOJ-009", legacySku: "AUR-SK-009", match: "dynasty cream", costPrice: 1500, lowStockThreshold: 1, expiryDate: "2028-10-12", storageLocation: "Shelf-B1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-BOJ-010", legacySku: "AUR-SK-010", match: "relief sun aqua", costPrice: 1100, lowStockThreshold: 1, expiryDate: "2028-11-05", storageLocation: "Shelf-C1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-SKI-011", legacySku: "AUR-SK-011", match: "hyalu-cica", costPrice: 1030, lowStockThreshold: 1, expiryDate: "2028-12-01", storageLocation: "Shelf-C1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-APL-013", legacySku: "AUR-SK-013", match: "glutathione niacinamide body lotion", costPrice: 1030, lowStockThreshold: 1, expiryDate: "2028-07-01", storageLocation: "Shelf-D1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-APL-014", legacySku: "AUR-SK-014", match: "glutathione niacinamide facial cream", costPrice: 650, lowStockThreshold: 1, expiryDate: "2028-07-01", storageLocation: "Shelf-B1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-COS-015", legacySku: "AUR-SK-015", match: "acne pimple master patch", costPrice: 190, lowStockThreshold: 1, expiryDate: "2029-01-01", storageLocation: "Shelf-A1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-DRA-016", legacySku: "AUR-SK-016", match: "345 relief cream", costPrice: 650, lowStockThreshold: 1, expiryDate: "2028-09-15", storageLocation: "Shelf-B1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-SKI-017", legacySku: "AUR-SK-017", match: "light cleansing oil", costPrice: 450, lowStockThreshold: 1, expiryDate: "2028-10-10", storageLocation: "Shelf-A2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-SKI-019", legacySku: "AUR-SK-019", match: "tone brightening capsule ampoule", costPrice: 600, lowStockThreshold: 1, expiryDate: "2028-11-15", storageLocation: "Shelf-B2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-APL-020", legacySku: "AUR-SK-020", match: "glutathione niacinamide facial cleanser", costPrice: 600, lowStockThreshold: 1, expiryDate: "2028-07-01", storageLocation: "Shelf-A2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-APL-021", legacySku: "AUR-SK-021", match: "glutathione niacinamide body wash", costPrice: 1050, lowStockThreshold: 1, expiryDate: "2028-07-01", storageLocation: "Shelf-D1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-ANU-023", legacySku: "AUR-SK-023", match: "niacinamide 10% txa 4%", costPrice: 650, lowStockThreshold: 1, expiryDate: "2028-09-20", storageLocation: "Shelf-B2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-ANU-024", legacySku: "AUR-SK-024", match: "azelaic acid 10", costPrice: 650, lowStockThreshold: 1, expiryDate: "2028-09-20", storageLocation: "Shelf-B2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-KSE-025", legacySku: "AUR-SK-025", match: "seoul 1988 eye cream", costPrice: 1000, lowStockThreshold: 1, expiryDate: "2028-11-20", storageLocation: "Shelf-B1", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-ARE-026", legacySku: "AUR-SK-026", match: "vitamin c booster shot", costPrice: 480, lowStockThreshold: 1, expiryDate: "2028-10-15", storageLocation: "Shelf-B2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-COS-027", legacySku: "AUR-SK-027", match: "snail 96 mucin power essence", costPrice: 1130, lowStockThreshold: 1, expiryDate: "2028-12-15", storageLocation: "Shelf-B2", supplier: "Skin Care BD Wholesale" },
  { sku: "AUR-NEL-031", legacySku: "AUR-SK-031", match: "underarm whitening cream", costPrice: 600, lowStockThreshold: 1, expiryDate: "2028-11-10", storageLocation: "Shelf-D1", supplier: "Skin Care BD Wholesale" }
];

app.get("/api/inventory", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const products = getProducts();
  const logs = readJson(INVENTORY_LOGS_FILE, []);
  const orders = readJson(ORDERS_FILE, []);

  // Auto-calculate live sales per product & total sales from orders
  const salesByProd = {};
  let totalSoldUnits = 0, totalSoldRevenue = 0, totalSoldCost = 0, totalOrdersCount = 0;
  orders.forEach(o => {
    const ds = String(o.deliveryStatus || "").toUpperCase();
    if (ds === "CANCELLED" || ds === "RETURNED") return;
    totalOrdersCount += 1;
    const items = Array.isArray(o.items) ? o.items : [];
    items.forEach(it => {
      const pid = it.id || it.productId;
      const qty = Math.max(1, Number(it.qty) || 1);
      const prod = products.find(p => p.id === pid);
      const unitSell = Number(it.price) || (prod ? ((Number(prod.offerPrice) > 0 && Number(prod.offerPrice) < Number(prod.price)) ? Number(prod.offerPrice) : Number(prod.price) || 0) : 0);
      const lineRev = Number(it.lineTotal) || (unitSell * qty);
      const unitCost = Number(it.costPrice) || (prod ? Number(prod.costPrice) || 0 : 0);
      const lineCost = Number(it.lineCost) || (unitCost * qty);
      totalSoldUnits += qty;
      totalSoldRevenue += lineRev;
      totalSoldCost += lineCost;
      if (pid) {
        if (!salesByProd[pid]) salesByProd[pid] = { soldQty: 0, soldRevenue: 0, soldCost: 0 };
        salesByProd[pid].soldQty += qty;
        salesByProd[pid].soldRevenue += lineRev;
        salesByProd[pid].soldCost += lineCost;
      }
    });
  });

  // Also include manual outward sales from inventory logs (channel sales like FB/IG/WA)
  logs.forEach(l => {
    if (l.type === "MANUAL_SALE" && l.productId) {
      const qty = Math.abs(Number(l.delta) || 0);
      const rev = Number(l.saleAmount) || 0;
      const cost = Number(l.costAmount) || 0;
      totalSoldUnits += qty;
      totalSoldRevenue += rev;
      totalSoldCost += cost;
      if (!salesByProd[l.productId]) salesByProd[l.productId] = { soldQty: 0, soldRevenue: 0, soldCost: 0 };
      salesByProd[l.productId].soldQty += qty;
      salesByProd[l.productId].soldRevenue += rev;
      salesByProd[l.productId].soldCost += cost;
    }
  });

  let totalUnits = 0, lowStockCount = 0, outOfStockCount = 0, healthyCount = 0, healthyUnits = 0, lowUnits = 0;
  let totalCostValue = 0, totalRetailValue = 0;
  const catMap = {};
  const brandMap = {};

  const enrichedProducts = products.map(p => {
    const st = Math.max(0, Number(p.stock) || 0);
    const thresh = Math.max(0, Number(p.lowStockThreshold ?? 2));
    const cost = Math.max(0, Number(p.costPrice) || 0);
    const sell = (Number(p.offerPrice) > 0 && Number(p.offerPrice) < Number(p.price)) ? Number(p.offerPrice) : (Number(p.price) || 0);
    const sInfo = salesByProd[p.id] || { soldQty: 0, soldRevenue: 0, soldCost: 0 };
    totalUnits += st;
    totalCostValue += st * cost;
    totalRetailValue += st * sell;
    if (st === 0) outOfStockCount += 1;
    else if (st <= thresh) { lowStockCount += 1; lowUnits += st; }
    else { healthyCount += 1; healthyUnits += st; }

    const cat = String(p.category || "Uncategorized").trim();
    if (!catMap[cat]) catMap[cat] = { category: cat, skus: 0, units: 0, costValue: 0, retailValue: 0, soldQty: 0, soldRevenue: 0 };
    catMap[cat].skus += 1;
    catMap[cat].units += st;
    catMap[cat].costValue += st * cost;
    catMap[cat].retailValue += st * sell;
    catMap[cat].soldQty += sInfo.soldQty;
    catMap[cat].soldRevenue += sInfo.soldRevenue;

    const br = String(p.brand || "Other").trim();
    if (!brandMap[br]) brandMap[br] = { brand: br, skus: 0, units: 0, costValue: 0, lowAlerts: 0, soldQty: 0, soldRevenue: 0 };
    brandMap[br].skus += 1;
    brandMap[br].units += st;
    brandMap[br].costValue += st * cost;
    if (st <= thresh) brandMap[br].lowAlerts += 1;
    brandMap[br].soldQty += sInfo.soldQty;
    brandMap[br].soldRevenue += sInfo.soldRevenue;

    return {
      ...p,
      soldQty: sInfo.soldQty,
      soldRevenue: sInfo.soldRevenue,
      soldProfit: Math.max(0, sInfo.soldRevenue - sInfo.soldCost)
    };
  });

  const expenses = readJson(EXPENSES_FILE, []);
  const totalExpenses = expenses.reduce((s, e) => s + (Math.max(0, Number(e.amount) || 0)), 0);
  const expByCat = {};
  expenses.forEach(e => {
    const c = String(e.category || "Other").trim();
    expByCat[c] = (expByCat[c] || 0) + (Math.max(0, Number(e.amount) || 0));
  });
  const totalSoldProfit = Math.max(0, totalSoldRevenue - totalSoldCost);
  const potentialProfit = Math.max(0, totalRetailValue - totalCostValue);

  res.json({
    products: enrichedProducts,
    logs,
    expenses,
    expenseByCategory: Object.entries(expByCat).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    categorySummary: Object.values(catMap).sort((a, b) => b.costValue - a.costValue),
    brandSummary: Object.values(brandMap).sort((a, b) => b.costValue - a.costValue),
    healthSummary: { healthyCount, healthyUnits, lowStockCount, lowUnits, outOfStockCount },
    summary: {
      totalSkus: products.length,
      totalUnits,
      lowStockCount,
      outOfStockCount,
      totalCostValue,
      totalRetailValue,
      potentialProfit,
      totalSoldUnits,
      totalSoldRevenue,
      totalSoldProfit,
      totalExpenses,
      netProfitAfterExpenses: totalSoldProfit - totalExpenses,
      potentialNetAfterExpenses: potentialProfit - totalExpenses,
      totalOrdersCount
    }
  });
});


app.post("/api/inventory/push-to-sheet", async (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const products = getProducts();
  const orders = readJson(ORDERS_FILE, []);
  const salesMap = {};
  orders.forEach(o => {
    const ds = String(o.deliveryStatus || "").toUpperCase();
    if (ds === "CANCELLED" || ds === "RETURNED") return;
    (Array.isArray(o.items) ? o.items : []).forEach(it => {
      const pid = it.id || it.productId;
      if (pid) salesMap[pid] = (salesMap[pid] || 0) + (Math.max(1, Number(it.qty) || 1));
    });
  });
  const enriched = products.map(p => ({ ...p, soldQty: salesMap[p.id] || 0 }));
  const result = await pushToGoogleSheet(req.body?.action || "FULL_SYNC", { products: enriched });
  res.json(result);
});

app.post("/api/inventory/sheet-webhook", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const incoming = Array.isArray(req.body?.products) ? req.body.products : [];
  if (!incoming.length) return res.status(400).json({ error: "No products payload" });
  const products = getProducts();
  let updated = 0, created = 0;
  incoming.forEach(item => {
    const sku = String(item.sku || "").trim();
    const name = String(item.name || "").trim();
    if (!name && !sku) return;
    const idx = products.findIndex(p =>
      (sku && String(p.sku || "").toLowerCase() === sku.toLowerCase()) ||
      (name && String(p.name || "").toLowerCase() === name.toLowerCase())
    );
    if (idx !== -1) {
      const p = products[idx];
      if (item.stock !== undefined && !Number.isNaN(Number(item.stock))) p.stock = Math.max(0, Number(item.stock));
      if (Number(item.costPrice) > 0) p.costPrice = Number(item.costPrice);
      if (Number(item.price) > 0) p.price = Number(item.price);
      if (item.lowStockThreshold !== undefined) p.lowStockThreshold = Math.max(0, Number(item.lowStockThreshold));
      if (item.expiryDate) p.expiryDate = String(item.expiryDate).trim();
      if (item.storageLocation) p.storageLocation = String(item.storageLocation).trim();
      updated += 1;
    } else if (name) {
      const brand = String(item.brand || "").trim();
      const newId = "AUR-GS-" + Date.now().toString().slice(-5) + "-" + Math.floor(10 + Math.random() * 89);
      products.push({
        id: newId,
        sku: sku || generateStructuredSku({ brand }, products),
        name,
        brand,
        category: String(item.category || "Serum").trim(),
        size: String(item.size || "").trim(),
        price: Number(item.price) || 0,
        costPrice: Number(item.costPrice) || 0,
        stock: Math.max(0, Number(item.stock) || 0),
        lowStockThreshold: Math.max(0, Number(item.lowStockThreshold ?? 2)),
        expiryDate: String(item.expiryDate || "").trim(),
        storageLocation: String(item.storageLocation || "").trim(),
        desc: "", ingredients: "", howToUse: "", skinType: ""
      });
      created += 1;
    }
  });
  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", updated, created });
});

app.get("/api/expenses", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  res.json(readJson(EXPENSES_FILE, []));
});

app.post("/api/expenses", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const { date, category, title, amount, note } = req.body || {};
  const amt = Math.max(0, Number(amount) || 0);
  if (!title || amt <= 0) return res.status(400).json({ error: "Title and positive amount are required." });
  const list = readJson(EXPENSES_FILE, []);
  const rec = {
    id: "EXP-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5),
    date: String(date || getDhakaDateStr()).trim(),
    category: String(category || "Other").trim(),
    title: String(title).trim(),
    amount: amt,
    note: String(note || "").trim(),
    createdAt: new Date().toISOString()
  };
  list.unshift(rec);
  writeJson(EXPENSES_FILE, list);
  res.json({ status: "success", expense: rec });
});

app.delete("/api/expenses/:id", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const list = readJson(EXPENSES_FILE, []).filter(e => e.id !== req.params.id);
  writeJson(EXPENSES_FILE, list);
  res.json({ status: "success" });
});

app.post("/api/inventory/sync-sheet-defaults", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const products = getProducts();
  let updated = 0;
  products.forEach(p => {
    const n = `${p.brand || ""} ${p.name || ""} ${p.size || ""}`.toLowerCase();
    const def = MASTER_SHEET_DEFAULTS.find(d => d.sku === p.sku || d.legacySku === p.sku || n.includes(d.match));
    if (def) {
      let touched = false;
      if (!Number(p.costPrice)) { p.costPrice = def.costPrice; touched = true; }
      if (p.lowStockThreshold === undefined || p.lowStockThreshold === null) { p.lowStockThreshold = def.lowStockThreshold; touched = true; }
      if (!p.expiryDate) { p.expiryDate = def.expiryDate; touched = true; }
      if (!p.storageLocation) { p.storageLocation = def.storageLocation; touched = true; }
      if (!p.supplier) { p.supplier = def.supplier; touched = true; }
      if (touched) updated += 1;
    }
  });
  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", updated });
});

app.post("/api/inventory/adjust", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const { productId, mode, qty, type, costPrice, lowStockThreshold, supplier, expiryDate, storageLocation, batchNo, invoiceRef, qcStatus, channel, salePrice, note } = req.body || {};
  const products = getProducts();
  const idx = products.findIndex(p => p.id === productId);
  if (idx === -1) return res.status(404).json({ error: "Product not found" });
  const prod = products[idx];
  const prevStock = Math.max(0, Number(prod.stock) || 0);
  const q = Math.max(0, Number(qty) || 0);
  let nextStock = prevStock;
  if (mode === "add") nextStock = prevStock + q;
  else if (mode === "subtract") nextStock = Math.max(0, prevStock - q);
  else nextStock = q;
  prod.stock = nextStock;
  if (costPrice !== undefined && costPrice !== "" && !Number.isNaN(Number(costPrice))) prod.costPrice = Math.max(0, Number(costPrice));
  if (lowStockThreshold !== undefined && lowStockThreshold !== "" && !Number.isNaN(Number(lowStockThreshold))) prod.lowStockThreshold = Math.max(0, Number(lowStockThreshold));
  if (supplier !== undefined && supplier !== "") prod.supplier = String(supplier).trim();
  if (expiryDate !== undefined && expiryDate !== "") prod.expiryDate = String(expiryDate).trim();
  if (storageLocation !== undefined && storageLocation !== "") prod.storageLocation = String(storageLocation).trim();
  if (batchNo !== undefined && batchNo !== "") prod.batchNo = String(batchNo).trim();
  writeJson(PRODUCTS_FILE, products);
  const delta = nextStock - prevStock;
  const sellUnit = Number(salePrice) || ((Number(prod.offerPrice) > 0 && Number(prod.offerPrice) < Number(prod.price)) ? Number(prod.offerPrice) : (Number(prod.price) || 0));
  const costUnit = Number(prod.costPrice) || 0;
  const logEntry = {
    productId: prod.id,
    sku: prod.sku || "",
    productName: `${prod.brand ? prod.brand + " " : ""}${prod.name || ""}${prod.size ? " (" + prod.size + ")" : ""}`.trim(),
    type: String(type || (delta >= 0 ? "RESTOCK" : "ADJUSTMENT")).toUpperCase(),
    delta,
    previousStock: prevStock,
    newStock: nextStock,
    unitCost: costUnit,
    totalBill: (type === "RESTOCK" ? q * costUnit : 0),
    saleAmount: (type === "MANUAL_SALE" ? q * sellUnit : 0),
    costAmount: (type === "MANUAL_SALE" ? q * costUnit : 0),
    supplier: String(supplier || prod.supplier || "").trim(),
    invoiceRef: String(invoiceRef || "").trim(),
    batchNo: String(batchNo || prod.batchNo || "").trim(),
    expiryDate: String(expiryDate || prod.expiryDate || "").trim(),
    qcStatus: String(qcStatus || "পাসড").trim(),
    channel: String(channel || "").trim(),
    note: String(note || "").trim() || (mode === "add" ? "Stock Inward / Restock" : mode === "subtract" ? "Stock Outward / Deduction" : "Stock Count Audit")
  };
  appendInventoryLog(logEntry);
  pushToGoogleSheet(logEntry.type === "RESTOCK" ? "INWARD_RESTOCK" : "INVENTORY_UPDATE", { products: [prod], log: logEntry });
  res.json({ status: "success", product: prod, log: logEntry });
});

app.post("/api/inventory/bulk-update", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
  if (!updates.length) return res.status(400).json({ error: "No updates provided" });
  const products = getProducts();
  let updatedCount = 0;
  updates.forEach(u => {
    const prod = products.find(p => p.id === u.id);
    if (!prod) return;
    const prevStock = Math.max(0, Number(prod.stock) || 0);
    if (u.stock !== undefined && u.stock !== "" && !Number.isNaN(Number(u.stock))) {
      const nextStock = Math.max(0, Number(u.stock));
      if (nextStock !== prevStock) {
        prod.stock = nextStock;
        appendInventoryLog({
          productId: prod.id,
          sku: prod.sku || "",
          productName: `${prod.brand ? prod.brand + " " : ""}${prod.name || ""}${prod.size ? " (" + prod.size + ")" : ""}`.trim(),
          type: "ADJUSTMENT",
          delta: nextStock - prevStock,
          previousStock: prevStock,
          newStock: nextStock,
          note: "Inline Bulk Inventory Save"
        });
      }
    }
    if (u.costPrice !== undefined && u.costPrice !== "" && !Number.isNaN(Number(u.costPrice))) prod.costPrice = Math.max(0, Number(u.costPrice));
    if (u.lowStockThreshold !== undefined && u.lowStockThreshold !== "" && !Number.isNaN(Number(u.lowStockThreshold))) prod.lowStockThreshold = Math.max(0, Number(u.lowStockThreshold));
    if (u.supplier !== undefined) prod.supplier = String(u.supplier).trim();
    if (u.expiryDate !== undefined) prod.expiryDate = String(u.expiryDate).trim();
    if (u.storageLocation !== undefined) prod.storageLocation = String(u.storageLocation).trim();
    updatedCount += 1;
  });
  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", updatedCount });
});

app.get("/api/health", (req, res) => {
  const s = getSettings();
  const isLive = String(s.SSLCOMMERZ_IS_LIVE).toLowerCase() === "true";
  res.json({
    ok: true,
    build: "v93",
    gatewayConfigured: Boolean(s.SSLCOMMERZ_STORE_ID && s.SSLCOMMERZ_STORE_PASSWD && s.SSLCOMMERZ_STORE_ID !== "your_store_id"),
    couriersConfigured: getConfiguredCouriers(s),
    mode: isLive ? "LIVE" : "SANDBOX",
    permanentDb: hasUpstash()
  });
});

// Public Frontend Design Config
app.get("/api/site-config", (req, res) => {
  const cfg = readJson(SITE_CONFIG_FILE, {});
  const wa = String(getSettings().FOLLOWUP_WHATSAPP || cfg.whatsappNumber || "").trim();
  res.json({ ...cfg, whatsappNumber: wa });
});

app.post("/api/site-config", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const current = readJson(SITE_CONFIG_FILE, {});
  const updated = { ...current, ...(req.body || {}) };
  writeJson(SITE_CONFIG_FILE, updated);
  res.json({ status: "success", config: updated });
});

app.delete("/api/site-config", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  writeJson(SITE_CONFIG_FILE, {});
  res.json({ status: "success" });
});

// Public Products API
app.get("/api/products", (req, res) => {
  res.json(getProducts());
});

// Admin Product Management (Add & Delete)
function generateStructuredSku({ brand }, products) {
  const brandMap = {
    "cosrx": "COS", "skin1004": "SKI", "beauty of joseon": "BOJ", "anua": "ANU",
    "aplb": "APL", "the face shop": "TFS", "i'm from": "IMF", "dr. althea": "ALH",
    "ksecret": "KSC", "arencia": "ARE", "nella": "NEL"
  };
  const cb = String(brand || "").trim().toLowerCase();
  const bCode = brandMap[cb] || cb.replace(/[^a-z0-9]/g, "").slice(0, 3).toUpperCase() || "GEN";

  let maxNum = 0;
  const existing = new Set();
  (Array.isArray(products) ? products : []).forEach(p => {
    const id = String(p.id || "").trim().toUpperCase();
    existing.add(id);
    const m = id.match(/^AUR-[A-Z0-9]+-(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  });
  let next = maxNum + 1;
  let candidate = `AUR-${bCode}-${String(next).padStart(3, "0")}`;
  while (existing.has(candidate)) {
    next++;
    candidate = `AUR-${bCode}-${String(next).padStart(3, "0")}`;
  }
  return candidate;
}

app.post("/api/products/bulk", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });

  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) return res.status(400).json({ error: "No product rows found." });

  const products = getProducts();
  const norm = (v) => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
  let maxNum = 0;
  products.forEach(p => {
    const m = String(p.id || "").match(/(\d+)$/);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  });

  let added = 0, updated = 0, skipped = 0;
  items.forEach(row => {
    const name = String(row.name || "").trim();
    const price = Number(row.price);
    if (!name || !price || price <= 0) { skipped++; return; }
    const brand = String(row.brand || "Aureva").trim();
    const category = String(row.category || "Serum").trim();
    const size = String(row.size || "").trim();
    let offerPrice = Number(row.offerPrice) || 0;
    const discPct = Number(row.discountPercent) || 0;
    if (!offerPrice && discPct > 0 && discPct < 100) {
      offerPrice = Math.round(price * (1 - discPct / 100));
    }
    const costPrice = Number(row.costPrice) || 0;
    const stock = row.stock !== undefined && row.stock !== "" ? Math.max(0, Number(row.stock) || 0) : 5;

    const existingIdx = products.findIndex(p =>
      norm(p.brand) === norm(brand) &&
      norm(p.name) === norm(name) &&
      norm(p.size) === norm(size)
    );
    if (existingIdx !== -1) {
      const cur = products[existingIdx];
      cur.stock = (Number(cur.stock) || 0) + stock;
      cur.price = price;
      if (offerPrice > 0) cur.offerPrice = offerPrice;
      if (costPrice > 0) cur.costPrice = costPrice;
      if (row.desc) cur.desc = String(row.desc).trim();
      if (row.ingredients) cur.ingredients = String(row.ingredients).trim();
      if (row.howToUse) cur.howToUse = String(row.howToUse).trim();
      if (row.skinType) cur.skinType = String(row.skinType).trim();
      if (row.imageUrl) {
        cur.imageUrl = String(row.imageUrl).trim();
        cur.images = [cur.imageUrl];
      }
      updated++;
    } else {
      maxNum += 1;
      const prefix = getBrandSkuPrefix(brand);
      const id = `AUR-${prefix}-${String(maxNum).padStart(3, "0")}`;
      const img = String(row.imageUrl || "").trim();
      products.push({
        id,
        name,
        brand,
        category,
        size,
        price,
        offerPrice: offerPrice > 0 ? offerPrice : undefined,
        costPrice: costPrice > 0 ? costPrice : undefined,
        stock,
        desc: String(row.desc || "").trim(),
        ingredients: String(row.ingredients || "").trim(),
        howToUse: String(row.howToUse || "").trim(),
        skinType: String(row.skinType || "").trim(),
        imageUrl: img,
        images: img ? [img] : []
      });
      added++;
    }
  });

  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", added, updated, skipped, total: products.length });
});

app.post("/api/products", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });

  const { id: customSku, name, brand, category, size, price, offerPrice, costPrice, isCombo, comboTag, stock, displayOrder, routineSkin, routineConcern, routineStep, desc, imageUrl, images, ingredients, howToUse, skinType } = req.body || {};
  if (!name || !brand || !category || !price) {
    return res.status(400).json({ error: "Name, brand, category, and price are required." });
  }

  const products = getProducts();
  const norm = (v) => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
  const existingIdx = products.findIndex(p =>
    norm(p.brand) === norm(brand) &&
    norm(p.name) === norm(name) &&
    norm(p.size) === norm(size)
  );
  if (existingIdx !== -1) {
    const cur = products[existingIdx];
    const addQty = Math.max(0, Number(stock ?? 1));
    const parsedOffer = Number(offerPrice);
    cur.stock = (Number(cur.stock) || 0) + addQty;
    if (Number(price) > 0) cur.price = Number(price);
    if (parsedOffer > 0) cur.offerPrice = parsedOffer;
    if (Number(costPrice) > 0) cur.costPrice = Number(costPrice);
    if (desc && String(desc).trim()) cur.desc = String(desc).trim();
    if (ingredients && String(ingredients).trim()) cur.ingredients = String(ingredients).trim();
    if (howToUse && String(howToUse).trim()) cur.howToUse = String(howToUse).trim();
    if (skinType && String(skinType).trim()) cur.skinType = String(skinType).trim();
    if (Array.isArray(images) && images.length > 0) {
      cur.images = Array.from(new Set([...(Array.isArray(cur.images) ? cur.images : (cur.imageUrl ? [cur.imageUrl] : [])), ...images]));
      if (!cur.imageUrl) cur.imageUrl = cur.images[0];
    } else if (imageUrl && String(imageUrl).trim()) {
      cur.imageUrl = String(imageUrl).trim();
    }
    writeJson(PRODUCTS_FILE, products);
    return res.json({ status: "success", merged: true, product: cur });
  }
  const parsedOffer = Number(offerPrice);
  const newProduct = {
    id: (customSku && String(customSku).trim() && !products.some(p => p.id.toUpperCase() === String(customSku).trim().toUpperCase())) ? String(customSku).trim().toUpperCase() : generateStructuredSku({ brand, name, size }, products),
    name: String(name).trim(),
    brand: String(brand).trim(),
    category: String(category).trim(),
    size: String(size || "").trim(),
    price: Number(price) || 0,
    offerPrice: parsedOffer > 0 ? parsedOffer : null,
    costPrice: Number(costPrice) > 0 ? Number(costPrice) : 0,
    isCombo: Boolean(isCombo === true || isCombo === "true" || isCombo === "on"),
    comboTag: String(comboTag || "").trim(),
    stock: Number(stock ?? 5),
    displayOrder: Number(displayOrder) > 0 ? Math.floor(Number(displayOrder)) : null,
    routineSkin: String(routineSkin || "").trim().toLowerCase(),
    routineConcern: String(routineConcern || "").trim().toLowerCase(),
    routineStep: Number(routineStep) > 0 ? Number(routineStep) : null,
    desc: String(desc || "").trim(),
    imageUrl: String(imageUrl || (Array.isArray(images) && images[0]) || "").trim(),
    images: Array.isArray(images) ? images.filter(Boolean) : (imageUrl ? [String(imageUrl).trim()] : []),
    ingredients: String(ingredients || "").trim(),
    howToUse: String(howToUse || "").trim(),
    skinType: String(skinType || "").trim()
  };
  products.push(newProduct);
  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", product: newProduct });
});

app.put("/api/products/:id", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const products = getProducts();
  const idx = products.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ status: "error", message: "Product not found." });

  const b = req.body || {};
  const cur = products[idx];
  const parsedOffer = b.offerPrice !== undefined ? Number(b.offerPrice) : cur.offerPrice;
  products[idx] = {
    ...cur,
    name: b.name !== undefined ? String(b.name).trim() : cur.name,
    brand: b.brand !== undefined ? String(b.brand).trim() : cur.brand,
    category: b.category !== undefined ? String(b.category).trim() : cur.category,
    size: b.size !== undefined ? String(b.size).trim() : cur.size,
    price: b.price !== undefined ? Number(b.price) || 0 : cur.price,
    offerPrice: parsedOffer && parsedOffer > 0 ? parsedOffer : null,
    costPrice: b.costPrice !== undefined ? (Number(b.costPrice) || 0) : (cur.costPrice || 0),
    displayOrder: b.displayOrder !== undefined ? (Number(b.displayOrder) > 0 ? Math.floor(Number(b.displayOrder)) : null) : (cur.displayOrder || null),
    routineSkin: b.routineSkin !== undefined ? String(b.routineSkin || "").trim().toLowerCase() : (cur.routineSkin || ""),
    routineConcern: b.routineConcern !== undefined ? String(b.routineConcern || "").trim().toLowerCase() : (cur.routineConcern || ""),
    routineStep: b.routineStep !== undefined ? (Number(b.routineStep) > 0 ? Number(b.routineStep) : null) : (cur.routineStep || null),
    isCombo: b.isCombo !== undefined ? Boolean(b.isCombo === true || b.isCombo === "true" || b.isCombo === "on") : cur.isCombo,
    comboTag: b.comboTag !== undefined ? String(b.comboTag).trim() : cur.comboTag,
    stock: b.stock !== undefined ? Number(b.stock) : cur.stock,
    desc: b.desc !== undefined ? String(b.desc).trim() : cur.desc,
    ingredients: b.ingredients !== undefined ? String(b.ingredients).trim() : cur.ingredients,
    howToUse: b.howToUse !== undefined ? String(b.howToUse).trim() : cur.howToUse,
    skinType: b.skinType !== undefined ? String(b.skinType).trim() : cur.skinType
  };
  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", product: products[idx] });
});

app.patch("/api/products/:id/images", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const products = getProducts();
  const idx = products.findIndex(p => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ status: "error", message: "Product not found." });
  const imgs = Array.isArray(req.body?.images) ? req.body.images.filter(Boolean) : [];
  products[idx].images = imgs;
  if (imgs.length > 0) products[idx].imageUrl = imgs[0];
  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", product: products[idx] });
});

function getBrandSkuPrefix(brand) {
  const brandMap = {
    "cosrx": "COS", "skin1004": "SKI", "beauty of joseon": "BOJ", "anua": "ANU",
    "aplb": "APL", "the face shop": "TFS", "i'm from": "IMF", "im from": "IMF",
    "dr. althea": "ALH", "dr althea": "ALH", "ksecret": "KSC", "arencia": "ARE", "nella": "NEL"
  };
  const cb = String(brand || "").trim().toLowerCase();
  return brandMap[cb] || cb.replace(/[^a-z0-9]/g, "").slice(0, 3).toUpperCase() || "GEN";
}

function skuNumOf(id) {
  const m = String(id || "").match(/(\d+)$/);
  return m ? parseInt(m[1], 10) : 999999;
}

app.delete("/api/orders/:orderRef", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const orders = readJson(ORDERS_FILE, []).filter(o => o.orderRef !== req.params.orderRef);
  writeJson(ORDERS_FILE, orders);
  res.json({ status: "success" });
});

app.post("/api/orders/bulk-delete", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const refs = new Set(Array.isArray(req.body?.orderRefs) ? req.body.orderRefs : []);
  const orders = readJson(ORDERS_FILE, []).filter(o => !refs.has(o.orderRef));
  writeJson(ORDERS_FILE, orders);
  res.json({ status: "success", deleted: refs.size });
});

app.delete("/api/consultations/:idx", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const list = readJson(CONSULTATIONS_FILE, []);
  const i = Number(req.params.idx);
  if (!Number.isNaN(i) && i >= 0 && i < list.length) {
    list.splice(i, 1);
    writeJson(CONSULTATIONS_FILE, list);
  }
  res.json({ status: "success" });
});

app.delete("/api/customers/:phone", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const target = decodeURIComponent(req.params.phone || "").trim();
  const list = readJson(CUSTOMERS_FILE, []).filter(c => String(c.phone || "").trim() !== target);
  writeJson(CUSTOMERS_FILE, list);
  res.json({ status: "success" });
});

app.delete("/api/visitors", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  writeJson(VISITORS_FILE, { totalViews: 0, totalUnique: 0, daily: {} });
  res.json({ status: "success" });
});

app.delete("/api/products/:id", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });

  const remaining = getProducts().filter(p => p.id !== req.params.id);
  remaining.sort((a, b) => skuNumOf(a.id) - skuNumOf(b.id));

  const idMap = {};
  remaining.forEach((p, idx) => {
    const oldId = p.id;
    const prefix = getBrandSkuPrefix(p.brand);
    const newId = `AUR-${prefix}-${String(idx + 1).padStart(3, "0")}`;
    p.id = newId;
    if (oldId && oldId !== newId) idMap[oldId] = newId;
  });
  writeJson(PRODUCTS_FILE, remaining);

  if (Object.keys(idMap).length > 0) {
    // Update site-config references (heroImages & routineOverrides)
    const cfg = readJson(SITE_CONFIG_FILE, {});
    let cfgChanged = false;
    if (Array.isArray(cfg.heroImages)) {
      cfg.heroImages.forEach(slide => {
        if (slide && typeof slide === "object" && slide.productId && idMap[slide.productId]) {
          slide.productId = idMap[slide.productId];
          cfgChanged = true;
        }
      });
    }
    if (cfg.routineOverrides && typeof cfg.routineOverrides === "object") {
      Object.keys(cfg.routineOverrides).forEach(rk => {
        const val = cfg.routineOverrides[rk];
        if (typeof val === "string" && idMap[val]) {
          cfg.routineOverrides[rk] = idMap[val];
          cfgChanged = true;
        } else if (Array.isArray(val)) {
          cfg.routineOverrides[rk] = val.map(v => idMap[v] || v);
          cfgChanged = true;
        }
      });
    }
    if (cfgChanged) writeJson(SITE_CONFIG_FILE, cfg);

    // Update orders item IDs
    const orders = readJson(ORDERS_FILE, []);
    let ordersChanged = false;
    orders.forEach(o => {
      if (Array.isArray(o.items)) {
        o.items.forEach(it => {
          if (it.id && idMap[it.id]) { it.id = idMap[it.id]; ordersChanged = true; }
          if (it.productId && idMap[it.productId]) { it.productId = idMap[it.productId]; ordersChanged = true; }
        });
      }
    });
    if (ordersChanged) writeJson(ORDERS_FILE, orders);
  }

  res.json({ status: "success", resequenced: true, idMap });
});

// Visitor Tracking & Analytics
function getDhakaDateStr(d = new Date()) {
  const dhaka = new Date(d.getTime() + 6 * 60 * 60 * 1000);
  return dhaka.toISOString().slice(0, 10);
}

function classifyReferrer(ref, utmSource, clickIdType) {
  const u = String(utmSource || "").trim().toLowerCase();
  if (u) {
    if (u.includes("facebook") || u === "fb") return "Facebook";
    if (u.includes("instagram") || u === "ig") return "Instagram";
    if (u.includes("google") || u === "gads") return "Google";
    if (u.includes("tiktok") || u === "tt") return "TikTok";
    if (u.includes("youtube") || u === "yt") return "YouTube";
    return u.charAt(0).toUpperCase() + u.slice(1);
  }
  if (clickIdType === "fbclid") return "Facebook";
  if (clickIdType === "gclid") return "Google";
  if (clickIdType === "ttclid") return "TikTok";
  const r = String(ref || "").toLowerCase();
  if (!r || r.includes("aureva")) return "Direct";
  if (r.includes("instagram") || r.includes("l.instagram")) return "Instagram";
  if (r.includes("facebook") || r.includes("fb.com") || r.includes("l.facebook")) return "Facebook";
  if (r.includes("google.")) return "Google";
  if (r.includes("tiktok")) return "TikTok";
  if (r.includes("youtube") || r.includes("youtu.be")) return "YouTube";
  return "Other";
}

app.post("/api/track-visit", (req, res) => {
  try {
    const { referrer, isNewSession, device, utmSource, utmMedium, utmCampaign, clickIdType } = req.body || {};
    const vData = readJson(VISITORS_FILE, { totalViews: 0, totalUnique: 0, daily: {}, campaigns: {}, funnel: {} });
    if (!vData.daily || typeof vData.daily !== "object") vData.daily = {};
    if (!vData.campaigns || typeof vData.campaigns !== "object") vData.campaigns = {};
    if (!vData.funnel || typeof vData.funnel !== "object") vData.funnel = { viewProduct: 0, addToCart: 0, beginCheckout: 0 };

    const day = getDhakaDateStr();
    if (!vData.daily[day]) {
      vData.daily[day] = { views: 0, unique: 0, mobile: 0, desktop: 0, sources: { Direct: 0, Facebook: 0, Instagram: 0, Google: 0, TikTok: 0, YouTube: 0, Other: 0 } };
    }
    const bucket = vData.daily[day];
    vData.totalViews = (Number(vData.totalViews) || 0) + 1;
    bucket.views = (Number(bucket.views) || 0) + 1;
    if (isNewSession) {
      vData.totalUnique = (Number(vData.totalUnique) || 0) + 1;
      bucket.unique = (Number(bucket.unique) || 0) + 1;
    }
    if (device === "mobile") bucket.mobile = (Number(bucket.mobile) || 0) + 1;
    else bucket.desktop = (Number(bucket.desktop) || 0) + 1;

    const srcName = classifyReferrer(referrer, utmSource, clickIdType);
    if (!bucket.sources) bucket.sources = {};
    bucket.sources[srcName] = (Number(bucket.sources[srcName]) || 0) + 1;

    const camp = String(utmCampaign || "").trim();
    if (camp || srcName !== "Direct") {
      const cKey = `${srcName} :: ${camp || "(Organic / No Campaign)"}`;
      if (!vData.campaigns[cKey]) vData.campaigns[cKey] = { source: srcName, campaign: camp || "(Organic / No Campaign)", medium: String(utmMedium || ""), views: 0, unique: 0 };
      vData.campaigns[cKey].views += 1;
      if (isNewSession) vData.campaigns[cKey].unique += 1;
    }

    const keys = Object.keys(vData.daily).sort();
    if (keys.length > 90) {
      keys.slice(0, keys.length - 90).forEach(k => delete vData.daily[k]);
    }
    writeJson(VISITORS_FILE, vData);
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

app.post("/api/track-funnel", (req, res) => {
  try {
    const ev = String(req.body?.event || "");
    const vData = readJson(VISITORS_FILE, { totalViews: 0, totalUnique: 0, daily: {}, campaigns: {}, funnel: {} });
    if (!vData.funnel || typeof vData.funnel !== "object") vData.funnel = { viewProduct: 0, addToCart: 0, beginCheckout: 0 };
    if (ev === "view_product") vData.funnel.viewProduct = (Number(vData.funnel.viewProduct) || 0) + 1;
    else if (ev === "add_to_cart") vData.funnel.addToCart = (Number(vData.funnel.addToCart) || 0) + 1;
    else if (ev === "begin_checkout") vData.funnel.beginCheckout = (Number(vData.funnel.beginCheckout) || 0) + 1;
    writeJson(VISITORS_FILE, vData);
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

app.get("/api/visitors/summary", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });

  const vData = readJson(VISITORS_FILE, { totalViews: 0, totalUnique: 0, daily: {}, campaigns: {}, funnel: {} });
  const daily = vData.daily || {};
  const todayStr = getDhakaDateStr();
  const monthPrefix = todayStr.slice(0, 7);

  const todayBucket = daily[todayStr] || { views: 0, unique: 0, mobile: 0, desktop: 0, sources: {} };
  let monthViews = 0, monthUnique = 0, mobileTotal = 0, desktopTotal = 0;
  const sourcesTotal = { Direct: 0, Facebook: 0, Instagram: 0, Google: 0, TikTok: 0, YouTube: 0, Other: 0 };

  Object.entries(daily).forEach(([d, b]) => {
    if (d.startsWith(monthPrefix)) {
      monthViews += Number(b.views) || 0;
      monthUnique += Number(b.unique) || 0;
    }
    mobileTotal += Number(b.mobile) || 0;
    desktopTotal += Number(b.desktop) || 0;
    if (b.sources) {
      Object.entries(b.sources).forEach(([sk, sv]) => {
        sourcesTotal[sk] = (sourcesTotal[sk] || 0) + (Number(sv) || 0);
      });
    }
  });

  // Build UTM Campaign + Source Sales & ROI attribution table
  const orders = readJson(ORDERS_FILE, []);
  const campMap = {};
  Object.entries(vData.campaigns || {}).forEach(([k, c]) => {
    campMap[k] = {
      source: c.source || "Direct",
      campaign: c.campaign || "(Organic / No Campaign)",
      visitors: Number(c.unique) || Number(c.views) || 0,
      views: Number(c.views) || 0,
      orders: 0,
      deliveredOrders: 0,
      totalSales: 0,
      deliveredSales: 0
    };
  });
  orders.forEach(o => {
    if (String(o.deliveryStatus || "").toUpperCase() === "CANCELLED") return;
    const src = o.utmSource ? classifyReferrer("", o.utmSource, "") : (o.sourceLabel || "Direct");
    const camp = o.utmCampaign || "(Organic / No Campaign)";
    const k = `${src} :: ${camp}`;
    if (!campMap[k]) {
      campMap[k] = { source: src, campaign: camp, visitors: 0, views: 0, orders: 0, deliveredOrders: 0, totalSales: 0, deliveredSales: 0 };
    }
    const amt = Number(o.total) || 0;
    campMap[k].orders += 1;
    campMap[k].totalSales += amt;
    const ds = String(o.deliveryStatus || "").toUpperCase();
    const cs = String(o.courier?.status || "");
    if (ds === "DELIVERED" || (/delivered/i.test(cs) && !/partial|cancel|return/i.test(cs))) {
      campMap[k].deliveredOrders += 1;
      campMap[k].deliveredSales += amt;
    }
  });
  const campaignsList = Object.values(campMap).sort((a, b) => (b.totalSales - a.totalSales) || (b.visitors - a.visitors));

  const dailyList = Object.keys(daily).sort().reverse().slice(0, 14).map(d => ({
    date: d,
    views: Number(daily[d].views) || 0,
    unique: Number(daily[d].unique) || 0,
    mobile: Number(daily[d].mobile) || 0,
    desktop: Number(daily[d].desktop) || 0
  }));

  const validOrdersCount = orders.filter(o => String(o.deliveryStatus || "").toUpperCase() !== "CANCELLED").length;
  res.json({
    today: { views: Number(todayBucket.views) || 0, unique: Number(todayBucket.unique) || 0 },
    month: { views: monthViews, unique: monthUnique },
    overall: { views: Number(vData.totalViews) || 0, unique: Number(vData.totalUnique) || 0 },
    devices: { mobile: mobileTotal, desktop: desktopTotal },
    sources: sourcesTotal,
    funnel: {
      visitors: Number(vData.totalUnique) || Number(vData.totalViews) || 0,
      viewProduct: Number(vData.funnel?.viewProduct) || 0,
      addToCart: Number(vData.funnel?.addToCart) || 0,
      beginCheckout: Number(vData.funnel?.beginCheckout) || 0,
      purchases: validOrdersCount
    },
    campaignsList,
    dailyList
  });
});


function sha256Hex(val) {
  return crypto.createHash("sha256").update(String(val || "").trim().toLowerCase()).digest("hex");
}

async function sendFbCapiEvent(eventName, { orderRef, total, phone, email, items, eventId }) {
  try {
    const s = getSettings();
    const pixelId = String(s.FB_PIXEL_ID || "").trim();
    const token = String(s.FB_CAPI_TOKEN || "").trim();
    if (!pixelId || !token) return;
    const userData = {};
    if (phone) userData.ph = [sha256Hex(phone.replace(/[^0-9]/g, ""))];
    if (email) userData.em = [sha256Hex(email)];
    const body = {
      data: [{
        event_name: eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId || orderRef || ("ev-" + Date.now()),
        action_source: "website",
        user_data: userData,
        custom_data: {
          currency: "BDT",
          value: Number(total) || 0,
          order_id: orderRef || "",
          num_items: Array.isArray(items) ? items.reduce((sum, i) => sum + (Number(i.qty) || 1), 0) : 1
        }
      }]
    };
    await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch (err) {
    console.error("FB CAPI error:", err.message);
  }
}

function appendInventoryLog(entry) {
  const logs = readJson(INVENTORY_LOGS_FILE, []);
  logs.unshift({
    id: "INV-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    createdAt: new Date().toISOString(),
    ...entry
  });
  if (logs.length > 500) logs.length = 500;
  writeJson(INVENTORY_LOGS_FILE, logs);
}

function enrichOrderItems(rawItems, orderRef = "") {
  const products = getProducts();
  let modifiedStock = false;
  const enriched = (Array.isArray(rawItems) ? rawItems : []).map(it => {
    const prod = products.find(p => p.id === it.id);
    const qty = Math.max(1, Number(it.qty) || 1);
    const unitCost = prod ? (Number(prod.costPrice) || 0) : 0;
    if (prod && Number(prod.stock) > 0) {
      const prevStock = Number(prod.stock) || 0;
      const nextStock = Math.max(0, prevStock - qty);
      const deducted = prevStock - nextStock;
      prod.stock = nextStock;
      modifiedStock = true;
      if (deducted > 0) {
        appendInventoryLog({
          productId: prod.id,
          sku: prod.sku || "",
          productName: `${prod.brand ? prod.brand + " " : ""}${prod.name || ""}${prod.size ? " (" + prod.size + ")" : ""}`.trim(),
          type: "SALE",
          delta: -deducted,
          previousStock: prevStock,
          newStock: nextStock,
          note: orderRef ? `Order ${orderRef}` : "Customer Order"
        });
      }
    }
    return { ...it, qty, costPrice: unitCost, lineCost: unitCost * qty };
  });
  if (modifiedStock) writeJson(PRODUCTS_FILE, products);
  return enriched;
}

function getDiscountRules() {
  const s = getSettings();
  let routineCombos = { allRoutines: { enabled: false, type: "percent", value: 10, label: "Routine Combo Save 10%" }, specific: [] };
  try {
    if (s.ROUTINE_COMBOS_JSON) {
      const parsed = typeof s.ROUTINE_COMBOS_JSON === "string" ? JSON.parse(s.ROUTINE_COMBOS_JSON) : s.ROUTINE_COMBOS_JSON;
      if (parsed && typeof parsed === "object") routineCombos = parsed;
    }
  } catch {}
  return {
    allowCouponOnDiscounted: String(s.ALLOW_COUPON_ON_DISCOUNTED) !== "false",
    allowCouponOnRoutineCombo: String(s.ALLOW_COUPON_ON_ROUTINE_COMBO) !== "false",
    extraDiscountEnabled: String(s.EXTRA_DISCOUNT_ENABLED) === "true",
    extraDiscountMinAmount: Math.max(0, Number(s.EXTRA_DISCOUNT_MIN) || 0),
    extraDiscountPercent: Math.max(0, Math.min(99, Number(s.EXTRA_DISCOUNT_PCT) || 0)),
    offerOccasion: String(s.OFFER_OCCASION || "").trim(),
    routineCombos
  };
}

function getPublicCouponsList() {
  const todayStr = getDhakaDateStr();
  return readJson(COUPONS_FILE, []).filter(c => {
    if (c.active === false || c.archived || c.showOnStorefront === false) return false;
    if (c.startDate && todayStr < c.startDate) return false;
    if (c.endDate && todayStr > c.endDate) return false;
    return true;
  }).map(c => ({
    code: c.code,
    type: c.type,
    value: c.value,
    minOrder: c.minOrder || 0,
    endDate: c.endDate || ""
  }));
}

function computeCouponDiscount(code, subtotal, items, hasRoutineCombo = false) {
  if (!code) return { valid: false, discount: 0, message: "Enter a promo code." };
  const coupons = readJson(COUPONS_FILE, []);
  const norm = String(code).trim().toUpperCase();
  const c = coupons.find(item => String(item.code).toUpperCase() === norm && item.active !== false && !item.archived);
  if (!c) return { valid: false, discount: 0, message: "Invalid or inactive promo code." };
  const todayStr = getDhakaDateStr();
  if (c.startDate && todayStr < c.startDate) {
    return { valid: false, discount: 0, message: `This promo code starts on ${c.startDate}.` };
  }
  if (c.endDate && todayStr > c.endDate) {
    return { valid: false, discount: 0, message: `This promo code expired on ${c.endDate}.` };
  }
  const rules = getDiscountRules();
  if (hasRoutineCombo && !rules.allowCouponOnRoutineCombo) {
    return { valid: false, discount: 0, message: "Normal coupon codes cannot be combined with Routine Combo Offers." };
  }
  let eligibleSub = Number(subtotal) || 0;
  if (!rules.allowCouponOnDiscounted && Array.isArray(items) && items.length > 0) {
    const prods = getProducts();
    eligibleSub = items.reduce((sum, it) => {
      const p = prods.find(x => x.id === (it.id || it.productId));
      const qty = Math.max(1, Number(it.qty) || 1);
      if (!p) return sum + (Number(it.price) || 0) * qty;
      const hasDisc = p.offerPrice && Number(p.offerPrice) > 0 && Number(p.offerPrice) < Number(p.price);
      if (hasDisc) return sum;
      return sum + Number(p.price) * qty;
    }, 0);
    if (eligibleSub <= 0) {
      return { valid: false, discount: 0, message: "Promo codes cannot be applied to already-discounted products." };
    }
  }
  const sub = Number(subtotal) || 0;
  if (c.minOrder && sub < Number(c.minOrder)) {
    return { valid: false, discount: 0, message: `Minimum order ৳${Number(c.minOrder).toLocaleString()} required.` };
  }
  const val = Number(c.value) || 0;
  const discount = c.type === "percent" ? Math.round((eligibleSub * val) / 100) : Math.min(eligibleSub, Math.round(val));
  const note = (!rules.allowCouponOnDiscounted && eligibleSub < sub) ? " (regular-price items only)" : "";
  return { valid: true, code: norm, discount, finalSubtotal: Math.max(0, sub - discount), message: `Applied ${norm}: -৳${discount.toLocaleString()}${note}` };
}

// Public & Admin Coupon Routes
app.get("/api/coupons/public", (req, res) => {
  res.json({ coupons: getPublicCouponsList(), rules: getDiscountRules() });
});

app.post("/api/coupons/validate", (req, res) => {
  const { code, subtotal, items, hasRoutineCombo } = req.body || {};
  res.json(computeCouponDiscount(code, subtotal, items, Boolean(hasRoutineCombo)));
});

app.get("/api/coupons", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  res.json(readJson(COUPONS_FILE, []));
});

app.post("/api/coupons", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const { code, type, value, minOrder, startDate, endDate, showOnStorefront } = req.body || {};
  const cleanCode = String(code || "").trim().toUpperCase();
  if (!cleanCode || !value) return res.status(400).json({ error: "Code and value are required." });
  const coupons = readJson(COUPONS_FILE, []).filter(c => String(c.code).toUpperCase() !== cleanCode);
  const record = {
    code: cleanCode,
    type: type === "percent" ? "percent" : "fixed",
    value: Number(value) || 0,
    minOrder: Number(minOrder) || 0,
    startDate: String(startDate || getDhakaDateStr()).trim(),
    endDate: String(endDate || "").trim(),
    showOnStorefront: showOnStorefront !== false && showOnStorefront !== "false",
    active: true,
    createdAt: new Date().toISOString()
  };
  coupons.unshift(record);
  writeJson(COUPONS_FILE, coupons);
  res.json({ status: "success", coupon: record });
});

app.delete("/api/coupons/:code", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const target = String(req.params.code || "").trim().toUpperCase();
  const permanent = String(req.query.permanent || "").toLowerCase() === "true";
  let coupons = readJson(COUPONS_FILE, []);
  if (permanent) {
    coupons = coupons.filter(c => String(c.code).toUpperCase() !== target);
  } else {
    coupons = coupons.map(c => String(c.code).toUpperCase() === target ? { ...c, active: false, archived: true, archivedAt: new Date().toISOString() } : c);
  }
  writeJson(COUPONS_FILE, coupons);
  res.json({ status: "success", permanent });
});

// Customer Auth & Order History
function hashPassword(pwd, salt) {
  const s = salt || crypto.randomBytes(8).toString("hex");
  const hash = crypto.scryptSync(String(pwd), s, 32).toString("hex");
  return `${s}:${hash}`;
}
function verifyPassword(pwd, stored) {
  const [s, h] = String(stored || "").split(":");
  if (!s || !h) return false;
  return hashPassword(pwd, s) === `${s}:${h}`;
}
function signCustomerToken(phone) {
  const secret = getSettings().ADMIN_KEY || ADMIN_KEY;
  const sig = crypto.createHmac("sha256", secret).update(phone).digest("hex");
  return Buffer.from(`${phone}|${sig}`).toString("base64");
}
function verifyCustomerToken(token) {
  try {
    const raw = Buffer.from(String(token || ""), "base64").toString("utf8");
    const [phone, sig] = raw.split("|");
    if (!phone || !sig) return null;
    const secret = getSettings().ADMIN_KEY || ADMIN_KEY;
    const expected = crypto.createHmac("sha256", secret).update(phone).digest("hex");
    return sig === expected ? phone : null;
  } catch { return null; }
}

app.post("/api/customers/register", (req, res) => {
  const { name, phone, email, address, password } = req.body || {};
  const cleanPhone = String(phone || "").trim();
  if (!name || !cleanPhone || !password) return res.status(400).json({ error: "Name, phone, and password are required." });
  const customers = readJson(CUSTOMERS_FILE, []);
  if (customers.find(c => c.phone === cleanPhone)) return res.status(400).json({ error: "Phone number already registered. Please log in." });
  const customer = { name: String(name).trim(), phone: cleanPhone, email: String(email || "").trim(), address: String(address || "").trim(), passwordHash: hashPassword(password), createdAt: new Date().toISOString() };
  customers.push(customer);
  writeJson(CUSTOMERS_FILE, customers);
  res.json({ status: "success", token: signCustomerToken(cleanPhone), customer: { name: customer.name, phone: customer.phone, email: customer.email, address: customer.address } });
});

app.post("/api/customers/login", (req, res) => {
  const { phone, password } = req.body || {};
  const cleanPhone = String(phone || "").trim();
  const customers = readJson(CUSTOMERS_FILE, []);
  const c = customers.find(u => u.phone === cleanPhone);
  if (!c || !verifyPassword(password, c.passwordHash)) return res.status(401).json({ error: "Invalid phone number or password." });
  res.json({ status: "success", token: signCustomerToken(cleanPhone), customer: { name: c.name, phone: c.phone, email: c.email, address: c.address } });
});

app.get("/api/customers", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const customers = readJson(CUSTOMERS_FILE, []).map(c => ({
    name: c.name || "",
    phone: c.phone || "",
    email: c.email || "",
    address: c.address || "",
    createdAt: c.createdAt || ""
  }));
  res.json(customers);
});

app.put("/api/customers/profile", (req, res) => {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : (req.body?.token || "");
  const phone = verifyCustomerToken(token);
  if (!phone) return res.status(401).json({ error: "Unauthorized" });
  const customers = readJson(CUSTOMERS_FILE, []);
  const idx = customers.findIndex(u => String(u.phone || "").trim() === phone);
  if (idx === -1) return res.status(404).json({ error: "Customer not found" });
  const { name, email, address, newPassword } = req.body || {};
  if (name !== undefined && String(name).trim()) customers[idx].name = String(name).trim();
  if (email !== undefined) customers[idx].email = String(email).trim();
  if (address !== undefined) customers[idx].address = String(address).trim();
  if (newPassword && String(newPassword).length >= 4) customers[idx].passwordHash = hashPassword(newPassword);
  writeJson(CUSTOMERS_FILE, customers);
  const c = customers[idx];
  res.json({ status: "success", customer: { name: c.name, phone: c.phone, email: c.email, address: c.address } });
});

app.post("/api/products/restore", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const prod = req.body?.product;
  if (!prod || !prod.id) return res.status(400).json({ error: "Invalid product snapshot." });
  const products = getProducts().filter(p => p.id !== prod.id);
  products.push(prod);
  writeJson(PRODUCTS_FILE, products);
  res.json({ status: "success", product: prod });
});

app.post("/api/orders/restore", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const ord = req.body?.order;
  if (!ord || !ord.orderRef) return res.status(400).json({ error: "Invalid order snapshot." });
  const orders = readJson(ORDERS_FILE, []).filter(o => o.orderRef !== ord.orderRef);
  orders.unshift(ord);
  writeJson(ORDERS_FILE, orders);
  res.json({ status: "success", order: ord });
});

app.get("/api/customers/orders", async (req, res) => {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : (req.query.token || "");
  const phone = verifyCustomerToken(token);
  if (!phone) return res.status(401).json({ error: "Unauthorized" });
  const allOrders = readJson(ORDERS_FILE, []);
  const s = getSettings();
  let changed = false;
  const custOrders = allOrders.filter(o => String(o.phone || "").trim() === phone);
  await Promise.allSettled(custOrders.map(async (o) => {
    const ds = String(o.deliveryStatus || "").toUpperCase();
    if (ds === "DELIVERED" || ds === "CANCELLED") return;
    if (!o.courier || !o.courier.provider || !o.courier.trackingCode) return;
    try {
      const tr = await trackParcel(s, {
        provider: o.courier.provider,
        trackingCode: o.courier.trackingCode,
        consignmentId: o.courier.consignmentId
      });
      if (tr && tr.status) {
        o.courier.status = tr.status;
        if (isDeliveredStatus(tr.status)) o.deliveryStatus = "DELIVERED";
        else if (isCancelledOrReturnedStatus(tr.status)) o.deliveryStatus = "CANCELLED";
        changed = true;
      }
    } catch {}
  }));
  if (changed) writeJson(ORDERS_FILE, allOrders);
  res.json({ orders: custOrders });
});

// Abandoned Carts & Follow-up Reminders
app.post("/api/abandoned-carts", (req, res) => {
  try {
    const { cartSessionId, name, phone, email, itemsSummary, items, subtotal } = req.body || {};
    const sid = String(cartSessionId || "").trim();
    const ph = String(phone || "").trim();
    if (!sid && !ph) return res.json({ ok: false });
    let list = readJson(ABANDONED_FILE, []);
    if (!Array.isArray(items) || items.length === 0) {
      return res.json({ ok: true, kept: true });
    }
    const idx = list.findIndex(x => (sid && x.cartSessionId === sid) || (ph && x.phone === ph));
    const rec = {
      id: idx !== -1 ? list[idx].id : ("CART-" + Date.now().toString(36).toUpperCase()),
      cartSessionId: sid,
      name: String(name || (idx !== -1 ? list[idx].name : "") || "Guest Visitor").trim(),
      phone: ph || (idx !== -1 ? list[idx].phone : ""),
      email: String(email || (idx !== -1 ? list[idx].email : "")).trim(),
      itemsSummary: String(itemsSummary || "").trim(),
      items,
      subtotal: Number(subtotal) || 0,
      updatedAt: new Date().toISOString()
    };
    if (idx !== -1) list[idx] = rec;
    else list.unshift(rec);
    if (list.length > 200) list = list.slice(0, 200);
    writeJson(ABANDONED_FILE, list);
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

app.get("/api/abandoned-carts", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  res.json(readJson(ABANDONED_FILE, []));
});

app.delete("/api/abandoned-carts/:id", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const list = readJson(ABANDONED_FILE, []).filter(x => x.id !== req.params.id);
  writeJson(ABANDONED_FILE, list);
  res.json({ status: "success" });
});

app.post("/api/followups/send-email", async (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const s = getSettings();
  const resendKey = String(s.RESEND_API_KEY || "").trim();
  const fromEmail = String(s.FOLLOWUP_EMAIL || "").trim();
  if (!resendKey) return res.status(400).json({ fallbackMailto: true, error: "No Resend API Key configured." });
  const recipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
  if (!recipients.length) return res.status(400).json({ error: "No recipients." });

  let sent = 0, failed = 0, lastErr = "";
  const sender = fromEmail ? `Aureva Skincare <${fromEmail}>` : "Aureva Skincare <onboarding@resend.dev>";
  for (const r of recipients) {
    if (!r.email) { failed++; continue; }
    try {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: sender,
          reply_to: fromEmail || undefined,
          to: [r.email],
          subject: r.subject || "Aureva Skincare Update",
          text: r.body || ""
        })
      });
      if (resp.ok) { sent++; if (r.orderRef) logOrderFollowup(r.orderRef, "Email"); }
      else {
        failed++;
        const j = await resp.json().catch(() => ({}));
        lastErr = j?.message || `HTTP ${resp.status}`;
      }
    } catch (e) {
      failed++;
      lastErr = e.message;
    }
  }
  res.json({ status: "success", sent, failed, lastErr });
});

function normalizeWaPhone(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.startsWith("01") && digits.length === 11) digits = "88" + digits;
  return digits;
}

function logOrderFollowup(orderRef, channel) {
  if (!orderRef) return;
  const orders = readJson(ORDERS_FILE, []);
  const idx = orders.findIndex(o => o.orderRef === orderRef);
  if (idx === -1) return;
  orders[idx].remindedAt = new Date().toISOString();
  orders[idx].followupCount = (Number(orders[idx].followupCount) || 0) + 1;
  if (!Array.isArray(orders[idx].followupLogs)) orders[idx].followupLogs = [];
  orders[idx].followupLogs.push({ channel: channel || "Manual", at: orders[idx].remindedAt });
  writeJson(ORDERS_FILE, orders);
}

app.post("/api/followups/send-whatsapp", async (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const s = getSettings();
  const phoneId = String(s.WHATSAPP_PHONE_ID || "").trim();
  const token = String(s.WHATSAPP_TOKEN || "").trim();
  const webhookUrl = String(s.WHATSAPP_WEBHOOK_URL || "").trim();
  if (!webhookUrl && (!phoneId || !token)) {
    return res.status(400).json({ fallbackWa: true, error: "WhatsApp API / Webhook not configured in Sender Setup." });
  }
  const recipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
  if (!recipients.length) return res.status(400).json({ error: "No recipients." });

  let sent = 0, failed = 0, lastErr = "";
  for (const r of recipients) {
    const to = normalizeWaPhone(r.phone);
    if (!to) { failed++; continue; }
    try {
      let resp;
      if (webhookUrl) {
        resp = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ to, phone: to, message: r.body || "", name: r.name || "" })
        });
      } else {
        resp = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: r.body || "" } })
        });
      }
      if (resp.ok) {
        sent++;
        if (r.orderRef) logOrderFollowup(r.orderRef, "WhatsApp");
      } else {
        failed++;
        const j = await resp.json().catch(() => ({}));
        lastErr = j?.error?.message || `HTTP ${resp.status}`;
      }
    } catch (e) {
      failed++;
      lastErr = e.message;
    }
  }
  res.json({ status: "success", sent, failed, lastErr });
});

app.post("/api/orders/:orderRef/reminded", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const orders = readJson(ORDERS_FILE, []);
  const idx = orders.findIndex(o => o.orderRef === req.params.orderRef);
  if (idx === -1) return res.status(404).json({ error: "Order not found" });
  const ch = String(req.body?.channel || "Manual");
  orders[idx].remindedAt = new Date().toISOString();
  orders[idx].followupCount = (Number(orders[idx].followupCount) || 0) + 1;
  if (!Array.isArray(orders[idx].followupLogs)) orders[idx].followupLogs = [];
  orders[idx].followupLogs.push({ channel: ch, at: orders[idx].remindedAt });
  writeJson(ORDERS_FILE, orders);
  res.json({ status: "success", remindedAt: orders[idx].remindedAt, followupCount: orders[idx].followupCount });
});

// Bulk Courier Booking
app.post("/api/courier/book-bulk", async (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const { orderRefs, provider } = req.body || {};
  const refs = Array.isArray(orderRefs) ? orderRefs : [];
  let bookedCount = 0;
  let failedCount = 0;
  const results = [];
  for (const ref of refs) {
    const r = await autoBookOrder(ref, provider);
    if (r.booked) bookedCount++;
    else failedCount++;
    results.push({ orderRef: ref, ...r });
  }
  res.json({ status: "success", bookedCount, failedCount, results });
});

function isOrderDelivered(o) {
  if (!o) return false;
  if (String(o.deliveryStatus || "").toUpperCase() === "DELIVERED") return true;
  const st = String(o.courier?.liveStatus || o.courier?.status || "").toLowerCase();
  return st.includes("delivered") && !st.includes("partial") && !st.includes("cancel") && !st.includes("return") && !st.includes("un") && !st.includes("not");
}

app.post("/api/orders/:orderRef/delivery-status", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const orders = readJson(ORDERS_FILE, []);
  const idx = orders.findIndex(o => o.orderRef === req.params.orderRef);
  if (idx === -1) return res.status(404).json({ error: "Order not found" });
  const nextStatus = String(req.body?.deliveryStatus || "DELIVERED").toUpperCase();
  orders[idx].deliveryStatus = nextStatus;
  if (nextStatus === "DELIVERED" && !orders[idx].deliveredAt) orders[idx].deliveredAt = new Date().toISOString();
  if (orders[idx].courier) orders[idx].courier.status = nextStatus === "DELIVERED" ? "delivered" : nextStatus.toLowerCase();
  if ((nextStatus === "CANCELLED" || nextStatus === "RETURNED") && !orders[idx].stockRestored && Array.isArray(orders[idx].items)) {
    const prods = getProducts();
    let changed = false;
    orders[idx].items.forEach(it => {
      const prod = prods.find(p => p.id === it.id);
      const qty = Math.max(1, Number(it.qty) || 1);
      if (prod) {
        const prevStock = Number(prod.stock) || 0;
        prod.stock = prevStock + qty;
        changed = true;
        appendInventoryLog({
          productId: prod.id,
          sku: prod.sku || "",
          productName: `${prod.brand ? prod.brand + " " : ""}${prod.name || ""}${prod.size ? " (" + prod.size + ")" : ""}`.trim(),
          type: "RETURN",
          delta: qty,
          previousStock: prevStock,
          newStock: prod.stock,
          note: `Restored (${nextStatus}) - Order ${orders[idx].orderRef}`
        });
      }
    });
    if (changed) writeJson(PRODUCTS_FILE, prods);
    orders[idx].stockRestored = true;
  }
  writeJson(ORDERS_FILE, orders);
  res.json({ status: "success", order: orders[idx] });
});

app.post("/api/reports/sync-deliveries", async (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const orders = readJson(ORDERS_FILE, []);
  const settings = getSettings();
  let checked = 0;
  let newlyDelivered = 0;
  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    if (!o.courier || !o.courier.trackingCode) continue;
    if (String(o.deliveryStatus || "").toUpperCase() === "DELIVERED") continue;
    checked++;
    const live = await trackParcel(o, settings);
    if (live) {
      orders[i].courier.liveStatus = String(live);
      orders[i].courier.status = String(live);
      if (isOrderDelivered(orders[i])) {
        orders[i].deliveryStatus = "DELIVERED";
        newlyDelivered++;
      } else if (/cancel|return/i.test(String(live))) {
        orders[i].deliveryStatus = "CANCELLED";
      }
    }
  }
  if (checked > 0) writeJson(ORDERS_FILE, orders);
  res.json({ status: "success", checked, newlyDelivered });
});

// Daily/Monthly Sales, Profit & Loss & Low-Stock Reports (Successful Deliveries Only)
app.get("/api/reports/summary", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const orders = readJson(ORDERS_FILE, []);
  const products = getProducts();
  const costLookup = {};
  products.forEach(p => { costLookup[p.id] = Number(p.costPrice) || 0; });

  const toDhakaDate = (iso) => {
    const d = new Date(new Date(iso || Date.now()).getTime() + 6 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  };
  const todayStr = toDhakaDate(new Date().toISOString());
  const monthStr = todayStr.slice(0, 7);

  let todaySales = 0, todayOrders = 0, todayProfit = 0;
  let monthSales = 0, monthOrders = 0, monthProfit = 0;
  let totalSales = 0, totalCost = 0, deliveredCount = 0;
  let pendingOrders = 0, pendingSales = 0;
  let cancelledCount = 0, cancelledSales = 0;
  const dailyMap = {};
  const monthlyMap = {};
  const deliveredOrders = [];
  const cancelledOrders = [];
  const topProdMap = {};

  orders.forEach(o => {
    const rev = Number(o.total) || 0;
    const isCanc = String(o.deliveryStatus || "").toUpperCase() === "CANCELLED" || /cancel|return/i.test(String(o.courier?.liveStatus || o.courier?.status || ""));
    if (!isOrderDelivered(o)) {
      if (isCanc) {
        cancelledCount++;
        cancelledSales += rev;
        cancelledOrders.push({
          orderRef: o.orderRef,
          date: toDhakaDate(o.createdAt),
          name: o.name,
          phone: o.phone,
          courier: o.courier?.provider || o.paymentMethod,
          trackingCode: o.courier?.trackingCode || "-",
          status: o.courier?.liveStatus || o.courier?.status || "CANCELLED",
          sales: rev
        });
      } else {
        pendingOrders++;
        pendingSales += rev;
      }
      return;
    }

    deliveredCount++;
    const ordCost = Array.isArray(o.items)
      ? o.items.reduce((s, it) => s + (Number(it.lineCost) || ((costLookup[it.id] || 0) * (Number(it.qty) || 1))), 0)
      : 0;
    const ordProfit = rev - ordCost;
    const dKey = toDhakaDate(o.createdAt);
    const mKey = dKey.slice(0, 7);

    totalSales += rev;
    totalCost += ordCost;
    if (dKey === todayStr) { todaySales += rev; todayOrders++; todayProfit += ordProfit; }
    if (mKey === monthStr) { monthSales += rev; monthOrders++; monthProfit += ordProfit; }

    dailyMap[dKey] = dailyMap[dKey] || { period: dKey, orders: 0, sales: 0, cost: 0, profit: 0 };
    dailyMap[dKey].orders++; dailyMap[dKey].sales += rev; dailyMap[dKey].cost += ordCost; dailyMap[dKey].profit += ordProfit;

    monthlyMap[mKey] = monthlyMap[mKey] || { period: mKey, orders: 0, sales: 0, cost: 0, profit: 0 };
    monthlyMap[mKey].orders++; monthlyMap[mKey].sales += rev; monthlyMap[mKey].cost += ordCost; monthlyMap[mKey].profit += ordProfit;

    if (Array.isArray(o.items)) {
      o.items.forEach(it => {
        const key = it.id || it.name || "Unknown";
        if (!topProdMap[key]) topProdMap[key] = { id: it.id || "", name: it.name || key, qty: 0, revenue: 0 };
        topProdMap[key].qty += Number(it.qty) || 1;
        topProdMap[key].revenue += Number(it.lineTotal) || ((Number(it.price) || 0) * (Number(it.qty) || 1));
      });
    }
    deliveredOrders.push({
      orderRef: o.orderRef,
      date: dKey,
      name: o.name,
      phone: o.phone,
      courier: o.courier?.provider || o.paymentMethod,
      trackingCode: o.courier?.trackingCode || "-",
      sales: rev,
      cost: ordCost,
      profit: ordProfit
    });
  });

  const lowStock = products.filter(p => Number(p.stock) <= 2).sort((a, b) => Number(a.stock) - Number(b.stock));
  const daily = Object.values(dailyMap).sort((a, b) => b.period.localeCompare(a.period)).slice(0, 30);
  const monthly = Object.values(monthlyMap).sort((a, b) => b.period.localeCompare(a.period)).slice(0, 12);

  res.json({
    today: { orders: todayOrders, sales: todaySales, profit: todayProfit },
    month: { orders: monthOrders, sales: monthSales, profit: monthProfit },
    overall: { orders: deliveredCount, sales: totalSales, cost: totalCost, profit: totalSales - totalCost },
    pending: { orders: pendingOrders, sales: pendingSales },
    cancelled: { orders: cancelledCount, sales: cancelledSales },
    deliveredOrders,
    cancelledOrders,
    topProducts: Object.values(topProdMap).sort((a, b) => b.qty - a.qty).slice(0, 10),
    lowStock,
    daily,
    monthly
  });
});

// Cash on Delivery Order + Auto Courier Booking
app.post("/api/orders/cod", async (req, res) => {
  const { orderRef, name, phone, email, address, items, itemsSummary, subtotal, deliveryCharge, couponCode, discount, total, utmSource, utmMedium, utmCampaign, utmContent, sourceLabel } = req.body || {};
  if (!name || !phone || !address || !total) {
    return res.status(400).json({ status: "error", message: "Missing required order fields." });
  }

  const finalRef = orderRef || "ORD-" + Math.floor(1000 + Math.random() * 9000);
  const enrichedItems = enrichOrderItems(items, finalRef);
  const orders = readJson(ORDERS_FILE, []);
  const record = {
    orderRef: finalRef,
    paymentMethod: "COD",
    paymentStatus: "PENDING_COD",
    name,
    phone,
    email: email || "",
    address,
    items: enrichedItems,
    itemsSummary: itemsSummary || "",
    subtotal: Number(subtotal) || 0,
    deliveryCharge: Number(deliveryCharge) || 0,
    couponCode: couponCode || "",
    discount: Number(discount) || 0,
    total: Number(total) || 0,
    utmSource: String(utmSource || "").trim(),
    utmMedium: String(utmMedium || "").trim(),
    utmCampaign: String(utmCampaign || "").trim(),
    utmContent: String(utmContent || "").trim(),
    sourceLabel: String(sourceLabel || "").trim(),
    createdAt: new Date().toISOString()
  };
  orders.unshift(record);
  writeJson(ORDERS_FILE, orders);
  try {
    const sid = String(req.body?.cartSessionId || "").trim();
    const ph = String(phone || "").trim();
    const ab = readJson(ABANDONED_FILE, []).filter(x => (sid ? x.cartSessionId !== sid : true) && (ph ? x.phone !== ph : true));
    writeJson(ABANDONED_FILE, ab);
  } catch {}
  sendFbCapiEvent("Purchase", { orderRef: record.orderRef, total: record.total, phone, email, items: enrichedItems });

  const s = getSettings();
  let courierResult = null;
  if (String(s.COURIER_AUTO_BOOK).toLowerCase() === "true") {
    courierResult = await autoBookOrder(record.orderRef);
  }

  res.json({
    status: "success",
    orderRef: record.orderRef,
    courierProvider: courierResult?.courier?.provider || null,
    trackingCode: courierResult?.courier?.trackingCode || null,
    consignmentId: courierResult?.courier?.consignmentId || null
  });
});

// Initiate SSLCommerz Online Payment (Cards, bKash, Nagad, Rocket, Upay)
app.post("/api/pay/sslcommerz", async (req, res) => {
  try {
    const s = getSettings();
    const { initUrl } = getSslUrls(s);
    if (!s.SSLCOMMERZ_STORE_ID || !s.SSLCOMMERZ_STORE_PASSWD || s.SSLCOMMERZ_STORE_ID === "your_store_id") {
      return res.status(500).json({
        status: "error",
        message: "SSLCommerz Store ID and Password are not configured in Control Panel yet."
      });
    }

    const { orderRef, name, phone, email, address, items, itemsSummary, total } = req.body || {};
    const numericTotal = Number(total) || 0;
    if (!name || !phone || !address || numericTotal <= 0) {
      return res.status(400).json({ status: "error", message: "Invalid order details or total." });
    }

    const tranId = `AUR-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const safeOrderRef = orderRef || "ORD-" + Math.floor(1000 + Math.random() * 9000);

    const payload = new URLSearchParams({
      store_id: s.SSLCOMMERZ_STORE_ID,
      store_passwd: s.SSLCOMMERZ_STORE_PASSWD,
      total_amount: numericTotal.toFixed(2),
      currency: "BDT",
      tran_id: tranId,
      success_url: `${BASE_URL}/api/sslcommerz/success`,
      fail_url: `${BASE_URL}/api/sslcommerz/fail`,
      cancel_url: `${BASE_URL}/api/sslcommerz/cancel`,
      ipn_url: `${BASE_URL}/api/sslcommerz/ipn`,
      shipping_method: "Courier",
      product_name: (itemsSummary || "Aureva Skincare Order").slice(0, 250),
      product_category: "Skincare",
      product_profile: "physical-goods",
      cus_name: name,
      cus_email: email || "customer@aureva-skincare.com",
      cus_add1: address,
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: phone,
      ship_name: name,
      ship_add1: address,
      ship_city: "Dhaka",
      ship_country: "Bangladesh",
      value_a: safeOrderRef
    });

    const sslRes = await fetch(initUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: payload.toString()
    });
    const sslData = await sslRes.json();

    if (sslData.status !== "SUCCESS" || !sslData.GatewayPageURL) {
      return res.status(502).json({
        status: "error",
        message: sslData.failedreason || "Failed to initiate SSLCommerz payment session."
      });
    }

    const orders = readJson(ORDERS_FILE, []);
    orders.unshift({
      orderRef: safeOrderRef,
      tranId,
      paymentMethod: "SSLCOMMERZ",
      paymentStatus: "INITIATED",
      name,
      phone,
      email: email || "",
      address,
      items: Array.isArray(items) ? items : [],
      itemsSummary: itemsSummary || "",
      total: numericTotal,
      utmSource: String(req.body?.utmSource || "").trim(),
      utmMedium: String(req.body?.utmMedium || "").trim(),
      utmCampaign: String(req.body?.utmCampaign || "").trim(),
      utmContent: String(req.body?.utmContent || "").trim(),
      sourceLabel: String(req.body?.sourceLabel || "").trim(),
      createdAt: new Date().toISOString()
    });
    writeJson(ORDERS_FILE, orders);

    res.json({
      status: "success",
      gatewayUrl: sslData.GatewayPageURL,
      tranId,
      orderRef: safeOrderRef
    });
  } catch (err) {
    console.error("SSLCommerz init error:", err);
    res.status(500).json({ status: "error", message: "Payment server error." });
  }
});

// Helper: Validate transaction with SSLCommerz Order Validation API & Auto Book Courier
async function validateAndCompleteOrder(valId, tranId) {
  if (!valId || !tranId) return { valid: false, reason: "Missing val_id or tran_id" };

  const orders = readJson(ORDERS_FILE, []);
  const idx = orders.findIndex(o => o.tranId === tranId);
  if (idx === -1) return { valid: false, reason: "Order not found" };

  if (orders[idx].paymentStatus === "PAID") {
    return {
      valid: true,
      orderRef: orders[idx].orderRef,
      trackingCode: orders[idx].courier?.trackingCode || ""
    };
  }

  const s = getSettings();
  const { validateUrl } = getSslUrls(s);
  const url = `${validateUrl}?val_id=${encodeURIComponent(valId)}&store_id=${encodeURIComponent(s.SSLCOMMERZ_STORE_ID)}&store_passwd=${encodeURIComponent(s.SSLCOMMERZ_STORE_PASSWD)}&format=json`;
  const valRes = await fetch(url);
  const valData = await valRes.json();

  const isStatusOk = valData.status === "VALID" || valData.status === "VALIDATED";
  const amountMatches = Math.abs(Number(valData.amount) - Number(orders[idx].total)) < 0.01;
  const currencyMatches = valData.currency === "BDT";

  if (isStatusOk && amountMatches && currencyMatches) {
    orders[idx].paymentStatus = "PAID";
    orders[idx].valId = valId;
    orders[idx].cardType = valData.card_type || "";
    orders[idx].storeAmount = Number(valData.store_amount) || 0;
    orders[idx].paidAt = new Date().toISOString();
    writeJson(ORDERS_FILE, orders);

    let trackingCode = "";
    if (String(s.COURIER_AUTO_BOOK).toLowerCase() === "true") {
      const courierRes = await autoBookOrder(orders[idx].orderRef);
      trackingCode = courierRes?.courier?.trackingCode || "";
    }

    return { valid: true, orderRef: orders[idx].orderRef, trackingCode };
  }

  orders[idx].paymentStatus = "VALIDATION_FAILED";
  writeJson(ORDERS_FILE, orders);
  return { valid: false, reason: "Validation mismatch" };
}

// SSLCommerz Callbacks
app.post("/api/sslcommerz/success", async (req, res) => {
  try {
    const { val_id, tran_id } = req.body || {};
    const result = await validateAndCompleteOrder(val_id, tran_id);
    if (result.valid) {
      const trackingParam = result.trackingCode ? `&tracking=${encodeURIComponent(result.trackingCode)}` : "";
      return res.redirect(`/?payment=success&tran_id=${encodeURIComponent(tran_id)}&orderRef=${encodeURIComponent(result.orderRef)}${trackingParam}`);
    }
    return res.redirect(`/?payment=failed&tran_id=${encodeURIComponent(tran_id || "")}`);
  } catch (err) {
    console.error("Success callback error:", err);
    return res.redirect("/?payment=failed");
  }
});

app.post("/api/sslcommerz/fail", (req, res) => {
  const { tran_id } = req.body || {};
  if (tran_id) {
    const orders = readJson(ORDERS_FILE, []);
    const idx = orders.findIndex(o => o.tranId === tran_id);
    if (idx !== -1 && orders[idx].paymentStatus !== "PAID") {
      orders[idx].paymentStatus = "FAILED";
      writeJson(ORDERS_FILE, orders);
    }
  }
  res.redirect(`/?payment=failed&tran_id=${encodeURIComponent(tran_id || "")}`);
});

app.post("/api/sslcommerz/cancel", (req, res) => {
  const { tran_id } = req.body || {};
  if (tran_id) {
    const orders = readJson(ORDERS_FILE, []);
    const idx = orders.findIndex(o => o.tranId === tran_id);
    if (idx !== -1 && orders[idx].paymentStatus !== "PAID") {
      orders[idx].paymentStatus = "CANCELLED";
      writeJson(ORDERS_FILE, orders);
    }
  }
  res.redirect(`/?payment=cancelled&tran_id=${encodeURIComponent(tran_id || "")}`);
});

app.post("/api/sslcommerz/ipn", async (req, res) => {
  try {
    const { val_id, tran_id, status } = req.body || {};
    if (status === "VALID" && val_id && tran_id) {
      await validateAndCompleteOrder(val_id, tran_id);
    }
    res.status(200).send("IPN Received");
  } catch (err) {
    console.error("IPN error:", err);
    res.status(500).send("IPN Error");
  }
});

// Track Courier Delivery Status by Order Ref
app.get("/api/courier/track/:orderRef", async (req, res) => {
  const { orderRef } = req.params;
  const orders = readJson(ORDERS_FILE, []);
  const order = orders.find(o => o.orderRef === orderRef);
  if (!order) return res.status(404).json({ error: "Order not found" });

  const liveDeliveryStatus = await trackParcel(order, getSettings());
  res.json({
    orderRef: order.orderRef,
    paymentStatus: order.paymentStatus,
    courier: order.courier || null,
    liveDeliveryStatus
  });
});

// Manual Courier Booking / Provider Override (Admin Protected)
app.post("/api/courier/book/:orderRef", async (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });

  const preferredProvider = req.query.provider || req.body?.provider;
  const result = await autoBookOrder(req.params.orderRef, preferredProvider);
  res.json(result);
});

// Consultation Form
app.post("/api/consultations", (req, res) => {
  const { name, phone, notes } = req.body || {};
  if (!name || !phone || !notes) {
    return res.status(400).json({ status: "error", message: "Missing consultation fields." });
  }
  const list = readJson(CONSULTATIONS_FILE, []);
  list.unshift({
    name,
    phone,
    notes,
    createdAt: new Date().toISOString()
  });
  writeJson(CONSULTATIONS_FILE, list);
  res.json({ status: "success" });
});

// Protected Control Panel Endpoints
app.get("/api/orders", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  res.json(readJson(ORDERS_FILE, []));
});

app.get("/api/consultations", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  res.json(readJson(CONSULTATIONS_FILE, []));
});

app.get("/api/settings", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  res.json(getSettings());
});

app.post("/api/settings", (req, res) => {
  const key = req.query.key || req.headers["x-admin-key"];
  if (key !== (getSettings().ADMIN_KEY || ADMIN_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const current = readJson(SETTINGS_FILE, {});
  const updated = { ...current, ...(req.body || {}) };
  writeJson(SETTINGS_FILE, updated);
  res.json({ status: "success", settings: getSettings() });
});

function startKeepAlive() {
  const target = (process.env.RENDER_EXTERNAL_URL || process.env.KEEP_ALIVE_URL || (String(BASE_URL || "").startsWith("https://") ? BASE_URL : "")).replace(/\/+$/, "");
  if (!target) return;
  const healthUrl = `${target}/api/health`;
  const client = healthUrl.startsWith("https://") ? require("https") : require("http");
  const ping = () => {
    try {
      const req = client.get(healthUrl, (res) => { res.resume(); });
      req.on("error", () => {});
      req.setTimeout(10000, () => req.destroy());
    } catch {}
  };
  setInterval(ping, 10 * 60 * 1000);
  console.log(`Keep-alive active: pinging ${healthUrl} every 10 minutes`);
}

initUpstashSync().finally(() => {
  app.listen(PORT, () => {
    const s = getSettings();
    console.log(`Aureva Store running on ${BASE_URL} | Control Panel: ${BASE_URL}/admin | PermanentDB: ${hasUpstash() ? "ON" : "OFF"} | Couriers:`, getConfiguredCouriers(s));
    startKeepAlive();
  });
});
