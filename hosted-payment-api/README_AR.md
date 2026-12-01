# SEER — تجربة الدفع عبر Render بدون Blaze

هذه نسخة **Moyasar Sandbox فقط** مرتبطة بمشروع Firebase الحقيقي `seer-8fd7c`. تعمل كخادم Node.js مستقل، **وليس** Firebase Cloud Function. لا تستخدم البطاقة البنكية الحقيقية أو مفاتيح `sk_live_`.

## ماذا جهزنا؟

- `server.js`: يستقبل `POST /payments` ويرجع `GET /health`.
- `payment_api.js`: يحافظ على `prepare` و`status` والتحقق من Firebase ID Token وحماية الدفع المكرر والتأكد من نتيجة Moyasar قبل تحديث Firestore.
- `lib/trusted_price_preflight.js`: يعيد حساب السعر من **Firestore**: `lookup_data/service_prices` ومعلومات المركبة، بدل الاكتفاء بالسعر الذي قد يكون أرسله العميل.
- ملف `package.json` لتشغيل Node 22، واختبارات مستقلة يمكن تشغيلها محليًا بـ `npm test`.

**لم نغيّر ملفات Flutter أو قواعد Firestore أو Firebase Functions الأصلية.**

## قبل نشر الاستضافة

يجب أن يكون في Firebase الحقيقي `seer-8fd7c` مستند `lookup_data/service_prices` بالقائمة الكاملة للأسعار. هذا الفحص **يرفض** الطلبات القديمة التي تستخدم `estimatedPrice/finalPrice` بدل `price`، ويرفض الطلبات ذات الغسيل المجاني، والطلبات التي لا يطابق سعرها القائمة الرسمية. لا تعدّلي الأسعار فقط لتجاوز الفحص. الهدف أن لا تُقبل أسعار غير موثوقة.

## تجهيز Render مع عضو مخوّل من الفريق

1. بعد إضافة مجلد `hosted-payment-api` إلى مستودع GitHub ومراجعته، افتحي [Render](https://dashboard.render.com/) وأنشئي **Web Service** من المستودع.
2. في **Root Directory** اكتبي `hosted-payment-api`، واختاري Node، و**Build Command**: `npm install --omit=dev`، و**Start Command**: `npm start`.
3. من **Environment** ضعي الإعدادات التالية (بدون نقل القيم السرية إلى Git):

   - `FIREBASE_PROJECT_ID` = `seer-8fd7c`
   - `MOYASAR_SECRET_KEY` = مفتاح Moyasar **التجريبي السري** الذي يبدأ بـ `sk_test_`
   - `GOOGLE_APPLICATION_CREDENTIALS` = `/etc/secrets/seer-payment-service-account.json`
   - `NODE_ENV` = `production`

4. في قسم **Secret Files** أضيفي ملف خدمة Firebase مُصدَرًا **بواسطة عضو مخوّل** ويحمل اسم `seer-payment-service-account.json`، بصلاحيات محدودة قدر الإمكان. لا ترفعي هذا الملف إلى GitHub أو المحادثة أو التطبيق. حساب الخدمة قادر على تجاوز Firestore Rules ولذلك يجب حمايته وتقييد صلاحياته، والتخلص من المفتاح أو تدويره بعد العرض إذا لم يعد لازمًا.
5. من عنوان الخدمة الذي يعطيه Render، اختبري فقط: `https://YOUR-SERVICE.onrender.com/health`. النتيجة المطلوبة `{"status":"ok","mode":"sandbox"}`.
6. عنوان الـ API الذي ستستخدمه البنات هو: `https://YOUR-SERVICE.onrender.com/payments` (عنوان مثال، ليس رابطًا حقيقيًا حتى يُنشأ على Render).

## كيف تُشغّل كل بنت تطبيق Customer على جوالها؟

بعد أن يتم نشر Render وتجربة الخدمة، تشغّله بالأمر التالي من داخل مجلد `customer`:

```bash
flutter run --debug -t lib/main.dart \
  --dart-define=SEER_DEMO_EMULATORS=false \
  --dart-define=SEER_PAYMENTS_API_BASE=https://YOUR-SERVICE.onrender.com/payments \
  --dart-define=MOYASAR_PK_TEST=pk_test_YOUR_PUBLISHABLE_KEY
```

- `pk_test_` هو **Publishable Key** للتجربة، بينما `sk_test_` **Secret Key** يبقى على Render فقط.
- تطبيق Provider لا يحتاج رابط Moyasar؛ يقرأ حالة الدفع التي تحققت منها الـ Backend في Firestore.
- كلهم على Firebase الحقيقي `seer-8fd7c`، وليس Emulator.
- الخدمة المجانية في Render قد تدخل في وضع السكون بعد 15 دقيقة؛ الاتصال الأول قد يتأخر، ونسخة Flutter الحالية تضبط مهلة الاتصال بـ 18 ثانية. لا تعتمدي النجاح قبل اختبار الجهاز الفعلي واختيار استضافة مستقرة عند الحاجة.

## اختبار قبل Push

```bash
cd hosted-payment-api
node --check server.js
node --check payment_api.js
npm test
```

**ممنوع:** `git add .` عشوائيًا داخل هذا الفرع، لأن فيه ملفات غير متتبعة ونسخ احتياطية من التشخيص. أضيفي الملفات المراجَعة فقط.

## حدود هذه الحزمة

- **لم تتم تجربة دفع على Firebase الحقيقي أو نشر Render بعد.** نجحت فحوص بنية JavaScript والاختبارات المستقلة فقط.
- هذا ليس نظام مدفوعات إنتاجيًا ولا يضمن التوافق مع كل الطلبات القديمة. التطبيق لا يزال يُنشئ الطلبات مباشرة من العميل في بعض المسارات. فحص السعر يقلل المخاطرة لكنه ليس بديلًا عن إنشاء الطلب وتحديد السعر على الخادم.
- إذا فشل الفحص برسالة `ORDER_CHANGED_REVIEW_REQUIRED` فسبب ذلك غالبًا غياب كتالوج رسمي مطابق أو استخدام طلب قديم؛ لا تحاولي تعطيل الفحص حتى يظهر الدفع.
- يحتاج نظام إنتاج إلى App Check، تحديد معدلات الطلبات، مراقبة وأمن أعمق قبل التعامل مع معاملات حقيقية.
