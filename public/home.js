/* The home page around the list of places: the floor plan, the filters by what a room has, and what follows the list. */
/** What a room can have, as in src/places.js. */
const FEATURES = { private: "روم خاصة", ac: "تكييف", screen: "شاشة كبيرة", netflix: "Netflix", bein: "beIN" };
const featuresOf = room => String(room.features || "").split(",").filter(key => FEATURES[key]);
const featureText = room => featuresOf(room).map(key => `<bdi>${FEATURES[key]}</bdi>`).join("، ");
const freeText = n => n === 0 ? "كله مشغول دلوقتي" : n === 1 ? "روم فاضية دلوقتي" : n === 2 ? "رومين فاضيين دلوقتي" : `${n} ${n < 11 ? "رومات" : "روم"} فاضية دلوقتي`;

/* Everything in the drawing is seen from above, like the cup in the logo. */
const sofa = (x, y, w, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn})" class="seat"><rect x="${-w / 2}" y="-15" width="${w}" height="32" rx="9"/><path d="M${-w / 2 + 11} -6h${w - 22}M0 -6v22"/></g>`;
const cup = (x, y, r) => `<g transform="translate(${x} ${y})" class="cup"><path d="M${r * .75} ${-r * .6}l${r * .55} ${-r * .45}"/><circle r="${r}"/><circle r="${r * .62}"/><path class="pause" d="M${-r * .18} ${-r * .24}v${r * .48}M${r * .18} ${-r * .24}v${r * .48}"/></g>`;
const pad = (x, y, turn) => `<path class="pad" transform="translate(${x} ${y}) rotate(${turn})" d="M-9 -6h18c5 0 8 13 4 14s-5-5-8-5h-10c-3 0-4 6-8 5s-1-14 4-14z"/>`;
/** A screen on the top wall and the light it throws. */
const screenLight = (x, y, w, depth, hue) => `<path class="light" fill="url(#light-${hue})" d="M${x - w / 2} ${y}h${w}l${w * .35} ${depth}h${-w * 1.7}z"/><rect class="tv" x="${x - w / 2}" y="${y - 4}" width="${w}" height="6" rx="3" fill="var(--${hue})"/>`;
const lights = ["amber", "pink", "violet"].map(c => `<linearGradient id="light-${c}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--${c})" stop-opacity=".55"/><stop offset="1" stop-color="var(--${c})" stop-opacity="0"/></linearGradient>`).join("");
const desk = (x, hue) => `${screenLight(x, 44, 40, 60, hue)}<rect class="seat" x="${x - 26}" y="52" width="52" height="16" rx="4"/><circle class="seat" cx="${x}" cy="92" r="13"/>`;
const floorPlan = () => `<svg class="plan" viewBox="0 0 560 420" aria-hidden="true"><defs>${lights}</defs>
  <g class="lit" style="--i:0">${screenLight(130, 30, 96, 130, "amber")}${sofa(130, 142, 118, 180)}${pad(104, 104, -14)}${pad(150, 100, 18)}</g>
  <g class="lit" style="--i:1">${desk(318, "violet")}${desk(400, "violet")}${desk(482, "violet")}<g transform="translate(0 -10)">${[318, 400, 482].map(x => `<rect class="seat" x="${x - 26}" y="138" width="52" height="16" rx="4"/><circle class="seat" cx="${x}" cy="172" r="13"/>`).join("")}</g></g>
  <g class="lit" style="--i:2">${screenLight(170, 252, 150, 130, "pink")}${sofa(112, 362, 92, 180)}${sofa(228, 362, 92, 180)}${pad(170, 330, 6)}</g>
  <g class="lit" style="--i:3">${cup(440, 312, 38)}${sofa(440, 376, 80, 180)}${sofa(368, 312, 70, 90)}${sofa(512, 312, 70, -90)}</g>
  <path class="walls" d="M96 196H22a8 8 0 0 1-8-8V30a8 8 0 0 1 8-8H538a8 8 0 0 1 8 8V188a8 8 0 0 1-8 8H452M150 196H246V22M246 196H398M150 244H22a8 8 0 0 0-8 8V398a8 8 0 0 0 8 8H538a8 8 0 0 0 8-8V252a8 8 0 0 0-8-8H480M204 244H328V406M328 244H426"/></svg>`;
/** Stands in for a place that has no photo yet. */
const roomArt = p => { const hue = ["amber", "pink", "violet"][p.id % 3]; return `<svg class="plan" viewBox="0 0 320 150" preserveAspectRatio="xMidYMin slice" aria-hidden="true">${screenLight(160, 6, 120, 130, hue)}${p.type === "cafe" ? cup(160, 78, 30) : pad(134, 66, -14) + pad(186, 64, 16)}${p.type === "cafe" ? sofa(92, 78, 74, 90) + sofa(228, 78, 74, -90) : sofa(160, 112, 132, 180)}</svg>`; };

const heroHtml = () => `<section class="hero"><div class="stack"><h1>احجز الروم <span>قبل ما تنزل</span></h1>
  <p class="muted">شوف أسعار ومواعيد مراكز البلايستيشن والكافيهات، واعرف الروم فيها إيه، واحجزها من موبايلك.</p>
  <div class="row"><button class="btn big" data-see>شوف الأماكن</button>${role === "owner" ? "" : `<button class="btn ghost big" data-add-place>سجّل مكانك</button>`}</div></div>${floorPlan()}</section>`;

const STEPS = [["اختار المكان", "قارن السعر والأجهزة والتقييم، وشوف الأقرب ليك."], ["حدد الروم والميعاد", "المواعيد الفاضية قدامك. ولو جايين شلة، احجزوا أكتر من روم."], ["انزل العب", "المكان بيوافق على الطلب، والدفع عنده."]];
const afterListHtml = () => `
  <section class="stack part"><h2>إزاي تحجز</h2><ol class="how">${STEPS.map(([title, text]) => `<li><h3>${title}</h3><p class="muted">${text}</p></li>`).join("")}</ol></section>
  ${role === "owner" ? "" : `<section class="owners part"><div class="stack" style="gap:6px"><h2>عندك مكان؟ خلّي العملاء يلاقوه</h2><p>حجوزات أونلاين، وعدّاد للجلسات، وبوفيه وحسابات وموظفين، من لوحة واحدة.</p></div><button class="btn light" data-add-place>سجّل مكانك</button></section>`}
  <section class="stack part"><h2>أسئلة بتتسأل كتير</h2><div class="faq">${meta.faq.map(f => `<details><summary>${esc(f.q)}</summary><p class="muted">${esc(f.a)}</p></details>`).join("")}</div></section>`;
