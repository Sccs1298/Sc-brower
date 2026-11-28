# הגדרת התחברות (Google · Apple · Facebook)

כניסה עם כינוי וסיסמה עובדת מיד. שלושת הכפתורים החברתיים נדלקים רק כשמגדירים ב-Render (Environment) את המשתנים של כל ספק.
**כתובת החזרה (Redirect URI) לכל ספק:** `https://double-six.onrender.com/auth/<google|facebook|apple>/callback`
(משתנה `PUBLIC_URL` אופציונלי. ב-Render כתובת האתר מזוהה אוטומטית.)

## Google (בערך 10 דקות, חינם)
1. https://console.cloud.google.com → פרויקט חדש → APIs & Services → OAuth consent screen (External, שם האפליקציה, מייל).
2. Credentials → Create credentials → OAuth client ID → Web application.
3. Authorized redirect URIs: `https://double-six.onrender.com/auth/google/callback`
4. ב-Render: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

## Facebook (בערך 15 דקות, חינם)
1. https://developers.facebook.com → My Apps → Create App → Consumer → הוסף את המוצר "Facebook Login".
2. Facebook Login → Settings → Valid OAuth Redirect URIs: `https://double-six.onrender.com/auth/facebook/callback`
3. Settings → Basic: App ID ו-App Secret. כדי שגם אנשים שאינם מפתחים יתחברו צריך להעביר את האפליקציה ל-Live (דורש כתובת מדיניות פרטיות: `/doc.html?f=privacy.md`).
4. ב-Render: `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`.

## Apple (דורש חשבון Apple Developer בתשלום, 99$ לשנה)
1. https://developer.apple.com/account → Identifiers → צור App ID, ואז **Services ID** (זה ה-`APPLE_CLIENT_ID`). הפעל "Sign in with Apple" והוסף Domain `double-six.onrender.com` ו-Return URL `https://double-six.onrender.com/auth/apple/callback`.
2. Keys → צור מפתח עם "Sign in with Apple" והורד את קובץ ה-.p8 (אפשר להוריד פעם אחת בלבד).
3. ב-Render: `APPLE_CLIENT_ID`, `APPLE_TEAM_ID` (בפינה הימנית העליונה של חשבון המפתחים), `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (תוכן הקובץ, אפשר עם `\n` במקום שורות חדשות).

## שחזור חשבון
אין איסוף מייל, ולכן אין "שכחתי סיסמה" אוטומטי. שחקן ששכח סיסמה פונה אליך. בדוק שזה הוא (למשל לפי נתוני האימות), ובדף האדמין לחץ על "קישור שחזור" ליד שמו. הקישור חד-פעמי, תקף 15 דקות, ומכריח את השחקן לבחור סיסמה חדשה.
