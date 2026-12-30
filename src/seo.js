// The pages as search engines and link previews first see them. app.js replaces the content once it loads.
const fs = require("fs");
const path = require("path");
const db = require("./db");
const { ROOT, appBaseUrl } = require("./config");
const { listPlaces, placeDetails } = require("./places");
const { listSponsors } = require("./sponsors");
const faq = require("./faq");
const { escapeHtml: esc } = require("./util");

const TEMPLATE = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
const TYPES = { playstation: "مركز بلايستيشن", cafe: "كافيه" }; // same labels as common.js
const HOME = {
  title: "Pausa | احجز روم بلايستيشن",
  description: "اعرف أسعار ومواعيد مراكز البلايستيشن والكافيهات واحجز ميعادك."
};

const where = p => [p.area, p.governorate].filter(Boolean).join("، ");
const summary = p => `${TYPES[p.type]}${where(p) ? ` في ${where(p)}` : ""}`;
const cheapest = p => p.rooms.length ? Math.min(...p.rooms.map(r => r.hourly_price)) : null;
const priceText = p => cheapest(p) === null ? "" : `الساعة من ${cheapest(p)} جنيه`;

function html({ title, description, url, body = "", data, index = true }) {
  const address = appBaseUrl + url, image = `${appBaseUrl}/icon-512.png`;
  const head = index ? `<link rel="canonical" href="${esc(address)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Pausa">
  <meta property="og:locale" content="ar_EG">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(address)}">
  <meta property="og:image" content="${esc(image)}">` : `<meta name="robots" content="noindex">`;
  // Escaping "<" keeps text written by owners from closing the script tag.
  const json = data ? `\n  <script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>` : "";
  // Functions, because "$" in a replacement string has a special meaning.
  return TEMPLATE
    .replace(/<title>.*?<\/title>/, () => `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${esc(description)}">\n  ${head}${json}`)
    .replace('<div id="view"></div>', () => `<div id="view">${body}</div>`);
}

function home() {
  const places = listPlaces(), sponsors = listSponsors();
  return html({
    ...HOME, url: "/",
    data: [{ "@context": "https://schema.org", "@type": "WebSite", name: "Pausa", alternateName: "باوزا", url: `${appBaseUrl}/`, inLanguage: "ar" },
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(f => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) }],
    body: `<section class="lead stack"><h1>احجز الروم <span>قبل ما تنزل</span></h1><p class="muted">شوف أسعار ومواعيد مراكز البلايستيشن والكافيهات، واعرف الروم فيها إيه، واحجزها من موبايلك.</p></section>
    <div class="grid">${places.map(p => `<a class="panel card" href="/place/${p.id}"><h3>${esc(p.name)}</h3><p class="muted small">${esc(summary(p))}</p><p>${priceText(p)}</p></a>`).join("")}</div>${sponsors.length ? `<h2>رعاة Pausa</h2><p>${sponsors.map(s => esc(s.name)).join("، ")}</p>` : ""}<h2>أسئلة بتتسأل كتير</h2>${faq.map(f => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("")}`
  });
}

function sponsors() {
  return html({
    title: "الرعاة | Pausa", description: "رعاة Pausa، منصة حجز مراكز البلايستيشن والكافيهات، وإزاي تبقى راعي.", url: "/sponsors",
    body: `<section class="lead"><h1>رعاة Pausa</h1></section>${listSponsors().map(s => `<p>${esc(s.name)}</p>`).join("")}`
  });
}

function jobs() {
  return html({
    title: "اشتغل معانا | Pausa", description: "قدّم على شغل مع Pausa، منصة حجز مراكز البلايستيشن والكافيهات.", url: "/jobs",
    body: `<section class="lead"><h1>اشتغل مع Pausa</h1></section>`
  });
}

function tournaments() {
  return html({
    title: "البطولات | Pausa", description: "بطولات البلايستيشن الجاية في المراكز والكافيهات، واشترك فيها من Pausa.", url: "/tournaments",
    body: `<section class="lead"><h1>البطولات الجاية</h1></section>`
  });
}

/** null when the place doesn't exist or isn't listed. */
function place(id) {
  const p = placeDetails(id);
  if (!p) return null;
  const url = `/place/${p.id}`, address = [p.address, p.area, p.governorate].filter(Boolean).join("، ");
  const description = [summary(p), priceText(p), p.description].filter(Boolean).join(". ").slice(0, 300);
  return html({
    title: `${p.name}، ${summary(p)} | Pausa`, description, url,
    data: {
      "@context": "https://schema.org", "@type": p.type === "cafe" ? "CafeOrCoffeeShop" : "EntertainmentBusiness", name: p.name, url: appBaseUrl + url,
      description: p.description || undefined, telephone: p.phone || undefined, image: [p.logo, ...p.photos.map(x => x.url)].filter(Boolean).map(x => appBaseUrl + x),
      hasMap: p.maps_url || undefined, sameAs: p.social_url || undefined,
      address: { "@type": "PostalAddress", streetAddress: p.address || undefined, addressLocality: p.area || undefined, addressRegion: p.governorate || undefined, addressCountry: "EG" }
    },
    body: `<div class="stack"><h1>${esc(p.name)}</h1><p>${esc(summary(p))}</p>${p.description ? `<p>${esc(p.description)}</p>` : ""}${address ? `<p>${esc(address)}</p>` : ""}
    <h2>الرومات</h2><div class="lines">${p.rooms.map(r => `<p>${esc(r.name)}: ${r.hourly_price} جنيه للساعة${r.multi_price === null ? "" : `، والمالتي ${r.multi_price} جنيه`}</p>`).join("")}</div></div>`
  });
}

const missing = () => html({ title: "المكان غير موجود | Pausa", description: HOME.description, url: "/", index: false, body: `<div class="empty"><p>المكان غير موجود.</p><p><a href="/">كل الأماكن</a></p></div>` });
const personal = () => html({ ...HOME, url: "/", index: false });

// /api stays open: Google loads places through it when it renders a page. /admin says noindex itself, which only works if it can be read.
const robots = () => `User-agent: *\nAllow: /\n\nSitemap: ${appBaseUrl}/sitemap.xml\n`;
function sitemap() {
  const ids = db.prepare("SELECT p.id FROM places p JOIN business_applications b ON b.place_id=p.id AND b.status='approved' WHERE p.suspended=0 ORDER BY p.id").all();
  const urls = ["/", "/tournaments", "/sponsors", "/jobs", ...ids.map(p => `/place/${p.id}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(appBaseUrl + u)}</loc></url>`).join("\n")}\n</urlset>\n`;
}

module.exports = { home, tournaments, sponsors, jobs, place, missing, personal, robots, sitemap };
