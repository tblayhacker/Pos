import express from "express";

const privacyHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>خصوصية تسجيل Google — A.T POS</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #f2f6f5; color: #173342; font-family: system-ui, sans-serif; line-height: 1.95; }
    main { width: min(820px, calc(100% - 32px)); margin: 32px auto; padding: clamp(24px, 5vw, 48px); background: white; border: 1px solid #dce7e4; border-radius: 20px; }
    header { border-bottom: 1px solid #dce7e4; padding-bottom: 20px; }
    .brand { color: #007f65; font-weight: 850; letter-spacing: .04em; }
    h1 { font-size: clamp(24px, 5vw, 32px); line-height: 1.45; margin: 14px 0; }
    h2 { font-size: 20px; margin: 28px 0 10px; }
    p { margin: 10px 0; }
    a { color: #00795e; text-underline-offset: 4px; overflow-wrap: anywhere; }
    .back { display: inline-block; border: 1px solid #007f65; border-radius: 10px; padding: 8px 20px; font-weight: 750; text-decoration: none; margin-top: 16px; }
    .meta, footer { color: #5b707b; font-size: 14px; }
    footer { border-top: 1px solid #dce7e4; margin-top: 28px; padding-top: 20px; }
  </style>
</head>
<body><main>
  <header>
    <span class="brand" dir="ltr">A.T POS</span>
    <h1>خصوصية تسجيل الدخول باستخدام Google</h1>
    <p>هذه الصفحة تشرح ما يستخدمه مسار Google عند دخولك إلى نظام المحل. اختيار Google اختياري؛ يبقى الدخول ببريد حساب POS أو اسم المستخدم وكلمة مرور النظام متاحاً.</p>
    <p class="meta">آخر تحديث: 5 نوفمبر 2026</p>
  </header>
  <h2>البيانات المطلوبة والغرض منها</h2>
  <p>نطلب صلاحيات الهوية الأساسية والبريد فقط: <span dir="ltr">openid email</span>. نقرأ بريد Google، وحالة توثيقه، ومعرّف الحساب الثابت للتحقق من مطابقته لحساب A.T POS موجود ونشط وله بريد موثق. لا ينشئ هذا المسار حساب موظف ولا يغير دوره أو فرعه.</p>
  <p>عند أول ربط ناجح، يحفظ النظام معرّف Google الثابت، والبريد وقت الربط، وتاريخ الربط مقابل حساب POS. تستخدم هذه البيانات للمطابقة الآمنة في الدخول اللاحق، لا للإعلانات أو البيع أو تدريب نماذج الذكاء الاصطناعي. لا يرسل مسار Google هذه البيانات إلى مساعد الذكاء الاصطناعي.</p>
  <h2>ما لا نصل إليه</h2>
  <p>لا يطلب A.T POS صلاحية قراءة رسائل Gmail أو ملفات Drive أو جهات الاتصال، ولا وصولاً دائماً لحساب Google. لا يحفظ مسار الدخول رمز الوصول أو رمز الهوية أو رمز التجديد الخاص بـGoogle ضمن سجلات التطبيق؛ يتحقق منه على الخادم ثم ينشئ جلسة POS محلية.</p>
  <h2>التحقق والجلسات والبنية السحابية</h2>
  <p>تستخدم ملفات ارتباط محمية للجلسة والتحقق من طلب الدخول. بيانات التحقق المؤقتة مرتبطة بالمتصفح، ومحددة بعشر دقائق، وتُرفض بعد انتهاء الصلاحية أو الاستهلاك. تبقى صلاحيات الفرع والقفل الشخصي PIN سارية بعد دخول Google.</p>
  <p>تُجري Google التحقق بحسابك على خدمتها، وتعالج البنية السحابية المستضيفة على Manus بيانات نظام POS. الوصول إلى بيانات الربط مقيد بخدمات الحسابات وصلاحيات الإدارة؛ لا نبيع بيانات Google ولا نستخدمها لاستهداف إعلاني. قد يستخدم النظام بريد حساب POS لإرسال رسائل التوثيق والاستعادة عبر Brevo عند طلبها، ولا يرسل إليه معرّف Google أو رموزه.</p>
  <h2>خياراتك وطلبات إزالة الربط</h2>
  <p>يمكنك الاستمرار باستخدام دخول POS المحلي دون Google، وإلغاء سماح التطبيق من إعدادات حساب Google. لإزالة الربط المحفوظ في POS أو طلب مراجعة بياناته تواصل مع إدارة النظام على <a href="mailto:smroon.ar@gmail.com">smroon.ar@gmail.com</a>. إلغاء سماح Google لا يحذف تلقائياً الربط المحلي، ولا تعني إزالة الربط حذف فواتير المحل أو سجلاته التجارية.</p>
  <p>هذه إفصاحات لسلوك تسجيل Google الحالي، وليست شهادة امتثال أو بديلاً عن سياسة المنشأة الخاصة ببيانات العملاء والسجلات التجارية.</p>
  <a class="back" href="/login">العودة إلى تسجيل الدخول</a>
  <footer>A.T POS · حقوق التطوير <strong dir="ltr">ENG.AMOOODI</strong></footer>
</main></body>
</html>`;

export function createGooglePrivacyRouter() {
  const router = express.Router();
  router.get("/privacy", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .set("X-Content-Type-Options", "nosniff")
      .set(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
      )
      .type("html")
      .send(privacyHtml);
  });
  return router;
}
