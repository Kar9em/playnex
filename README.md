# PLAYNEX

منصة لمراكز البلايستيشن والكافيهات: العميل يشوف الرومات الفاضية ويحجز، وصاحب المكان يدير يومه من لوحة واحدة وينظم بطولات، والإدارة توثّق الأماكن.

## التشغيل على Windows

محتاج Node.js 22.16 أو أحدث (نسخة LTS من https://nodejs.org).

1. فك الضغط في مجلد جديد وافتح PowerShell جواه.
2. نفّذ `npm.cmd install`.
3. لو عندك نسخة قديمة شغالة، اقفلها وانقل منها ملف `.env` ومجلد `data` ومجلد `public/uploads`. بياناتك هتتحدّث لوحدها، والمستخدمين هيسجلوا دخول من جديد مرة واحدة.
   لو دي أول مرة: انسخ `.env.example` باسم `.env`، ونفّذ `npm.cmd run secret` وحط الناتج في `SESSION_SECRET`.
4. اكتب `ADMIN_EMAIL` و`ADMIN_PASSWORD` في `.env`. من غيرهم محدش يقدر يعتمد أماكن.
5. نفّذ `npm.cmd start` وافتح `http://localhost:3000`. صفحة الإدارة على `/admin`.

**تجربة ببيانات جاهزة:** `npm.cmd run demo`. بيشتغل في مجلد منفصل ومش بيلمس بياناتك، وبيانات الدخول بتظهر في الشاشة.

## إعدادات اختيارية في .env

| الإعداد | فايدته |
|---|---|
| `SMTP_*` و`MAIL_FROM` | رموز الدخول والإشعارات بالبريد. من غيرها الرمز بيظهر في نافذة السيرفر أثناء التجربة بس |
| `GOOGLE_CLIENT_ID` | يظهر زر «الدخول بجوجل» للعملاء، مجاني |
| `GEMINI_API_KEY` | رأي مساعد للإدارة في طلبات التوثيق، والقرار للإدارة. بيكمّل في الخلفية، ولو فشل بيكتب السبب تحت الطلب. بيانات الطلب وصوره بتتبعت لجوجل |

### الحصول على GOOGLE_CLIENT_ID

1. افتح https://console.cloud.google.com/auth/clients واعمل مشروع جديد لو مفيش.
2. اضغط Create client واختار Web application.
3. في Authorized JavaScript origins ضيف `http://localhost` و`http://localhost:3000`، ورابط موقعك بعد النشر.
4. انسخ Client ID (آخره `.apps.googleusercontent.com`) في `GOOGLE_CLIENT_ID` وشغّل السيرفر من جديد. مش محتاج Client secret.

## لينك ثابت على Railway (مجاني)

الخطة المجانية (ديسمبر 2026): استخدام بقيمة 5 دولار كل شهر من غير كارت، ومساحة 0.5 جيجا ثابتة للبيانات. الموقع بينام بعد 5 لـ 10 دقايق من غير استخدام ويصحى مع أول زيارة. لو الاستخدام خلص قبل آخر الشهر، الموقع بيقف لحد الشهر اللي بعده والبيانات بتفضل.

1. **الكود على GitHub:** اعمل repository جديد واختار Private، وبعدها Add file ثم Upload files. اسحب محتويات المجلد من zip لسه مفكوك، مش من مجلد شغلك، عشان `.env` و`data` ما يترفعوش.
2. **المشروع:** سجّل في https://railway.com بحساب GitHub، واختار New Project ثم GitHub repo واختار المشروع. أول نشر هيقف برسالة عن الـ volume، وده طبيعي.
3. **مكان البيانات:** كليك يمين على المساحة الفاضية، واختار Volume، ووصّله بالخدمة، واكتب المسار `/data`.
4. **اللينك:** من Settings ثم Networking اضغط Generate Domain.
5. **الإعدادات:** في Variables ضيف `SESSION_SECRET` (قيمة جديدة من `npm.cmd run secret`) و`ADMIN_EMAIL` و`ADMIN_PASSWORD`، ولو بتستخدمهم `GEMINI_API_KEY` و`GOOGLE_CLIENT_ID`. وضيف إعدادات البريد من تحت. اضغط Deploy.

مش محتاج تكتب `PORT` أو `NODE_ENV` أو `APP_BASE_URL`. ولو بتستخدم زر جوجل، ضيف اللينك الجديد في Authorized JavaScript origins.

### البريد على Railway

الخطة المجانية قافلة SMTP، فالبريد بيتبعت من نفس Gmail عن طريق سكربت صغير عندك (لحد 100 رسالة في اليوم):

1. افتح https://script.google.com بحساب Gmail اللي بيبعت، واعمل New project، والصق محتوى `deploy/gmail-relay.gs`.
2. حط قيمة عشوائية من `npm.cmd run secret` مكان `put-the-secret-here` واحفظ.
3. اختار Deploy ثم New deployment ثم Web app. خلي Execute as على Me، وWho has access على Anyone، ووافق على الإذن.
4. في Railway حط لينك الـ Web app في `MAIL_RELAY_URL`، ونفس القيمة العشوائية في `MAIL_RELAY_SECRET`.

لو عدّلت السكربت بعد كده، اعمل نسخة جديدة من Manage deployments.

## تثبيته كتطبيق

افتح اللينك من Chrome أو Edge واضغط «ثبّت التطبيق على جهازك» تحت الصفحة. على الآيفون: مشاركة ثم إضافة إلى الشاشة الرئيسية.

## النشر على سيرفر تاني

- اضبط `NODE_ENV=production` و`APP_BASE_URL` على رابط الموقع، ولازم HTTPS.
- السيرفر متوقّع يكون ورا proxy واحد. لو مفيش، اضبط `TRUST_PROXY=0`.
- خلي مجلدي `data` و`public/uploads` على مساحة دائمة.

## البيانات

- قاعدة البيانات في `data/playstation.db`. السيرفر بياخد نسخة احتياطية يومية في `data/backups` ويحتفظ بآخر 7. النسخ دي على نفس الجهاز ومش فيها الصور، فانقل نسخة بره كل فترة.
- صور التوثيق في `data/evidence` ومش بتتفتح غير للإدارة.
- ما ترفعش `.env` أو `data` على GitHub.

## للمطور

`npm test` بيشغّل الاختبارات على قاعدة مؤقتة. الكود: `src/` للسيرفر، و`public/` للصفحات.
