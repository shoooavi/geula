const yahooFinance = require('yahoo-finance2').default;
const googleTrends = require('google-trends-api');
const Parser = require('rss-parser');
const parser = new Parser();

// פונקציית עזר לטיפול בשגיאות
async function safeExecute(fn, fallbackValue) {
    try {
        return await fn();
    } catch (error) {
        console.error("Error in module:", error.message);
        return fallbackValue;
    }
}

export default async function handler(req, res) {
    // === התיקון הקריטי: ביטול שמירת זיכרון (Cache) ===
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    
    // הגדרות CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');

    try {
        // 1. בדיקת שבת (Hebcal)
        const date = new Date();
        const yyyy = date.getFullYear();
        const mm = String(date.getMonth() + 1).padStart(2, '0');
        const dd = String(date.getDate()).padStart(2, '0');
        
        // בדיקת שבת בסיסית - אם יום שישי/שבת ויש נרות
        const hebcalRes = await fetch(`https://www.hebcal.com/shabbat?cfg=json&geonameid=281184&M=on&gy=${yyyy}&gm=${mm}&gd=${dd}`);
        const hebcalData = await hebcalRes.json();
        const isShabbatNow = hebcalData.items.some(item => item.category === 'candles'); 

        if (isShabbatNow && (date.getDay() === 5 || date.getDay() === 6)) { 
             return res.status(200).json({
                totalScore: 0,
                status: "שבת שלום",
                details: { message: "אין משיח בא בשבת" }
             });
        }

        // 2. מדד הכלכלה
        const financeData = await safeExecute(async () => {
            const sp500 = await yahooFinance.quote('^GSPC');
            const usdIls = await yahooFinance.quote('ILS=X'); 
            
            const marketCrash = sp500.regularMarketChangePercent < 0; 
            const shekelWeak = usdIls.regularMarketPrice > 3.7; 
            
            let score = 10;
            if (marketCrash) score += 15;
            if (shekelWeak) score += 10;
            
            return { score, text: marketCrash ? "השווקים בירידה" : "יציבות יחסית", value: `${sp500.regularMarketChangePercent?.toFixed(2)}%` };
        }, { score: 10, text: "אין נתונים", value: "N/A" });

        // 3. מדד הקיטוב (RSS)
        const newsData = await safeExecute(async () => {
            const feed = await parser.parseURL('https://news.google.com/rss/search?q=חרדים+OR+מחאה+OR+עימות+OR+קרע&hl=he&gl=IL&ceid=IL:he');
            const keywords = ['חרדים', 'בושה', 'קיטוב', 'שנאה', 'קרע', 'מחאה', 'גיוס'];
            let count = 0;
            
            feed.items.slice(0, 15).forEach(item => {
                keywords.forEach(word => {
                    if (item.title.includes(word)) count++;
                });
            });

            let score = Math.min(count * 3, 30);
            return { score, text: count > 3 ? "הרוחות סוערות" : "שקט יחסי", value: `${count} כתבות` };
        }, { score: 5, text: "רגיעה", value: "0" });

        // 4. מדד היסח הדעת
        const trendsData = await safeExecute(async () => {
            try {
                // בדיקת טרנדים של 4 שעות אחרונות
                const trends = await googleTrends.interestOverTime({ keyword: 'משיח', startTime: new Date(Date.now() - (4 * 60 * 60 * 1000)) });
                const data = JSON.parse(trends);
                const timeline = data.default.timelineData;
                const lastPoint = timeline[timeline.length - 1]?.value[0] || 50;
                
                let score = 0;
                if (lastPoint < 20) score = 30; // היסח הדעת גבוה
                else if (lastPoint < 50) score = 15;
                else score = 5;

                return { score, text: lastPoint < 30 ? "הציבור לא מתעניין" : "יש התעוררות", value: `נפח: ${lastPoint}` };
            } catch (e) {
                return { score: 25, text: "היסח הדעת מוחלט", value: "נמוך מאוד" };
            }
        }, { score: 20, text: "אין נתונים", value: "-" });

        // שקלול
        let totalScore = 10 + financeData.score + newsData.score + trendsData.score;
        if (totalScore > 99) totalScore = 99.9;

        // הוספת חותמת זמן כדי שתוכל לראות בעיניים שהמידע טרי
        const debugTime = new Date().toLocaleTimeString('he-IL', {timeZone: 'Asia/Jerusalem'});

        res.status(200).json({
            timestamp: debugTime,
            totalScore: Math.round(totalScore),
            metrics: {
                finance: financeData,
                news: newsData,
                trends: trendsData
            }
        });

    } catch (error) {
        res.status(500).json({ error: "תקלה בחישוב הקץ", details: error.message });
    }
}
