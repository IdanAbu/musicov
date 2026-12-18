# Musicov

נגן המוזיקה האישי שלך, בעברית, בעיצוב שחור וזהב.

- **כל שיר מכל העולם:** חיפוש בקטלוג העולמי, וכל שיר מתנגן במלואו דרך הנגן הרשמי של YouTube (אחרי חיבור חד־פעמי).
- **השירים שלך:** מוסיפים קבצי MP3, M4A, FLAC, WAV ו־OGG מהטלפון. השם, האמן, העטיפה והמילים נקראים מתוך הקובץ.
- **פלייליסטים:** עם תמונה משלך, שינוי סדר, אהובים ותור.
- **מילים:** מילים מסונכרנות שזזות עם השיר, מתוך הקובץ, מקובץ ‎.lrc או מהאינטרנט (LRCLIB).
- **מוזיקה חופשית:** שירים מלאים מאמנים עצמאיים ב־Audius.
- **בלי פרסומות של Musicov ובלי חשבון.** הכל נשמר רק במכשיר שלך.

## התקנה על הטלפון

פותחים את כתובת האתר של Musicov בטלפון, ואז:

- **אייפון (Safari):** כפתור השיתוף ← „הוספה למסך הבית” ← „הוספה”.
- **אנדרואיד (Chrome):** תפריט שלוש הנקודות ← „התקנת אפליקציה”.

Musicov נפתחת אחר כך מהאייקון שלה, במסך מלא, ועובדת גם בלי אינטרנט לשירים שהוספת.

## חיבור YouTube לשירים מלאים

1. פותחים את [Google Cloud](https://console.cloud.google.com/projectcreate) ויוצרים פרויקט (למשל Musicov).
2. מפעילים את [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) בלחיצה על Enable.
3. ב־[Credentials](https://console.cloud.google.com/apis/credentials) לוחצים Create credentials ← API key.
4. ב־Musicov: הגדרות ← „שירים מלאים מ־YouTube” ← מדביקים את המפתח ← „שמירה ובדיקה”.

המפתח נשמר רק במכשיר, לא באתר ולא בקוד. זה חינם, עד כ־100 שירים חדשים ביום (שיר שכבר נוגן לא נספר שוב). YouTube עשוי להציג פרסומות משלו בחלק מהשירים, והשיר מתנגן כשהנגן מוצג על המסך, כמו ש־YouTube דורש.

## איך זה עובד

אתר סטטי בלי שרת: HTML, CSS ו־JavaScript רגילים, בלי בנייה. השירים, הפלייליסטים והתמונות נשמרים ב־IndexedDB של הדפדפן, ו־Service Worker שומר את האפליקציה לשימוש בלי אינטרנט.

| מקור | בשביל מה |
| --- | --- |
| iTunes Search API | חיפוש בקטלוג, עטיפות ופרטי שירים |
| YouTube Data API + IFrame Player | ניגון שירים מלאים |
| Audius API | מוזיקה חופשית מלאה |
| LRCLIB | מילים |

גופנים: Frank Ruhl Libre,‏ Assistant ו־Great Vibes, ברישיון SIL Open Font License (הקבצים בתיקייה `fonts`).

---

**English:** Musicov is a personal Hebrew music player (installable web app). It plays your own audio files, searches the worldwide catalog and plays full songs through the official YouTube embedded player using your own free YouTube Data API key, which stays on your device. No server, no account, and no ads from Musicov.
