// What each version brought, newest first. Open pages show it in the "update available" message (public/updates.js).
// Every version in package.json needs an entry here. A version with no items reaches open pages without a message.
// for: "all", "owner" (people running a place), "staff" (who work for them) or "customer" (also visitors who have not signed in).
const RELEASES = [
  { version: "2.24.0", items: [
    { for: "owner", text: "أيام بمواعيد خاصة: اقفل يوم العيد، أو حط مواعيد رمضان من دلوقتي من «بيانات المكان». الحجز بيمشي عليها لوحده." },
    { for: "customer", text: "مواعيد الأماكن في الأعياد ورمضان بتظهر في صفحة المكان، أول ما المكان يحددها." }
  ] },
  { version: "2.23.0", items: [
    { for: "owner", text: "حجز بالتليفون: حد كلمك يحجز؟ سجّله من «الحجوزات»، والميعاد يتقفل على الموقع ومحدش ياخده." },
    { for: "staff", text: "حد كلمك يحجز؟ سجّله من «الحجوزات»، والميعاد يتقفل على الموقع." }
  ] },
  { version: "2.22.0", items: [
    { for: "owner", text: "العملاء: مين بييجي أكتر، وآخر مرة جه، ومين غاب من شهر، ومين بيحجز وما بيحضرش. تكلمه بضغطة." }
  ] },
  { version: "2.21.1", items: [] },
  { version: "2.21.0", items: [
    { for: "customer", text: "عايز تشتغل مع Pausa؟ دوس على «اشتغل معانا» في آخر الصفحة، وابعت طلبك." },
    { for: "all", text: "صفحة للرعاة: دوس على الدايرة الخضرا اللي تحت، ولو حابب ترعى Pausa ابعت طلبك منها." }
  ] },
  { version: "2.20.0", items: [
    { for: "owner", text: "رد على تقييمات عملاءك من «التقييمات»، وردك يظهر تحت التقييم في صفحة مكانك." },
    { for: "customer", text: "ردود الأماكن على التقييمات بقت ظاهرة في صفحاتها." }
  ] },
  { version: "2.19.0", items: [
    { for: "owner", text: "أكتر الأيام زحمة: في «التقارير» جوه «اللعب»، بالساعات والإيراد ومتوسط كل يوم." },
    { for: "owner", text: "نسخة احتياطية: نزّل كل بيانات مكانك في ملف Excel واحد من «بيانات المكان»." },
    { for: "owner", text: "PC وXbox بقوا في أنواع الأجهزة. عدّل الروم واختار النوع." },
    { for: "customer", text: "تقدر تدوّر على أماكن فيها PC أو Xbox." }
  ] },
  { version: "2.18.0", items: [
    { for: "owner", text: "الصيانة: سجّل أعطال كل جهاز ومواعيد صيانته، ووقّف الروم عن الحجز لحد ما تتصلّح." },
    { for: "owner", text: "أداء الموظفين في «التقارير»: كل واحد حاسب كام جلسة، وخصوماته، وفرق الدرج في وردياته." },
    { for: "owner", text: "شكاوى العملاء بتوصلك لوحدك، وتقدر ترد وتتابعها لحد ما تتحل." },
    { for: "staff", text: "دراع أو جهاز عطل؟ سجّله من «الصيانة»." },
    { for: "customer", text: "عندك شكوى من مكان؟ ابعتها من صفحته، وتابع الرد من «حجوزاتي»." }
  ] },
  { version: "2.17.0", items: [
    { for: "owner", text: "شاشة عرض للتلفزيون: الرومات الفاضية والأسعار والعروض والبطولات، بتتحدّث لوحدها. افتحها من «شاشة العرض»." },
    { for: "staff", text: "الحجز الجماعي بيوصل كطلب واحد، وتأكيده بيأكد كل روماته." },
    { for: "customer", text: "جاي مع شلتك؟ احجز أكتر من روم في نفس الميعاد مرة واحدة." }
  ] },
  { version: "2.16.0", items: [
    { for: "owner", text: "باقات واشتراكات: بيع ساعات مقدّم أو اشتراك شهري برقم العميل، والجلسات تتخصم منها لوحدها." },
    { for: "owner", text: "كوبونات خصم: اعمل كود بنسبة أو مبلغ، وحدد آخر يوم وعدد المرات." },
    { for: "staff", text: "تقدر تبيع باقة من «النهارده»، وتخصم من باقة العميل وانت بتنهي الجلسة." },
    { for: "customer", text: "معاك كود خصم؟ اكتبه وانت بتحجز. وباقات الأماكن بقت ظاهرة على صفحاتها." }
  ] },
  { version: "2.15.0", items: [
    { for: "customer", text: "إشعارات على موبايلك: لما المكان يوافق على حجزك، وقبل ميعادك بساعة. شغّلها من «حجوزاتي»." },
    { for: "customer", text: "رتّب الأماكن بـ«الأقرب ليا»، واحفظ اللي بتحبها في المفضلة." },
    { for: "customer", text: "الميعاد محجوز؟ دوس عليه ونبلغك أول ما يفضى." },
    { for: "owner", text: "حدد موقع مكانك من «بيانات المكان» عشان تظهر للعملاء القريبين منك." }
  ] },
  { version: "2.14.0", items: [
    { for: "owner", text: "QR على كل ترابيزة: اطبعه من «QR الطلبات»، والعميل يطلب من المنيو بموبايله والطلب ينزل على حسابه." },
    { for: "staff", text: "طلبات الترابيزات بتظهر في «النهارده»، وتقبلها بضغطة." },
    { for: "customer", text: "امسح الكود اللي على الترابيزة واطلب من المنيو بموبايلك." }
  ] },
  { version: "2.13.0", items: [
    { for: "owner", text: "سعر حسب الوقت: خلّي الصبح أرخص أو الخميس والجمعة أغلى، والعدّاد والحجز يحسبوها لوحدهم." },
    { for: "owner", text: "نقط الولاء: حدد كام ساعة لعب بساعة هدية من «الأسعار والولاء»." },
    { for: "owner", text: "فاتورة واتساب: اكتب تليفون العميل وانت بتنهي الجلسة وابعتله الحساب بضغطة، وفيها الوقت والطلبات." },
    { for: "customer", text: "تابع ساعات اللعب بتاعتك وساعاتك الهدية من «حجوزاتي» في الأماكن اللي بتدّيها." }
  ] },
  { version: "2.12.0", items: [
    { for: "owner", text: "حسابات للموظفين: اعمل لكل واحد دخول باسمه من «الموظفين»، ومش هيشوف الأرباح ولا التقارير." },
    { for: "owner", text: "الوردية: افتحها بفلوس الدرج واقفلها بالعدّ، وPausa يقولك العجز أو الزيادة على مين." },
    { for: "owner", text: "سجّل الدفع كاش ولا تحويل، عشان حساب الدرج يطلع مظبوط." }
  ] },
  { version: "2.11.0", items: [
    { for: "owner", text: "دفتر الشكك: علّم «هيدفع بعدين» وانت بتنهي الجلسة أو بتسجل بيع، والحساب يتكتب باسم العميل." },
    { for: "owner", text: "من «الحسابات» تشوف مين عليه كام، وتسجل الدفع كله أو جزء منه." }
  ] },
  { version: "2.10.0", items: [
    { for: "all", text: "رسالة زي دي هتظهرلك مع كل تحديث، تقولك إيه الجديد وتحدّث بضغطة واحدة. وتقدر تأجلها وتكمّل شغلك." }
  ] },
  { version: "2.9.1", items: [] },
  { version: "2.9.0", items: [
    { for: "owner", text: "سعر سنجل وسعر مالتي لكل روم." },
    { for: "owner", text: "زوّد وقت الجلسة، أو انقلها لروم تانية وهي شغالة." },
    { for: "owner", text: "اكتب عرض يظهر للعملاء على صفحة مكانك." }
  ] }
];

const newer = (a, b) => {
  const [x, y] = [a, b].map(v => v.split(".").map(Number)), i = x.findIndex((n, at) => n !== y[at]);
  return i >= 0 && x[i] > y[i];
};

/** The news since a version, for this visitor; the admin sees everyone's. Without a version, someone signed in was here
 *  before versions were remembered and gets the last two, and anyone else is new here and gets none. */
function news(req, res) {
  const { placeId, staffId, customerId, adminUntil } = req.session, since = String(req.query.since || "");
  const admin = adminUntil > Date.now(), who = staffId ? "staff" : placeId ? "owner" : "customer";
  const releases = /^\d+\.\d+\.\d+$/.test(since) ? RELEASES.filter(r => newer(r.version, since)) : placeId || customerId || admin ? RELEASES.filter(r => r.items.length).slice(0, 2) : [];
  res.json(releases.flatMap(r => r.items).filter(i => admin || i.for === "all" || i.for === who).map(i => i.text));
}

module.exports = { RELEASES, news };
