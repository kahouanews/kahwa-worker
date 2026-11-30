// Kahwa sports — GoalBot (Bluesky) -> Arabic -> Make webhook -> Facebook Page
// Cron: every minute. Needs: KV binding "STATE", vars MAKE_WEBHOOK, ENABLED ("true" to post), DAILY_CAP.
const ACTORS = [
  "epl.goalbot.dev", "laliga.goalbot.dev", "seriea.goalbot.dev",
  "bundesliga.goalbot.dev", "ligue1.goalbot.dev", "ucl.goalbot.dev",
  "algeria.goalbot.dev", "caf.goalbot.dev", // Saudi league removed by user 2026-10-25
  // national teams (user, 2026-10-25): men only via BIG filter (women teams end in " W")
  "uefa.goalbot.dev", "conmebol.goalbot.dev", "afc.goalbot.dev", "concacaf.goalbot.dev", "worldcup.goalbot.dev",
];
const GOALS_ONLY = true; // user wants goals + kickoff + full time only (2026-10-25)
const env_kickoff = true; // kickoffs off to save the daily cap
const MAX_AGE_MS = 30 * 60 * 1000; // ignore events older than 30 min (raised 2026-11-14 from 15: busy-day ticks reach late actors after 15 min; dedupe still blocks re-posts)
const FO_GRACE_MS = 5 * 60 * 1000; // shadow failover: wait 5 min after an event before presuming the live worker dead
const FO_MAX_PENDING = 20; // cap on the pending-event store

const TEAMS = {
  "Real Madrid": "ريال مدريد", "Barcelona": "برشلونة", "Atlético Madrid": "أتلتيكو مدريد",
  "Athletic Club": "أتلتيك بلباو", "Real Sociedad": "ريال سوسيداد", "Sevilla": "إشبيلية",
  "Real Betis": "ريال بيتيس", "Villarreal": "فياريال", "Valencia": "فالنسيا", "Celta Vigo": "سيلتا فيغو",
  "Getafe": "خيتافي", "Levante": "ليفانتي", "Osasuna": "أوساسونا", "Girona": "جيرونا",
  "Manchester City": "مانشستر سيتي", "Man City": "مانشستر سيتي", "Manchester United": "مانشستر يونايتد",
  "Man United": "مانشستر يونايتد", "Liverpool": "ليفربول", "Arsenal": "أرسنال", "Chelsea": "تشيلسي",
  "Tottenham": "توتنهام", "Newcastle": "نيوكاسل", "Aston Villa": "أستون فيلا", "West Ham": "وست هام",
  "Everton": "إيفرتون", "Brighton": "برايتون", "Crystal Palace": "كريستال بالاس", "Fulham": "فولهام",
  "Bournemouth": "بورنموث", "Brentford": "برينتفورد", "Wolves": "وولفرهامبتون", "Nottingham Forest": "نوتنغهام فورست",
  "Sunderland": "سندرلاند", "Leeds": "ليدز يونايتد", "Burnley": "بيرنلي",
  "Juventus": "يوفنتوس", "Inter": "إنتر ميلان", "AC Milan": "ميلان", "Napoli": "نابولي", "Roma": "روما",
  "Lazio": "لاتسيو", "Atalanta": "أتالانتا", "Fiorentina": "فيورنتينا", "Bologna": "بولونيا",
  "Bayern München": "بايرن ميونخ", "Bayern Munich": "بايرن ميونخ", "Borussia Dortmund": "بوروسيا دورتموند",
  "Bayer Leverkusen": "باير ليفركوزن", "RB Leipzig": "لايبزيغ", "Eintracht Frankfurt": "آينتراخت فرانكفورت",
  "Paris Saint-Germain": "باريس سان جيرمان", "PSG": "باريس سان جيرمان", "Marseille": "مارسيليا",
  "Lyon": "ليون", "Monaco": "موناكو", "Lille": "ليل", "Nice": "نيس", "Lens": "لانس",
  "Al Hilal": "الهلال", "Al-Hilal Saudi FC": "الهلال", "Al-Nassr": "النصر", "Al-Ittihad FC": "الاتحاد",
  "Al-Ahli Jeddah": "الأهلي", "Atletico Madrid": "أتلتيكو مدريد", "AS Roma": "روما", "Algeria": "الجزائر", "Al Nassr": "النصر", "Al Ittihad": "الاتحاد", "Al Ahli": "الأهلي",
  "Al Ahli Tripoli": "أهلي طرابلس", "Al Ittihad Tripoli": "اتحاد طرابلس", "Qarabag": "قره باغ", "Qarabağ": "قره باغ", "Qarabag FK": "قره باغ", "JS El Biar": "جمعية الأبيار", "ASO Chlef": "جمعية الشلف", "PSV Eindhoven": "بي إس في آيندهوفن", "PSV": "بي إس في آيندهوفن", "ES Sétif": "وفاق سطيف", "CR Témouchent": "شباب عين تموشنت", "ES Ben Aknoun": "نجم بن عكنون", "MB Rouissat": "مستقبل الرويسات", "Olympique Akbou": "أولمبي أقبو", "US Biskra": "اتحاد بسكرة", "USM Khenchela": "اتحاد خنشلة", "NC Magra": "نجم مقرة", "MC El Bayadh": "مولودية البيض",
  "MC Alger": "مولودية الجزائر", "USM Alger": "اتحاد العاصمة", "CR Belouizdad": "شباب بلوزداد",
  "ES Setif": "وفاق سطيف", "JS Kabylie": "شبيبة القبائل", "CS Constantine": "شباب قسنطينة",
  "MC Oran": "مولودية وهران", "JS Saoura": "شبيبة الساورة", "Paradou AC": "نادي بارادو",
  "Témouchent": "عين تموشنت", "Ben Aknoun": "نجم بن عكنون", "ASO Chlef": "جمعية الشلف",
  "MB Rouisset": "مستقبل الرويسات", "NC Magra": "نجم مقرة", "USM Khenchela": "اتحاد خنشلة", "ES Mostaganem": "اتحاد مستغانم",
  "Olympique Akbou": "أولمبي أقبو", "MC El Bayadh": "مولودية البيض", "Benfica": "بنفيكا", "Porto": "بورتو", "Sporting CP": "سبورتينغ لشبونة", "Ajax": "أياكس",
  "PSV": "آيندهوفن", "Celtic": "سلتيك", "Galatasaray": "غلطة سراي", "Fenerbahçe": "فنربخشة",
  "Algeria": "الجزائر", "Morocco": "المغرب", "Tunisia": "تونس", "Egypt": "مصر", "Senegal": "السنغال", "Nigeria": "نيجيريا", "Ivory Coast": "كوت ديفوار", "Cameroon": "الكاميرون", "Ghana": "غانا", "South Africa": "جنوب إفريقيا", "Mali": "مالي", "Libya": "ليبيا", "Mauritania": "موريتانيا", "Saudi Arabia": "السعودية", "Qatar": "قطر", "Iraq": "العراق", "Jordan": "الأردن", "Japan": "اليابان", "South Korea": "كوريا الجنوبية", "Iran": "إيران", "Australia": "أستراليا", "United Arab Emirates": "الإمارات", "Oman": "عمان", "Palestine": "فلسطين", "Syria": "سوريا", "France": "فرنسا", "Spain": "إسبانيا", "England": "إنجلترا", "Germany": "ألمانيا", "Italy": "إيطاليا", "Portugal": "البرتغال", "Netherlands": "هولندا", "Belgium": "بلجيكا", "Croatia": "كرواتيا", "Switzerland": "سويسرا", "Denmark": "الدنمارك", "Turkey": "تركيا", "Türkiye": "تركيا", "Norway": "النرويج", "Austria": "النمسا", "Poland": "بولندا", "Scotland": "اسكتلندا", "Sweden": "السويد", "Serbia": "صربيا", "Ukraine": "أوكرانيا", "Wales": "ويلز", "Brazil": "البرازيل", "Argentina": "الأرجنتين", "Uruguay": "الأوروغواي", "Colombia": "كولومبيا", "Chile": "تشيلي", "Ecuador": "الإكوادور", "Paraguay": "باراغواي", "Peru": "بيرو", "USA": "الولايات المتحدة", "United States": "الولايات المتحدة", "Mexico": "المكسيك", "Canada": "كندا",
  "Al Ahly": "الأهلي المصري", "Zamalek": "الزمالك", "Esperance": "الترجي", "Wydad": "الوداد", "Raja": "الرجاء",
};
// Only popular clubs: a match is posted only if one side is in this list (user, 2026-10-25)
const BIG = new Set([
  "Manchester City","Man City","Manchester United","Man United","Liverpool","Arsenal","Chelsea","Tottenham","Newcastle",
  "Real Madrid","Barcelona","Atletico Madrid","Atlético Madrid",
  "Inter","AC Milan","Juventus","Napoli","AS Roma","Roma",
  "Bayern München","Bayern Munich","Borussia Dortmund",
  "Paris Saint-Germain","Paris Saint Germain","PSG","Marseille",
  "Al-Hilal Saudi FC","Al Hilal","Al-Hilal","Al-Nassr","Al Nassr","Al-Ittihad FC","Al Ittihad","Al-Ahli Jeddah",
  "MC Alger","USM Alger","CR Belouizdad","JS Kabylie","ES Setif","CS Constantine","MC Oran",
  "Al Ahly","Zamalek","Esperance","Esperance Tunis","Wydad","Wydad Casablanca","Raja","Raja Casablanca","Algeria",
  "Morocco","Tunisia","Egypt","Senegal","Nigeria","Ivory Coast","Cameroon","Ghana","South Africa","Mali","Libya","Mauritania","Saudi Arabia","Qatar","Iraq","Jordan","Japan","South Korea","Iran","Australia","Oman","Palestine","Syria","France","Spain","England","Germany","Italy","Portugal","Netherlands","Belgium","Croatia","Switzerland","Denmark","Turkey","Türkiye","Norway","Austria","Poland","Scotland","Sweden","Serbia","Ukraine","Wales","Brazil","Argentina","Uruguay","Colombia","Chile","Ecuador","Paraguay","Peru","USA","United States","Mexico","Canada","Jamaica","Costa Rica","Panama","Honduras","Haiti",
]);
const NICK = { "Raphael Dias Belloli": "رافينيا", "Vinícius Júnior": "فينيسيوس", "Vinicius Junior": "فينيسيوس", "Vinícius José Paixão de Oliveira Júnior": "فينيسيوس", "Rodrygo Silva de Goes": "رودريغو", "Pedro González López": "بيدري", "Pablo Martín Páez Gavira": "غافي", "Kylian Mbappé Lottin": "مبابي", "Kylian Mbappé": "مبابي", "Lamine Yamal Nasraoui Ebana": "لامين يامال", "Lamine Yamal": "لامين يامال", "Ederson Santana de Moraes": "إيدرسون", "Gabriel Fernando de Jesus": "غابرييل جيسوس", "Gabriel Teodoro Martinelli Silva": "مارتينيلي", "Bruno Guimarães Rodriguez Moura": "برونو غيماريش", "Lucas Tolentino Coelho de Lima": "لوكاس باكيتا", "Casemiro": "كاسيميرو", "Carlos Henrique Casimiro": "كاسيميرو", "Endrick Felipe Moreira de Sousa": "إندريك", "Neymar da Silva Santos Júnior": "نيمار", "Alisson Ramsés Becker": "أليسون", "Marcos Aoás Corrêa": "ماركينيوس", "Gabriel dos Santos Magalhães": "غابرييل", "Savio Moreira de Oliveira": "سافينيو", "Sávio Moreira de Oliveira": "سافينيو", "Rodrigo Hernández Cascante": "رودري", "Francisco Román Alarcón Suárez": "إيسكو", "Jorge Luiz Frello Filho": "جورجينيو", "Riyad Mahrez": "محرز", "Mohamed Salah Hamed Mahrous Ghaly": "محمد صلاح", "Mohamed Salah": "محمد صلاح", "Antony Matheus dos Santos": "أنتوني", "Raphinha": "رافينيا", "Vinicius Jr.": "فينيسيوس" };
const AR = (x) => x && /[\u0600-\u06FF]/.test(x) && !/[A-Za-z]/.test(x);
// generated 2026-10-27 from English Wikipedia squad lists (TOP clubs + national teams) -> Arabic Wikipedia/Wikidata, plus Arabic-press overrides (work/names)