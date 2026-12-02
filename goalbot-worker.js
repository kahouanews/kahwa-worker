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
const env_kickoff = true; // kickoffs ON (TOP matches only — see the volume-rules comment; the daily cap still applies)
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
  "Al-Ahli Jeddah": "الأهلي", "Atletico Madrid": "أتلتيكو مدريد", "AS Roma": "روما", "Al Nassr": "النصر", "Al Ittihad": "الاتحاد", "Al Ahli": "الأهلي",
  "Al Ahli Tripoli": "أهلي طرابلس", "Al Ittihad Tripoli": "اتحاد طرابلس", "Qarabag": "قره باغ", "Qarabağ": "قره باغ", "Qarabag FK": "قره باغ", "JS El Biar": "جمعية الأبيار",  "PSV Eindhoven": "بي إس في آيندهوفن", "PSV": "بي إس في آيندهوفن", "ES Sétif": "وفاق سطيف", "CR Témouchent": "شباب عين تموشنت", "ES Ben Aknoun": "نجم بن عكنون", "MB Rouissat": "مستقبل الرويسات", "US Biskra": "اتحاد بسكرة", "MC El Bayadh": "مولودية البيض",
  "MC Alger": "مولودية الجزائر", "USM Alger": "اتحاد العاصمة", "CR Belouizdad": "شباب بلوزداد",
  "ES Setif": "وفاق سطيف", "JS Kabylie": "شبيبة القبائل", "CS Constantine": "شباب قسنطينة",
  "MC Oran": "مولودية وهران", "JS Saoura": "شبيبة الساورة", "Paradou AC": "نادي بارادو",
  "Témouchent": "عين تموشنت", "Ben Aknoun": "نجم بن عكنون", "ASO Chlef": "جمعية الشلف",
  "MB Rouisset": "مستقبل الرويسات", "NC Magra": "نجم مقرة", "USM Khenchela": "اتحاد خنشلة", "ES Mostaganem": "ترجي مستغانم",
  "Olympique Akbou": "أولمبي أقبو", "Benfica": "بنفيكا", "Porto": "بورتو", "Sporting CP": "سبورتينغ لشبونة", "Ajax": "أياكس",
  "Celtic": "سلتيك", "Galatasaray": "غلطة سراي", "Fenerbahçe": "فنربخشة",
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
const PLAYERS_AR = {"Aaron Wan-Bissaka":"آرون وان بيساكا","Abdallah El Said":"عبد الله السعيد","Abde Ezzalzouli":"عبد الصمد الزلزولي","Abdelatif Ramdane":"عبد اللطيف رمضان","Abdelhamid Aït Boudlal":"عبد الحميد آيت بودلال","Abdellah Ouazane":"عبد الله وزان","Abdelmoumen Sifour":"عبد المؤمن سيفور","Abdennour Belhocini":"عبد النور بلحسيني","Abderaouf Benguit":"عبد الرؤوف بن غيث","Abderrahmane Meziane":"عبد الرحمن مزيان","Abdukodir Khusanov":"عبد القادر خوسانوف","Abdulelah Al-Amri":"عبد الإله العمري","Abdulelah Hawsawi":"عبد الإله هوساوي","Abdulkarim Darisi":"عبد الكريم دارسي","Abdullah Al-Hamdan":"عبد الله الحمدان","Abdullah Al-Khaibari":"عبد الله الخيبري","Abdulmalik Al-Jaber":"عبد الملك الجابر","Abdulrahman Ghareeb":"عبد الرحمن غريب","Abner":"أبنر","Achraf Bencharki":"أشرف بن شرقي","Achraf Dari":"أشرف داري","Achraf Hakimi":"أشرف حكيمي","Achref Abada":"أشرف عبادة","Adam Kaied":"آدم كايد","Adem Arous":"آدم عروس","Adem Zorgane":"آدم زرقان","Ademola Lookman":"أديمولا لوكمان","Adil Aouchiche":"عادل عوشيش","Adil Boulbina":"عادل بولبينة","Adrien Rabiot":"أدريان رابيو","Adrien Truffert":"أدريان تروفيرت","Ahmed Abdel Rahim":"أحمد عبد الرحيم","Ahmed Abou El Fotouh":"أحمد أبو الفتوح","Ahmed Al-Julaydan":"أحمد الجليدان","Ahmed Fatouh":"أحمد أبو الفتوح","Ahmed Khaldi":"أحمد خالدي","Ahmed Nabil Koka":"أحمد نبيل كوكا","Ahmed Reda Tagnaouti":"أحمد رضا التكناوتي","Ahmed Sharahili":"أحمد شراحيلي","Ahmed Sherif":"أحمد شريف","Ahmed Touba":"أحمد توبة","Aimen Bouguerra":"أيمن بوقرة","Akram Tawfik":"أكرم توفيق","Alaa Bellaarouch":"علاء بلعروش","Alaa Ghram":"علاء غرام","Aleix García":"ألكس غارسيا","Alejandro Balde":"أليخاندرو بالدي","Alejandro Garnacho":"أليخاندرو غارناتشو","Alejandro Grimaldo":"ألكس غريمالدو","Alessandro Bastoni":"أليساندرو باستوني","Alessandro Buongiorno":"أليساندرو بونجورنو","Alessandro Longoni":"أليساندرو لونغوني","Alex Meret":"أليكس ميريت","Alexander Isak":"ألكسندر إيزاك","Alexander Nübel":"ألكسندر نوبل","Alexander Sørloth":"ألكسندر سورلوث","Alexandre Oukidja":"ألكسندر أوكيدجا","Alexis Guendouz":"أليكسيس قندوز","Alexis Mac Allister":"أليكسيس ماك أليستر","Alexis Saelemaekers":"أليكسيس سايلمايكرز","Ali Azaizeh":"علي العزايزة","Ali Lajami":"علي لاجامي","Ali Maamar":"علي معمر","Ali Maâloul":"علي معلول","Alisson Becker":"أليسون بيكر","Alphonso Davies":"ألفونسو ديفيز","Altay Bayındır":"ألتاي بايندير","Aly Abeid":"علي اعبيد","Amaar Yasser":"عمار ياسر","Amad Diallo":"أماد ديالو","Amadou Onana":"أمادو أونانا","Amar Dedić":"عمار ديديتش","Amin Cherni":"أمين شرني","Amin Chiakha":"أمين شياخة","Amine Gouiri":"أمين غويري","Amine Harit":"أمين حارث","Amir Rrahmani":"أمير رحماني","Anass Salah-Eddine":"أنس صلاح الدين","Andoni Iraola":"أندوني إيراولا","Andrea Cambiaso":"أندريا كامبياسو","Andreas Christensen":"أندرياس كريستنسن","Andrej Kramarić":"أندري كراماريتش","Andrey Santos":"أندري سانتوس","Andriy Lunin":"أندري لونين","André Onana":"أندريه أونانا","André-Frank Zambo Anguissa":"أندريه فرانك زامبو أنغيسا","Andy Diouf":"أندي ضيوف","Andy Robertson":"أندرو روبرتسون","Ange-Yoan Bonny":"أنجي يوان بوني","Angel Gomes":"أنجيل غوميز","Angeliño":"أنجيلينو","Anis Ben Slimane":"أنيس بن سليمان","Anis Hadj Moussa":"أنيس حاج موسى","Anis Khemaissia":"أنيس خميسية","Ante Budimir":"أنتي بوديمير","Anthony Elanga":"أنتوني إيلانغا","Anthony Mandrea":"أنتوني ماندريا","Antoine Griezmann":"أنطوان غريزمان","Antoine Semenyo":"أنطوان سيمينيو","Anton Stach":"أنطون ستاخ","Antonio Rüdiger":"أنطونيو روديغر","Archie Gray":"آرشي غراي","Arda Güler":"أردا غولر","Ardon Jashari":"أردون جاشاري","Arkadiusz Milik":"أركاديوش ميليك","Artem Dovbyk":"أرتيم دوفبيك","Arthur Theate":"آرثر ثيت","Assane Diao":"أساني دياو","Aurélien Tchouaméni":"أوريلين تشواميني","Axel Disasi":"أكسيل ديساسي","Ayden Heaven":"آيدن هيفن","Ayman Yahya":"أيمن يحيى","Aymen Dahmen":"أيمن دحمان","Aymen Mahious":"أيمن محيوس","Aymeric Laporte":"إيميرك لابورت","Ayoub Abdellaoui":"أيوب عبد اللاوي","Ayoub El Kaabi":"أيوب الكعبي","Ayoub Ghezala":"أيوب غزالة","Ayyoub Bouaddi":"أيوب بوعدي","Azzedine Ounahi":"عز الدين أوناحي","Aïssa Boudechicha":"عيسى بودشيشة","Aïssa Laïdouni":"عيسى العيدوني","Aïssa Mandi":"عيسى ماندي","Baghdad Bounedjah":"بغداد بونجاح","Bara Sapoko Ndiaye":"بارا سابوكو ندياي","Bart Verbruggen":"بارت فيربروغين","Bazoumana Touré":"بازومانا توريه","Benjamin Pavard":"بنجامين بافار","Benjamin Šeško":"بنيامين شيشكو","Benoît Badiashile":"بينوا بادياشيلي","Bernardo Silva":"برناردو سيلفا","Bilal El Khannouss":"بلال الخنوس","Billel Messaoudi":"بلال مسعودي","Billy Gilmour":"بيلي غيلمور","Boubacar Kamara":"أبو بكر كامارا","Boulaye Dia":"بولايي ديا","Bradley Barcola":"برادلي باركولا","Brahim Díaz":"إبراهيم دياز","Brandon Austin":"براندون أوستين","Brandon Mechele":"براندون ميشيل","Brian Fariñas":"بريان فاريناس","Brian Madjo":"برايان مادجو","Bruno Fernandes":"برونو فرنانديز","Bruno Guimarães":"برونو غيمارايش","Bruno Génésio":"برونو جينيسيو","Bryan Cristante":"برايان كريستانتي","Bryan Mbeumo":"بريان مبيومو","Bryan Zaragoza":"بريان ثاراغوثا","Bukayo Saka":"بوكايو ساكا","Calvin Ramsay":"كالفين رامزي","Cameron Archer":"كاميرون آرتشر","Carles Martínez Novell":"كارليس مارتينيز نوفيل","Carlo Pinsoglio":"كارلو بنسوليو","Carlos Baleba":"كارلوس باليبا","Carlos Espí":"كارلوس إسبي","Carney Chukwuemeka":"كارني تشوكويميكا","Casper Tengstedt":"كاسبر تنغستيد","Chahreddine Boukholda":"شهر الدين بوخلدة","Charles De Ketelaere":"تشارلز دي كاتيلايير","Chido Obi":"تشيدو أوبي","Chouaib Keddad":"شعيب كداد","Chouaïb Keddad":"شعيب كداد","Chris Führich":"كريس فيهريش","Christian Pulisic":"كريستيان بوليسيتش","Christopher Nkunku":"كريستوفر نكونكو","Christos Tzolis":"كريستوس تزوليس","Claudio Echeverri":"كلاوديو إتشيفيري","Clément Lenglet":"كليمان لينغليه","Cody Gakpo":"كودي غاكبو","Cole Palmer":"كول بالمر","Conor Bradley":"كونور برادلي","Conor Gallagher":"كونور غالاغر","Cristhian Mosquera":"كريستيان موسكيرا","Cristian Chivu":"كريستيان كيفو","Cristian Romero":"كريستيان روميرو","Cristiano Ronaldo":"كريستيانو رونالدو","Crysencio Summerville":"كريسينسيو سامرفيل","Cyril Ngonge":"سيريل نغونغي","Dan Burn":"دان بورن","Dani Olmo":"داني أولمو","Daniel Maldini":"دانييل مالديني","Daniel Svensson":"دانيال سفينسون","Daniel Yáñez":"دانييل يانيز","Daniele Rugani":"دانييلي روغاني","Danilo Pereira":"دانيلو بيريرا","Danny Welbeck":"داني ويلبيك","Darwin Núñez":"داروين نونيز","Dastan Satpayev":"داستان ساتباييف","David Neres":"دافيد نيريس","David Raum":"ديفيد راوم","David Raya":"دافيد رايا","Davide Frattesi":"دافيدي فراتيسي","Dayot Upamecano":"دايو أوباميكانو","Dean Huijsen":"دين هاوسن","Declan Rice":"ديكلان رايس","Dejan Kulusevski":"ديان كولوسيفسكي","Denzel Dumfries":"دينزل دومفريس","Derek Cornelius":"ديريك كورنيليوس","Destiny Udogie":"ديستيني أودوجي","Devyne Rensch":"ديفين رينش","Diant Ramaj":"ديانت راماج","Diego Coppola":"دييغو كوبولا","Diego Maradona":"دييغو مارادونا","Diego Moreira":"دييغو موريرا","Diego Simeone":"دييغو سيميوني","Diogo Costa":"ديوغو كوستا","Diogo Dalot":"ديوغو دالوت","Diogo Jota":"ديوغو جوتا","Dion Lopy":"ديون لوبي","Divin Mubama":"ديفين موباما","Djed Spence":"جد سبينس","Dodi Lukébakio":"دودي لوكيباكيو","Dominic Calvert-Lewin":"دومينيك كالفيرت ليوين","Dominic Solanke":"دومينيك سولانكي","Dominik Greif":"دومينيك غرايف","Dominik Kotarski":"دومينيك كوتارسكي","Dominik Livaković":"دومينيك ليفاكوفيتش","Dominik Szoboszlai":"دومينيك سوبوسلاي","Donyell Malen":"دونيل مالين","Douglas Luiz":"دوغلاس لويز","Douglas Luiz Soares de Paulo":"دوغلاس لويز","Dro Fernández":"درو فرنانديز","Dušan Vlahović":"دوشان فلاهوفيتش","Dávid Hancko":"دافيد هانكو","Désiré Doué":"ديزيريه دويه","Eberechi Eze":"إيبيريتشي إيزي","Eder Aller":"إيدر ألير","Edmond Tapsoba":"إدموند تابسوبا","Edon Zhegrova":"إيدون جيغروفا","Eduardo Camavinga":"إدواردو كامافينغا","El Hadji Malick Diouf":"الحاج مالك ضيوف","El Mahdy Soliman":"مهدي سليمان","Elias Achouri":"إلياس عاشوري","Elias Benkara":"إلياس بن قارة","Eliesse Ben Seghir":"إلياس بن صغير","Elliot Anderson":"إليوت أندرسون","Emam Ashour":"إمام عاشور","Emerson Palmieri":"إيمرسون بالميري","Emiliano Buendía":"إميليانو بوينديا","Emiliano Martínez":"إيميليانو مارتينيز","Emmanuel Emegha":"إيمانويل إيميغا","Emre Can":"إمري جان","Endrick":"إندريك","Enzo Fernández":"إنزو فرنانديز","Enzo Maresca":"إنزو ماريسكا","Equi Fernández":"إيزيكيل فرنانديز","Erling Haaland":"إيرلينغ هالاند","Ernest Nuamah":"إرنست نواما","Ernest Poku":"إرنست بوكو","Esteban Lepaul":"إستيبان لوبول","Ethan Nwaneri":"إيثان نوانيري","Evan Ndicka":"إيفان نديكا","Evann Guessand":"إيفان غويساند","Exequiel Palacios":"إكسيكييل بالاسيوس","Ezri Konsa":"إزري كونسا","Fabian Schär":"فابيان شير","Fabio Miretti":"فابيو ميريتي","Fabián Ruiz":"فابيان رويز","Facundo Medina":"فاكوندو ميدينا","Faisal Al-Ghamdi":"فيصل الغامدي","Farhah Al-Shamrani":"فرحة الشمراني","Farid Boulaya":"فريد بولاية","Farid Chaâl":"فريد شعال","Farid El Melali":"فريد الملالي","Faris Abdi":"فارس عابدي","Farès Chaïbi":"فارس شايبي","Fawaz Al-Sqoor":"فواز الصقور","Federico Chiesa":"فيديريكو كييزا","Federico Dimarco":"فيديريكو ديماركو","Federico Gatti":"فيديريكو غاتي","Federico Valverde":"فيديريكو فالفيردي","Felix Nmecha":"فيليكس نميتشا","Ferjani Sassi":"فرجاني ساسي","Ferland Mendy":"فيرلاند ميندي","Fermín López":"فيرمين لوبيز","Ferran Torres":"فيران توريس","Fikayo Tomori":"فيكايو توموري","Filip Jörgensen":"فيليب يورجنسن","Finn Dahmen":"فين دحمان","Florian Wirtz":"فلوريان فيرتز","Francesco Acerbi":"فرانشيسكو أتشيربي","Francesco Camarda":"فرانشيسكو كامردا","Francisco Conceição":"فرانسيسكو كونسيساو","Francisco Trincão":"فرانسيسكو ترينكاو","Franck Etouga":"فرانك إتوغا","Franco Mastantuono":"فرانكو ماستانتونو","Frank Anguissa":"أندريه فرانك زامبو أنغيسا","Freddie Woodman":"فريدي وودمان","Frenkie de Jong":"فرينكي دي يونغ","Gabriel Jesus":"غابرييل جيسوس","Gabriel Magalhães":"غابرييل ماغالهايس","Gabriel Martinelli":"غابرييل مارتينيلي","Gabriel Moscardo":"غابرييل موسكاردو","Gabriel Slonina":"غابرييل سلونينا","Gavi":"غافي","Geoffrey Kondogbia":"جيفري كوندوغبيا","George Ilenikhena":"جورج إلينيخينا","Georginio Wijnaldum":"جورجينيو فينالدوم","Geovany Quenda":"جيوفاني كيندا","Gerónimo Rulli":"جيرونيمو رولي","Gessime Yassine":"ياسين جسيم","Gian Piero Gasperini":"جيان بييرو غاسبيريني","Gianluca Mancini":"جيانلوكا مانشيني","Gianluca Prestianni":"جيانلوكا بريستياني","Gianluca Scamacca":"جيانلوكا سكاماكا","Gianluigi Donnarumma":"جانلويجي دوناروما","Giannis Konstantelias":"يانيس كونستانتيلياس","Giorgi Mamardashvili":"جيورجي مامارداشفيلي","Giorgio Scalvini":"جورجيو سكالفيني","Giovani Lo Celso":"جيوفاني لو سيلسو","Giovanni Di Lorenzo":"جيوفاني دي لورينزو","Giovanni Leoni":"جيوفاني ليوني","Giuliano Simeone":"جوليانو سيميوني","Gonçalo Inácio":"غونسالو إيناسيو","Gonçalo Ramos":"غونسالو راموس","Gregor Kobel":"غريغور كوبل","Guglielmo Vicario":"غولييلمو فيكاريو","Gustavo Varela":"غوستافو فاريلا","Guus Til":"جوس تيل","Guéla Doué":"غويلا دويه","Hadi Al-Hourani":"هادي الحوراني","Haissem Hassan":"هيثم حسن","Haithem Loucif":"هيثم لوصيف","Hakan Calhanoglu":"هاكان تشالهانوغلو","Hakan Çalhanoğlu":"هاكان تشالهانوغلو","Hakim Ziyech":"حكيم زياش","Hamad Al-Yami":"حمد اليامي","Hamada Sedki":"حمادة صدقي","Hamed Al-Ghamdi":"حامد الغامدي","Hamed Al-Shanqiti":"حامد الشنقيطي","Hamed Traorè":"حامد تراوري","Hamza Abdelkarim":"حمزة عبد الكريم","Hamza Alaa":"حمزة علاء","Hamza Rafia":"حمزة رفيعة","Hans Vanaken":"هانز فاناكن","Hansi Flick":"هانزي فليك","Haroune Camara":"هارون كمارا","Harrison Ashby":"هاريسون أشبي","Harry Amass":"هاري أماس","Harry Kane":"هاري كين","Harry Maguire":"هاري ماغواير","Harvey Barnes":"هارفي بارنيس","Harvey Elliott":"هارفي إليوت","Hassan Al-Tambakti":"حسان تمبكتي","Hassan Kadesh":"حسن كادش","Hayder Abdulkareem":"حيدر عبد الكريم","Hazem Mastouri":"حازم المستوري","Henrikh Mkhitaryan":"هنريخ مخيتاريان","Hicham Boudaoui":"هشام بوداوي","Himad Abdelli":"حيماد عبدلي","Hossam Abdelmaguid":"حسام عبد المجيد","Hossam Ashraf":"حسام أشرف","Houcine Benayada":"حسين بن عيادة","Houssam Ghacha":"حسام الدين غشة","Houssem Aouar":"حسام عوار","Houssem Tka":"حسام تقا","Hugo Ekitike":"هوغو إيكيتيكي","Hugo Souza":"هوغو سوزا","Hussein Ammouta":"الحسين عموتة","Hussein El Shahat":"حسين الشحات","Ian Maatsen":"إيان ماتسين","Ibrahim Adel":"إبراهيم عادل","Ibrahim Maza":"إبراهيم مازة","Ibrahim Mbaye":"إبراهيم مباي","Ibrahima Konaté":"إبراهيما كوناتي","Idrissa Gueye":"إدريسا غي","Igor Matanović":"إيغور ماتانوفيتش","Igor Paixão":"إيغور بايشاو","Ilan Kebbal":"إيلان قبال","Ilias Akhomach":"إلياس أخوماش","Iliman Ndiaye":"إليمان ندياي","Illan Meslier":"إيلان ميلييه","Illia Zabarnyi":"إيليا زابارني","Ilyes Chetti":"إلياس شتي","Imadeddine Azzi":"عماد الدين عزي","Ismael Saibari":"إسماعيل صيباري","Ismaël Bennacer":"إسماعيل بن ناصر","Ismaël Gharbi":"إسماعيل الغربي","Ivan Perišić":"إيفان بيريشيتش","Ivan Provedel":"إيفان بروفيديل","Ivor Pandur":"إيفور باندور","Iván Fresneda":"إيفان فريسنيدا","Iñigo Martínez":"إينيغو مارتينيز","Jack Grealish":"جاك غريليش","Jacob Murphy":"جاكوب ميرفي","Jacob Ramsey":"جاكوب رامزي","Jamal Musiala":"جمال موسيالا","James Maddison":"جيمس ماديسون","James Trafford":"جيمس ترافورد","Jamie Gittens":"جيمي جيتنز","Jan Oblak":"يان أوبلاك","Jan Paul van Hecke":"يان باول فان هيكي","Jan-Carlo Simić":"جان كارلو سيميتش","Janis Blaswich":"يانيس بلاسفيتش","Jaouen Hadjam":"جوين حجام","Jarell Quansah":"جاريل كوانساه","Jarrad Branthwaite":"جاراد برانثويت","Jean Butez":"جان بوتيز","Jeffrey de Lange":"جيفري دي لانج","Jens Cajuste":"ينس كايوستي","Jens Wissing":"ينس فيسنغ","Jeremie Frimpong":"جيريمي فريمبونغ","Jesper Lindstrøm":"جيسبر ليندستروم","Jesse Bisiwu":"جيسي بيسيوو","Jesús Fortea":"خيسوس فورتيا","Jhon Durán":"جون دوران","Jhon Lucumí":"جون لوكومي","Joan Garcia":"جوان غارسيا","Joane Gadou":"جوان غادو","Joaquin Seys":"خواكين سيس","Jobe Bellingham":"جوب بيلينغهام","Joe Gomez":"جو غوميز","Joe Willock":"جوزيف ويلوك","Joelinton":"جويلينتون","Joey Veerman":"جوي فيرمان","Johan Manzambi":"يوهان مانزامبي","John McGinn":"جون مكجين","John Stones":"جون ستونز","Johnny Cardoso":"جوني كاردوسو","Jonas Hofmann":"يوناس هوفمان","Jonas Urbig":"يوناس أوربيغ","Jonathan Burkardt":"جوناثان بوركارد","Jonathan David":"جوناثان ديفيد","Jonathan Tah":"يوناتان تاه","Jordan Henderson":"جوردان هندرسون","Jordan Pickford":"جوردان بيكفورد","Jorge Cestero":"خورخي سيسترو","Jorrel Hato":"يوريل هاتو","Josep Martínez":"جوسيب مارتينيز","Josh Acheampong":"جوش أتشيمبونغ","Josh Wilson-Esbrand":"جوش ويلسون إسبراند","Josha Vagnoman":"يوزوا فاغنومان","Joshua Kimmich":"يوشوا كيميش","Joshua Zirkzee":"جوشوا زيركزي","Josip Stanišić":"يوسيب ستانيشيتش","Josip Šutalo":"جوسيب سوتالو","José María Giménez":"خوسيه خيمينيز","José Mourinho":"جوزيه مورينيو","João Cancelo":"جواو كانسيلو","João Félix":"جواو فيليكس","João Neves":"جواو نيفيش","João Palhinha":"جواو بالينيا","Joško Gvardiol":"يوشكو غفارديول","Juan Musso":"خوان موسو","Jude Bellingham":"جود بيلينغهام","Jules Koundé":"جول كوندي","Julian Brandt":"يوليان براندت","Julian Ryerson":"جوليان رايرسون","Julián Alvarez":"خوليان ألفاريز","Julián Álvarez":"خوليان ألفاريز","Jurriën Timber":"يورين تيمبر","Jérémie Boga":"جيريمي بوجا","Jérémy Doku":"جيريمي دوكو","Jérémy Jacquet":"جيريمي جاكيت","Kai Havertz":"كاي هافيرتز","Kaide Gordon":"كايد جوردون","Kaio César":"كايو سيزار","Kalidou Koulibaly":"كاليدو كوليبالي","Kalvin Phillips":"كالفين فيليبس","Kamil Grabara":"كاميل غرابارا","Karim Adeyemi":"كريم أديمي","Karim Benzema":"كريم بنزيما","Karim El Debes":"كريم الدبيس","Karim Fouad":"كريم فؤاد","Karim Hafez":"كريم حافظ","Karl Darlow":"كارل دارلو","Kenan Yıldız":"كنان يلدز","Kennet Eichhorn":"كينيت آيكهورن","Kepa Arrizabalaga":"كيبا أريزابالاغا","Kerim Alajbegović":"كريم ألايبغوفيتش","Kevin Danso":"كيفن دانسو","Kevin De Bruyne":"كيفن دي بروين","Kevin Schade":"كيفن شايد","Khaled Ben Yahia":"خالد بن يحيى","Khalil Ayari":"خليل العياري","Khvicha Kvaratskhelia":"خفيتشا كفاراتسخيليا","Khéphren Thuram":"كيفرين تورام","Kingsley Coman":"كينغسلي كومان","Kobbie Mainoo":"كوبي ماينو","Koke":"كوكي","Koni De Winter":"كوني دي فينتر","Konrad Laimer":"كونراد لايمر","Konstantinos Karetsas":"كونستانتينوس كاريتساس","Konstantinos Koulierakis":"كونستانتينوس كوليراكيس","Kostas Tsimikas":"كوستاس تسيميكاس","Kouceila Boualia":"كسيلة بوعالية","Kristijan Jakić":"كريستيان جاكيتش","Kristjan Asllani":"كريستيان أسلاني","Kylian Mbappé":"كيليان مبابي","Lahlou Akhrib":"لحلو أخريب","Lamare Bogarde":"لامار بوغارد","Lamine Camara":"لامين كامارا","Lamine N'Diaye":"لامين ندياي","Lamine Yamal":"لامين يامال","Larbi Tabti":"العربي تابتي","Lassine Sinayoko":"لاسين سينايوكو","Lautaro Martínez":"لاوتارو مارتينيز","Leandro Trossard":"لياندرو تروسار","Lee Kang-in":"لي كانغ إن","Lennart Karl":"لينارت كارل","Leny Yoro":"ليني يورو","Leon Goretzka":"ليون غوريتسكا","Leonardo Balerdi":"ليوناردو باليردي","Leonardo Spinazzola":"ليوناردو سبينازولا","Levi Colwill":"ليفي كولويل","Lewis Miley":"لويس مايلي","Lionel Messi":"ليونيل ميسي","Lisandro Martínez":"ليساندرو مارتينيز","Lloyd Kelly":"لويد كيلي","Lorenzo Lucca":"لورينزو لوكا","Lorenzo Pellegrini":"لورينزو بيليغريني","Lorenzo Sgarbi":"لورينزو سيجاربي","Lovro Majer":"لوفرو ماير","Loïc Badé":"لويك بادي","Loïs Openda":"لويس أوبندا","Luca Zidane":"لوكا زيدان","Lucas Beraldo":"لوكاس بيرالدو","Lucas Bergvall":"لوكاس بيرغفال","Lucas Chevalier":"لوكاس شوفالييه","Lucas Da Cunha":"لوكاس دا كونا","Lucas Digne":"لوكاس ديني","Lucas Hernandez":"لوكاس هيرنانديز","Lucas Vázquez":"لوكاس فاسكيز","Luciano Spalletti":"لوتشانو سباليتي","Luis Díaz":"لويس دياز","Luis Enrique":"لويس إنريكي","Luka Jović":"لوكا يوفيتش","Luka Modrić":"لوكا مودريتش","Luka Sučić":"لوكا سوتشيتش","Luka Vušković":"لوكا فوسكوفيتش","Luke Shaw":"لوك شاو","Lukáš Horníček":"لوكاش هورنيتشيك","Maarten Vandevoordt":"مارتن فانديفوردت","Maghnes Akliouche":"ماغنيس أكليوش","Mahamadou Doumbia":"محمدو دومبيا","Mahmoud Bentayg":"محمود بنتايك","Mahmoud Hamdy":"محمود الونش","Mahmoud Saber":"محمود صابر","Mahmoud Trézéguet":"تريزيغيه","Majed Qasheesh":"ماجد قشيش","Malang Sarr":"مالانغ سار","Malick Fofana":"مالك فوفانا","Malick Thiaw":"مالك ثياو","Malik Tillman":"مالك تيلمان","Malo Gusto":"مالو غوستو","Mamadou Sarr":"مامادو سار","Mandela Keita":"مانديلا كيتا","Manu Koné":"مانو كوني","Manuel Akanji":"مانويل أكانجي","Manuel Locatelli":"مانويل لوكاتيلي","Manuel Neuer":"مانويل نوير","Marash Kumbulla":"ماراش كومبولا","Marc Bernal":"مارك بيرنال","Marc Casadó":"مارك كاسادو","Marc Cucurella":"مارك كوكوريا","Marc Guéhi":"مارك غيهي","Marc Pubill":"مارك بوبيل","Marc-André ter Stegen":"مارك أندريه تير شتيغن","Marc-Vivien Foé":"مارك فيفيان فويه","Marcel Sabitzer":"مارسيل سابيتسر","Marco Bizot":"ماركو بيزوت","Marco Carnesecchi":"ماركو كارنيسكي","Marco Pašalić":"ماركو باشاليتش","Marcos Llorente":"ماركوس يورينتي","Marcos Senesi":"ماركوس سينيسي","Marcus Bettinelli":"ماركوس بتينلي","Marcus Rashford":"ماركوس راشفورد","Marcus Thuram":"ماركوس تورام","Marin Pongračić":"مارين بونغراتشيتش","Mario Gila":"ماريو غيلا","Mario Hermoso":"ماريو هيرموسو","Mario Mitaj":"ماريو ميتاي","Mario Pašalić":"ماريو باشاليتش","Mark Flekken":"مارك فليكين","Marquinhos":"ماركينيوس","Marten de Roon":"مارتن دي رون","Martin Baturina":"مارتن باتورينا","Martin Dúbravka":"مارتن دوبرافكا","Martin Terrier":"مارتن تيريير","Martin Ødegaard":"مارتن أوديغارد","Martín Zubimendi":"مارتن زوبيميندي","Marwan Al-Sahafi":"مروان الصحفي","Marwan Attia":"مروان عطية","Marwane Saâdane":"مروان سعدان","Mason Mount":"ماسون ماونت","Massimiliano Allegri":"ماسيميليانو أليغري","Mateo Kovačić":"ماتيو كوفاتشيتش","Matheus Cunha":"ماتيوس كونيا","Matheus Martinelli":"ماتيوس مارتينيلي","Matheus Nunes":"ماتيوس نونيز","Mathys Tel":"ماتيس تيل","Mathías Olivera":"ماتياس أوليفيرا","Matias Fernandez-Pardo":"ماتياس فرنانديز باردو","Matteo Gabbia":"ماتيو غابيا","Matteo Politano":"ماتيو بوليتانو","Matteo Ruggeri":"ماتيو روجيري","Matthias Jaissle":"ماتياس يايسله","Matthijs de Ligt":"ماتيس دي ليخت","Matty Cash":"ماتي كاش","Matvei Safonov":"ماتفي سافونوف","Matvey Safonov":"ماتفي سافونوف","Matías Soulé":"ماتياس سولي","Mauro Júnior":"ماورو جونيور","Max Dowman":"ماكس داومان","Maxence Lacroix":"ماكسونس لاكروا","Maxim De Cuyper":"مكسيم دي كويبر","Maximilian Beier":"ماكسيميليان باير","Maximilian Mittelstädt":"مكسيمليان ميتلشتيت","Mehdi Boudjemaa":"مهدي بوجمعة","Melvin Mastil":"ملفين ماستيل","Merouane Zerrouki":"مروان زروقي","Messala Merbah":"ميسالا مرباح","Michael Carrick":"مايكل كاريك","Michael Kayode":"مايكل كايودي","Michael Olise":"مايكل أوليسيه","Michele Di Gregorio":"ميكيلي دي غريغوريو","Micky van de Ven":"ميكي فان دي فان","Mika Godts":"ميكا غودتس","Mike Maignan":"مايك ماينيان","Mike Penders":"مايك بندرس","Mikel Arteta":"ميكل أرتيتا","Mikel Merino":"ميكيل ميرينو","Mikel Oyarzabal":"ميكيل أويارزابال","Mikey Moore":"مايكي مور","Mile Svilar":"ميل سفيلار","Milos Kerkez":"ميلوش كيركيز","Mohamed Abdelmonem":"محمد عبد المنعم","Mohamed Alaa":"محمد علاء","Mohamed Ali Ben Hammouda":"محمد علي بن حمودة","Mohamed Ali Ben Romdhane":"محمد علي بن رمضان","Mohamed Amine Ben Hamida":"محمد أمين بن حميدة","Mohamed Amine Madani":"محمد أمين مدني","Mohamed Amoura":"محمد الأمين عمورة","Mohamed Belloumi":"محمد بلومي","Mohamed Benkhemassa":"محمد بن خماسة","Mohamed El Shenawy":"محمد الشناوي","Mohamed Hany":"محمد هاني","Mohamed Idir Hadid":"محمد إيدير حديد","Mohamed Islam Belkhir":"محمد إسلام بالخير","Mohamed Kader Meïté":"محمد قادر ميتي","Mohamed Kanno":"محمد كنو","Mohamed Nasraoui":"محمد نصراوي","Mohamed Reda Boumechra":"محمد رضا بومشرا","Mohamed Réda Hamidi":"محمد رضا حميدي","Mohamed Salah":"محمد صلاح","Mohamed Seha":"محمد سيحا","Mohamed Sherif":"محمد شريف","Mohamed Simakan":"محمد سيماكان","Mohammed Al-Owais":"محمد العويس","Mohammed Al-Rubaie":"محمد الربيعي","Mohammed Barnawi":"محمد برناوي","Mohammed Benkhemassa":"محمد بن خماسة","Mohammed Kudus":"محمد قدوس","Mohammed Mahzari":"محمد محزري","Mohammed Maran":"محمد مران","Mohanad Lasheen":"مهند لاشين","Moisés Caicedo":"مويسيس كايسيدو","Monsef Bakrar":"منصف بقرار","Montassar Talbi":"منتصر الطالبي","Morgan Gibbs-White":"مورغان جيبس وايت","Morgan Rogers":"مورغان روجرز","Morten Hjulmand":"مورتن هيولماند","Mory Diaw":"موري دياو","Moslem Anatouf":"مسلم أناتوف","Mostafa El Zenary":"مصطفى الزناري","Mostafa Mohamed":"مصطفى محمد","Mostafa Shobeir":"مصطفى شوبير","Mostafa Ziko":"مصطفى زيكو","Mostapha Bott":"مصطفى بوط","Moteb Al-Harbi":"متعب الحربي","Mouhib Chamakh":"مهيب الشامخ","Moussa Diaby":"موسى ديابي","Moussa Niakhaté":"موسى نياخاتي","Moutaz Neffati":"معتز نفاتي","Muath Faqeehi":"معاذ فقيهي","Mudasiru Salifu":"موداسيرو ساليفو","Muhannad Al-Shanqeeti":"مهند الشنقيطي","Mukhtar Ali":"مختار علي","Munir Mohamedi":"منير محمدي","Murad Hawsawi":"مراد هوساوي","Mykhailo Mudryk":"ميخايلو مودريك","Myles Lewis-Skelly":"مايلز لويس سكيلي","N'Golo Kanté":"نغولو كانتي","Nabil Bentaleb":"نبيل بن طالب","Nabil Maâloul":"نبيل معلول","Nader Al-Sharari":"نادر الشراري","Nadiem Amiri":"نديم أميري","Nahuel Molina":"ناهويل مولينا","Naoufel El Hannach":"نوفل الحناش","Nasser Al-Dawsari":"ناصر الدوسري","Nasser Mansi":"ناصر منسي","Nathan Aké":"ناثان أكي","Nathan Ngoy":"ناثان نغويي","Nathan Tella":"ناثان طلا","Nawaf Al-Aqidi":"نواف العقيدي","Nawaf Boushal":"نواف بوشل","Nayef Aguerd":"نايف أكرد","Neal Maupay":"نيال موباي","Neil El Aynaoui":"نائل العيناوي","Nejc Gradišar":"نيتس غراديشار","Neymar":"نيمار","Niccolò Pisilli":"نيكولو بيزيلي","Nick Woltemade":"نيك فولتيماده","Nico O'Reilly":"نيكو أورايلي","Nico Paz":"نيكو باز","Nico Schlotterbeck":"نيكو شلوتربيك","Nico Williams":"نيكو ويليامز","Nicolas Jackson":"نيكولاس جاكسون","Nicolas Raskin":"نيكولاس راسكين","Nicolás Otamendi":"نيكولاس أوتامندي","Nicolás Tagliafico":"نيكولاس تاغليافيكو","Nicolò Barella":"نيكولو باريلا","Nicolò Fagioli":"نيكولو فاجيولي","Nikita Contini":"نيكيتا كونتيني","Niklas Lomb":"نيكلاس لومب","Niko Kovač":"نيكو كوفاتش","Nikola Vlašić":"نيكولا فلاشيتش","Noa Lang":"نوا لانغ","Noah Atubolu":"نوا أتوبولو","Noah Mbamba":"نواه مبامبا","Nobel Mendy":"نوبل ميندي","Noni Madueke":"نوني مادويكي","Nouh Mohamed El Abd":"نوح محمد العبد","Noussair Mazraoui":"نصير مزراوي","Nuno Tavares":"نونو تافاريس","Obed Vargas":"أوبيد فارغاس","Oday Dabbagh":"عدي الدباغ","Odysseas Vlachodimos":"أوديسياس فلاكوديموس","Oliwier Zych":"أوليفير زيخ","Ollie Watkins":"أولي واتكينز","Omar AbdulAziz":"عمر عبد العزيز","Omar El Saaiy":"عمر الساعي","Omar Gaber":"عمر جابر","Omar Marmoush":"عمر مرموش","Omar Moawad":"عمر معوض","Omari Hutchinson":"أوماري هاتشينسون","Osama Faisal":"أسامة فيصل","Oualid Malki":"وليد المالكي","Ousmane Dembélé":"عثمان ديمبيلي","Oussama Benbot":"أسامة بن بوط","Oussama Targhalline":"أسامة ترغلين","Pape Gueye":"باب غي","Pape Matar Sarr":"باب ماتار سار","Patrick Dorgu":"باتريك دورغو","Patrick Drewes":"باتريك دريفس","Patrik Schick":"باتريك شيك","Pau Cubarsí":"باو كوبارسي","Pau Torres":"باو توريس","Paulo Dybala":"باولو ديبالا","Pedri":"بيدري","Pedro Neto":"بيدرو نيتو","Pedro Porro":"بيدرو بورو","Pep Chavarría":"بيب شافاريا","Pervis Estupiñán":"بيرفيس إستوبينيان","Petar Musa":"بيتر موسى","Petar Sučić":"بيتار سوتشيتش","Phil Foden":"فيل فودين","Pierluigi Gollini":"بييرلويجي جوليني","Piero Hincapié":"بييرو هينكابي","Pierre Kalulu":"بيير كالولو","Pierre-Emile Højbjerg":"بيير-إيميل هويبيرغ","Pietro Terracciano":"بيترو تيراكيانو","Pio Esposito":"بيو إسبوزيتو","Piotr Zieliński":"بيوتر زيلينسكي","Predrag Rajković":"بريدراغ رايكوفيتش","Quinten Timber":"كونتين تيمبير","Radu Drăgușin":"رادو دراجوشين","Rafa Marín":"رافا مارين","Rafael Leão":"رافائيل لياو","Raffaele Di Gennaro":"رافاييل دي جينارو","Rafik Belghali":"رفيق بلغالي","Raghed Al-Najjar":"راغد النجار","Rakan Kaabi":"راكان كعبي","Ramiz Zerrouki":"رامز زروقي","Ramy Bensebaini":"رامي بن سبعيني","Ramy Rabia":"رامي ربيعة","Randal Kolo Muani":"راندال كولو مواني","Raphinha":"رافينيا","Rasmus Højlund":"راسموس هويلوند","Rayan Aït-Nouri":"ريان آيت نوري","Rayan Cherki":"ريان شرقي","Rayan Elloumi":"ريان اللومي","Rayane Mahrouz":"ريان محروز","Reda Benchaa":"رضا بن شاعة","Reda Slim":"رضا سليم","Redouane Halhal":"رضوان حلحال","Reece James":"ريس جيمس","Renato Veiga":"ريناتو فيغا","Riad Benayad":"رياض بن عياد","Riccardo Calafiori":"ريكاردو كالافيوري","Richard Ríos":"ريتشارد ريوس","Richarlison":"ريتشارليسون","Rico Lewis":"ريكو لويس","Ridle Baku":"ريدل باكو","Rio Ngumoha":"ريو نغوموها","Riyad Mahrez":"رياض محرز","Robert Andrich":"روبرت أندريش","Robert Lewandowski":"روبرت ليفاندوفسكي","Robert Sánchez":"روبرت سانشيز","Roberto De Zerbi":"روبيرتو دي زيربي","Robin Le Normand":"روبين لو نورماند","Robin Roefs":"روبن روفس","Rodri":"رودري","Rodri Mendoza":"رودري ميندوزا","Rodrigo Bentancur":"رودريغو بنتانكور","Rodrigo De Paul":"رودريغو دي بول","Rodrigo Mendoza":"رودري ميندوزا","Rodrygo":"رودريغو","Roger Fernandes":"روجر فيرنانديز","Rolando Mandragora":"رولاندو ماندراغورا","Romelu Lukaku":"روميلو لوكاكو","Roméo Lavia":"روميو لافيا","Ronald Araújo":"رونالد أراوخو","Roony Bardghji":"روني بردجي","Ross Barkley":"روس باركلي","Ruben Amorim":"روبين أموريم","Ruben Loftus-Cheek":"روبن لوفتوس تشيك","Ruben van Bommel":"روبن فان بوميل","Ryan Gravenberch":"ريان غرافنبيرخ","Réda Halaïmia":"رضا حلايمية","Rúben Dias":"روبن دياز","Rúben Neves":"روبن نيفيز","Saad Al-Mousa":"سعد آل موسى","Saad Al-Nasser":"سعد الناصر","Sabri Ben Hessen":"صبري بن حسن","Sacha Boey":"ساشا بوي","Sadio Mané":"ساديو ماني","Said El Mala":"سعيد الملا","Saleh Al-Shehri":"صالح الشهري","Salem Al-Dawsari":"سالم الدوسري","Salem Al-Najdi":"سالم النجدي","Salifu Mudasiru":"موداسيرو ساليفو","Salim Boukhanchouche":"سليم بوخنشوش","Sam Beukema":"سام بيوكيما","Sami Al-Najei":"سامي النجعي","Samir Chergui":"سمير شرقي","Samir El Mourabet":"سمير المرابط","Samuel Chukwueze":"صامويل تشوكويزي","Samuel Lino":"صموئيل لينو","Samuele Inácio":"صامويل إيناسيو","Samuele Ricci":"صامويلي ريتشي","Samy Chouchane":"سامي شوشان","Samú Costa":"سامو كوستا","Sandro Tonali":"ساندرو تونالي","Santiago Giménez":"سانتياغو خيمينيز","Santiago Simón":"سانتياغو سيمون","Sayfallah Ltaief":"سيف الله لطيف","Saâdi Radouani":"سعدي رضواني","Saïd Benrahma":"سعيد بن رحمة","Saïmon Bouabré":"سايمون بوابري","Scott McTominay":"سكوت مكتوميناي","Sebastian Tounekti":"سيباستيان توناكتي","Sebastiano Esposito":"سيباستيانو إسبوزيتو","Seif Gaafar":"سيف جعفر","Senne Lammens":"سيني لامينز","Senny Mayulu":"سيني مايولو","Serge Gnabry":"سيرج غنابري","Sergej Milinković-Savić":"سيرغي ميلينكوفيتش-سافيتش","Serhou Guirassy":"سرحو غيراسي","Simone Inzaghi":"سيموني إنزاغي","Sofiane Bayazid":"سفيان بايزيد","Sofiane Bouchar":"سفيان بوشار","Sofiane Sidi Ali":"سفيان سيدي علي","Sofyan Amrabat":"سفيان أمرابط","Sohaib Naïr":"صهيب ناير","Soufiane Benjdida":"سفيان بنجديدة","Soufiane El-Faouzi":"سفيان الفوزي","Soufiane Rahimi":"سفيان رحيمي","Stanislav Lobotka":"ستانيسلاف لوبوتكا","Stephane Keller":"ستيفان كيلر","Steven Bergwijn":"ستيفن بيرجوين","Strahinja Pavlović":"ستراهينيا بافلوفيتش","Sultan Al-Ghannam":"سلطان الغنام","Sultan Mandash":"سلطان مندش","Sven Botman":"سفين بوتمان","Sven Ulreich":"زفن أولرايش","Sverre Nypan":"سفير نيبان","Taher Mohamed":"طاهر محمد","Talal Haji":"طلال حاجي","Tammy Abraham":"تامي أبراهام","Tawfik Bentayeb":"توفيق بن الطيب","Taylor Harwood-Bellis":"تايلور هاروود بيليس","Teun Koopmeiners":"تون كوبماينرز","Thiago Pitarch":"تياغو بيتارش","Thibaut Courtois":"تيبو كورتوا","Thomas Lemar":"توماس ليمار","Théo Hernandez":"ثيو هيرنانديز","Tijjani Reijnders":"تيجاني ريندرز","Timothy Castagne":"تيموثي كاستان","Timothy Weah":"تيموثي ويا","Tino Livramento":"تينو ليفرامينتو","Tom Bischof":"توم بيشوف","Tom Heaton":"توم هيتون","Tommaso Baldanzi":"توماسو بالدانزي","Tomás Araújo":"طوماس أراوخو","Toni Fernández":"توني فرنانديز","Tosin Adarabioyo":"توسين أدارابيويو","Trent Alexander-Arnold":"ترينت ألكسندر أرنولد","Trevoh Chalobah":"تريفوه تشالوباه","Trey Nyoni":"تري نيوني","Trézéguet":"تريزيغيه","Tyler Fletcher":"تايلر فلتشر","Tyrone Mings":"تايرون مينغز","Ugo Kadmiri":"أوغو القدميري","Ulisses Garcia":"أوليسيس غارسيا","Unai Emery":"أوناي إيمري","Unai Hernández":"أوناي هيرنانديز","Unai Simón":"أوناي سيمون","Valentín Barco":"فالنتين باركو","Valentín Carboni":"فالنتين كاربوني","Valentín Gómez":"فالنتين غوميز","Vanja Milinković-Savić":"فانيا ميلينكوفيتش سافيتش","Vasilije Adžić":"فاسيلي أدزيتش","Victor Boniface":"فكتور بونيفاس","Victor Lindelöf":"فكتور ليندلوف","Victor Osimhen":"فيكتور أوسيمين","Viktor Gyökeres":"فيكتور غيوكيريس","Vincent Kompany":"فنسنت كومباني","Vinícius Júnior":"فينيسيوس جونيور","Virgil van Dijk":"فيرجيل فان دايك","Vitaly Janelt":"فيتالي جانيلت","Vitinha":"فيتينيا","Vitor Reis":"فيتور ريس","Vítězslav Jaroš":"فيتيزسلاف ياروش","Waldemar Anton":"فالديمار أنتون","Warren Bondo":"وارن بوندو","Warren Zaïre-Emery":"وارن زائير إيمري","Wataru Endo":"واتارو إندو","Weston McKennie":"ويستون ماكيني","William Saliba":"ويليام صليبا","Willian Pacho":"ويليان باتشو","Wilson Odobert":"ويلسون أودوبير","Wojciech Szczęsny":"فويتشيك شتشيسني","Xabi Alonso":"تشابي ألونسو","Xavi Espart":"تشافي إسبارت","Xavi Simons":"تشافي سيمونز","Yan Couto":"يان كوتو","Yan Diomande":"يان ديوماندي","Yan Valery":"يان فاليري","Yann Aurel Bisseck":"يان أوريل بيسيك","Yann Bisseck":"يان أوريل بيسيك","Yann Sommer":"يان زومر","Yannis Lagha":"يانيس لاغا","Yasser Ibrahim":"ياسر إبراهيم","Yassin Marei":"ياسين مرعي","Yassine Bounou":"ياسين بونو","Yassir Zabiri":"ياسر زبيري","Yeremy Pino":"يريمي بينو","Yoane Wissa":"يوان ويسا","Yoram Zague":"يورام زاغي","Youcef Atal":"يوسف عطال","Youcef Izem":"يوسف إيزم","Youcef Laouafi":"يوسف لعوافي","Younes Ebnoutalib":"يونس إبنوطالب","Youri Tielemans":"يوري تيليمانس","Yousef Abu Jalboush":"يوسف أبو جلبوش","Yousri Bouzok":"يسري بوزوق","Youssef Belammari":"يوسف بلعمري","Youssef En-Nesyri":"يوسف النصيري","Youssouf Fofana":"يوسف فوفانا","Yunus Musah":"يونس موسى","Yusuf Akçiçek":"يوسف آق جيجك","Yéremy Pino":"يريمي بينو","Zachary Athekame":"زاكاري أتيكامي","Zakaria Benchaâ":"زكريا بن شاعة","Zakaria Draoui":"زكرياء الدراوي","Zakaria El Ouahdi":"زكرياء الواحدي","Zakaria Naidji":"زكريا نعيجي","Zeki Çelik":"زكي شيليك","Zeno Debast":"زينو ديباست","Zineddine Belaïd":"زين الدين بلعيد","Zinedine Ferhat":"زين الدين فرحات","Zion Suzuki":"زيون سوزوكي","Zizo":"زيزو","Álex Baena":"أليكس باينا","Álex Grimaldo":"ألكس غريمالدو","Álvaro Carreras":"ألفارو كاريراس","Ângelo Gabriel":"أنجيلو غابرييل","Éder Militão":"إيدير ميليتاو","Abdelrahman Magdy":"عبد الرحمان مجدي","Agustín Soria":"أجوستين سوريا","Akram Afif":"أكرم عفيف","Aleksandar Mitrović":"ألكسندر ميتروفيتش","Alessio Romagnoli":"أليسيو رومانولي","Ali Al-Bulaihi":"علي البليهي","Alysson Edward Franco da Rocha":"أليسون إدوارد فرانكو دا روشا دوس سانتوس","Alysson Edward Franco da Rocha dos Santos":"أليسون إدوارد فرانكو دا روشا دوس سانتوس","Alix Vinicius":"أليكس فينيسيوس","Alphadjo Cissè":"ألفادجو سيسيه","Alphadjo Cissé":"ألفادجو سيسيه","Awad Aman":"عواد أمان","Bento":"بينتو","Bento Matheus":"بينتو ماتيوس","Beto Bianchi":"بيتو بيانكي","Boualem Khoukhi":"بوعلام خوخي","Claudinho":"كلاودينيو","Dakonam Ortega Djené":"دجينيه داكونام","Diego Caito":"دييغو كايتو","Diógenes":"ديوغينيس","Diógenes Vinicius da Silva":"ديوغينيس","Djené Dakonam":"دجينيه داكونام","Eljif Elmas":"إليف إلماس","Emmanuel Gómez":"إيمانويل غوميز","Eric Ramires":"إيريك راميريس","Erwan Colas":"أيروان كولاس","Fabinho":"فابينيو","Firas Al-Brikan":"فراس البريكان","Francisco Soares":"تيكينيو سواريس","Francisco das Chagas Soares dos Santos":"تيكينيو سواريس","Franck Kessié":"فرانك كيسي","Galeno":"غالينو","Giovani Henrique":"جيوفاني هنريكي","Guilherme Torres":"غيليرمي توريس","Hashim Ali":"هاشم علي","Hassan Al-Haydos":"حسن الهيدوس","Ivan Toney":"إيفان توني","Jean Vercruysse":"جان فيركريس","Jean-Yves Monimofou":"جان إيف مونيموفو","Jota Silva":"جوتا سيلفا","Juan Cabal":"خوان كابال","Julián Quiñones":"خوليان كينيونيس","Lautaro Blanco":"لاوتارو بلانكو","Lautaro Rivero":"لاوتارو ريفيرو","Lautaruo Rivero":"لاوتارو ريفيرو","Leonardo Ponzio":"ليوناردو بونزيو","Louis Mafouta":"لويس مافوتا","Malcom":"مالكوم","Marcelo Brozović":"مارسيلو بروزوفيتش","Marcos Leonardo":"ماركوس ليوناردو","Mateo Retegui":"ماتيو ريتيغي","Matheus Pereira":"ماتيوس بيريرا","Meshaal Barsham":"مشعل برشم","Mohammed Al-Breik":"محمد البريك","Mohammed Al-Manai":"محمد المناعي","Mohammed Camara":"محمد كامارا","Mohammed Muntari":"محمد مونتاري","Mohammed Waad":"محمد وعد","Nacho Fernández":"ناتشو فرنانديز","Otávio":"أوتافيو","Pau Navarro":"باو نافارو","Paul Mendy":"بول ميندي","Pedro Miguel":"بيدرو ميغيل","Pedro Lima":"بيدرو ليما","Pedro Iarley":"بيدرو ليما","Pedro Iarley Lima":"بيدرو ليما","Rafa Mujica":"رافا موخيكا","Ramires":"راميريس","Ramirez":"راميريس","Renan Lodi":"رينان لودي","Roberto Firmino":"روبرتو فيرمينو","Roger Ibañez":"روجر إيبانيز","Roman Saiss":"رومان سايس","Salah Adel":"صلاح عادل","Salah Adil":"صلاح عادل","Salaheldin Adel Ahmed Alhassan":"صلاح الدين عادل أحمد الحسن","Salaheldin Adil":"صلاح الدين عادل","Salaheldin Adil Ahmed Alhassan":"صلاح الدين عادل أحمد الحسن","Santiago Beltrán":"سانتياغو بيلتران","Seydou Zerbo":"سيدو زيربو","Sia Santiago Beltrán":"سانتياغو بيلتران","Tarek Salman":"طارق سلمان","Tiquinho Soares":"تيكينيو سواريس","Tomás Cuello":"توماس كويلو","Víctor Muñoz":"فكتور مونيوز","Wesley":"ويسلي","Xavi":"تشافي","Xavi Hernández":"تشافي هيرنانديز","Yasser Al-Shahrani":"ياسر الشهراني","Yusuf Abdurisag":"يوسف عبد الرزاق","Rayan Vitor Simplício Rocha":"ريان","Estêvão Willian":"إستيفاو"};
const TEAMS_EXTRA = {"1. FC Heidenheim":"هايدنهايم","1. FC Köln":"كولن","1. FC Union Berlin":"يونيون برلين","AEK Athens":"أيك أثينا","AEK Athens FC":"أيك أثينا","AS FAR":"الجيش الملكي","AS Saint-Étienne":"سانت إتيان","ASO Chlef":"جمعية الشلف","AZ Alkmaar":"ألكمار","Al Ahli SFC":"الأهلي","Al Ahly SC":"الأهلي المصري","Al Ettifaq":"الاتفاق","Al Hilal Omdurman":"الهلال السوداني","Al Hilal SFC":"الهلال","Al Merrikh":"المريخ","Al Nassr FC":"النصر","Al Qadsiah":"القادسية","Al Shabab":"الشباب","Al Taawoun":"التعاون","Al-Ahli":"الأهلي","Al-Hilal":"الهلال","Al-Ittihad":"الاتحاد","Al-Nassr FC":"النصر","Al-Qadsiah":"القادسية","Alavés":"ألافيس","Albania":"ألبانيا","Angers":"أنجيه","Angola":"أنغولا","Atalanta BC":"أتالانتا","Athletic":"أتلتيك بلباو","Athletic Bilbao":"أتلتيك بلباو","Atleti":"أتلتيكو مدريد","Atletico de Madrid":"أتلتيكو مدريد","Atlético de Madrid":"أتلتيكو مدريد","Augsburg":"أوغسبورغ","Auxerre":"أوكسير","BVB":"بوروسيا دورتموند","Bahrain":"البحرين","Barça":"برشلونة","Bayern":"بايرن ميونخ","Bayern München":"بايرن ميونخ","Benin":"بنين","Besiktas":"بشكتاش","Beşiktaş":"بشكتاش","Bodø/Glimt":"بودو غليمت","Bolivia":"بوليفيا","Borussia Mönchengladbach":"بوروسيا مونشنغلادباخ","Bosnia and Herzegovina":"البوسنة والهرسك","Botswana":"بوتسوانا","Brighton and Hove Albion":"برايتون","Burkina Faso":"بوركينا فاسو","CR Belouizdad":"شباب بلوزداد","CR Témouchent":"شباب عين تموشنت","CRB":"شباب بلوزداد","CS Constantine":"شباب قسنطينة","CS Sfaxien":"النادي الصفاقسي","CSC":"شباب قسنطينة","Cabo Verde":"الرأس الأخضر","Cagliari":"كالياري","Cape Verde":"الرأس الأخضر","Celta de Vigo":"سيلتا فيغو","China":"الصين","Club Brugge":"كلوب بروج","Como":"كومو","Como 1907":"كومو","Comoros":"جزر القمر","Congo DR":"الكونغو الديمقراطية","Copenhagen":"كوبنهاغن","Costa Rica":"كوستاريكا","Cote d'Ivoire":"كوت ديفوار","Coventry City":"كوفنتري سيتي","Cremonese":"كريمونيزي","Curaçao":"كوراساو","Czech Republic":"التشيك","Czechia":"التشيك","Côte d'Ivoire":"كوت ديفوار","DR Congo":"الكونغو الديمقراطية","Deportivo Alavés":"ألافيس","Dinamo Zagreb":"دينامو زغرب","Dortmund":"بوروسيا دورتموند","ES Ben Aknoun":"نجم بن عكنون","ES Mostaganem":"ترجي مستغانم","ES Setif":"وفاق سطيف","ES Sétif":"وفاق سطيف","ES Tunis":"الترجي التونسي","ESS":"وفاق سطيف","Elche":"إلتشي","Empoli":"إمبولي","Equatorial Guinea":"غينيا الاستوائية","Espanyol":"إسبانيول","Esperance Tunis":"الترجي التونسي","Espérance de Tunis":"الترجي التونسي","FC Augsburg":"أوغسبورغ","FC Barcelona":"برشلونة","FC Bayern":"بايرن ميونخ","FC Cologne":"كولن","FC Copenhagen":"كوبنهاغن","FC Internazionale Milano":"إنتر ميلان","FC Nantes":"نانت","FC Porto":"بورتو","FC St. Pauli":"سانت باولي","FSV Mainz 05":"ماينز","Fenerbahce":"فنربخشة","Fenerbahçe SK":"فنربخشة","Feyenoord":"فاينورد","Feyenoord Rotterdam":"فاينورد","Finland":"فنلندا","Frankfurt":"آينتراخت فرانكفورت","Freiburg":"فرايبورغ","Frosinone":"فروزينوني","Gabon":"الغابون","Galatasaray SK":"غلطة سراي","Genoa":"جنوى","Georgia":"جورجيا","Gladbach":"بوروسيا مونشنغلادباخ","Greece":"اليونان","Guinea":"غينيا","Haiti":"هايتي","Hamburg":"هامبورغ","Hamburger SV":"هامبورغ","Heidenheim":"هايدنهايم","Hellas Verona":"هيلاس فيرونا","Hoffenheim":"هوفنهايم","Honduras":"هندوراس","Hull City":"هال سيتي","Hungary":"المجر","IR Iran":"إيران","Iceland":"آيسلندا","Inter Miami":"إنتر ميامي","Inter Miami CF":"إنتر ميامي","Inter Milan":"إنتر ميلان","Ipswich Town":"إيبسويتش تاون","Ireland":"أيرلندا","Ittihad":"الاتحاد","Ivory Coast":"كوت ديفوار","JS El Biar":"جمعية الأبيار","JS Kabylie":"شبيبة القبائل","JS Saoura":"شبيبة الساورة","JSK":"شبيبة القبائل","Jamaica":"جامايكا","Juventus FC":"يوفنتوس","Kairat":"كايرات","Kenya":"كينيا","Korea Republic":"كوريا الجنوبية","Kuwait":"الكويت","Köln":"كولن","LASK":"لاسك لينتس","LASK Linz":"لاسك لينتس","LOSC Lille":"ليل","Las Palmas":"لاس بالماس","Le Havre":"لوهافر","Lebanon":"لبنان","Lecce":"ليتشي","Leeds United":"ليدز يونايتد","Leganés":"ليغانيس","Leicester City":"ليستر سيتي","Leipzig":"لايبزيغ","Leverkusen":"باير ليفركوزن","Lille OSC":"ليل","Lorient":"لوريان","MB Rouisset":"مستقبل الرويسات","MC Alger":"مولودية الجزائر","MC El Bayadh":"مولودية البيض","MC Oran":"مولودية وهران","MCA":"مولودية الجزائر","Madagascar":"مدغشقر","Mainz":"ماينز","Mainz 05":"ماينز","Mallorca":"مايوركا","Mamelodi Sundowns":"ماميلودي صنداونز","Man Utd":"مانشستر يونايتد","Metz":"ميتز","Milan":"ميلان","Monza":"مونزا","Mouloudia Alger":"مولودية الجزائر","Mozambique":"موزمبيق","Mönchengladbach":"بوروسيا مونشنغلادباخ","NC Magra":"نجم مقرة","New Zealand":"نيوزيلندا","Newcastle United":"نيوكاسل يونايتد","Niger":"النيجر","Northern Ireland":"أيرلندا الشمالية","Nottm Forest":"نوتنغهام فورست","OGC Nice":"نيس","OL":"ليون","OM":"مارسيليا","Olympiacos":"أولمبياكوس","Olympique Akbou":"أولمبي أقبو","Olympique Lyon":"ليون","Olympique Lyonnais":"ليون","Olympique Marseille":"مارسيليا","Olympique de Marseille":"مارسيليا","Orlando Pirates":"أورلاندو بايرتس","P.S.G.":"باريس سان جيرمان","PSG":"باريس سان جيرمان","Pafos":"بافوس","Panama":"بنما","Paradou":"نادي بارادو","Paradou AC":"نادي بارادو","Paris FC":"باريس إف سي","Paris S-G":"باريس سان جيرمان","Paris S.G.":"باريس سان جيرمان","Paris SG":"باريس سان جيرمان","Paris Saint Germain":"باريس سان جيرمان","Paris Saint-Germain":"باريس سان جيرمان","Paris Saint-Germain F.C.":"باريس سان جيرمان","Paris Saint-Germain FC":"باريس سان جيرمان","Paris St Germain":"باريس سان جيرمان","Paris St-Germain":"باريس سان جيرمان","Parma":"بارما","Pisa":"بيزا","Pyramids":"بيراميدز","Pyramids FC":"بيراميدز","RC Lens":"لانس","RC Strasbourg":"ستراسبورغ","RCD Mallorca":"مايوركا","RS Berkane":"نهضة بركان","Racing Santander":"راسينغ سانتاندير","Raja CA":"الرجاء","Raja Casablanca":"الرجاء","Rayo Vallecano":"رايو فاليكانو","Real Madrid CF":"ريال مدريد","Real Oviedo":"ريال أوفييدو","Real Valladolid":"بلد الوليد","Red Bull Salzburg":"سالزبورغ","Rennes":"رين","Republic of Ireland":"أيرلندا","Romania":"رومانيا","Russia":"روسيا","SL Benfica":"بنفيكا","SSC Napoli":"نابولي","Sabah FC":"صباح","Sabah FK":"صباح","Saint-Étienne":"سانت إتيان","Sassuolo":"ساسولو","Shakhtar Donetsk":"شاختار دونيتسك","Simba SC":"سيمبا","Slavia Prague":"سلافيا براغ","Slovakia":"سلوفاكيا","Slovan Bratislava":"سلوفان براتيسلافا","Slovenia":"سلوفينيا","Southampton":"ساوثهامبتون","Sporting":"سبورتينغ لشبونة","Sporting CP":"سبورتينغ لشبونة","Sporting Lisbon":"سبورتينغ لشبونة","Spurs":"توتنهام","St. Pauli":"سانت باولي","Stade Brestois":"بريست","Stade Malien":"الملعب المالي","Stade Rennais":"رين","Strasbourg":"ستراسبورغ","Stuttgart":"شتوتغارت","Sudan":"السودان","Tanzania":"تنزانيا","Togo":"توغو","Torino":"تورينو","Tottenham Hotspur":"توتنهام","Toulouse":"تولوز","US Biskra":"اتحاد بسكرة","US Lecce":"ليتشي","USM Alger":"اتحاد العاصمة","USM Khenchela":"اتحاد خنشلة","USMA":"اتحاد العاصمة","Udinese":"أودينيزي","Uganda":"أوغندا","Union Berlin":"يونيون برلين","Union Saint-Gilloise":"يونيون سان جيلواز","Uzbekistan":"أوزبكستان","Venezia":"فينيسيا","Venezuela":"فنزويلا","Verona":"هيلاس فيرونا","VfB Stuttgart":"شتوتغارت","VfL Wolfsburg":"فولفسبورغ","Viking":"فيكينغ","Viking FK":"فيكينغ","Werder Bremen":"فيردر بريمن","West Ham United":"وست هام يونايتد","Wolfsburg":"فولفسبورغ","Wolverhampton":"وولفرهامبتون","Wolverhampton Wanderers":"وولفرهامبتون","Wydad AC":"الوداد","Wydad Casablanca":"الوداد","Yemen":"اليمن","Young Africans":"يانغ أفريكانز","Zamalek SC":"الزمالك","Zambia":"زامبيا","Zimbabwe":"زيمبابوي","Étoile du Sahel":"النجم الساحلي","ŠK Slovan Bratislava":"سلوفان براتيسلافا"};
// ===== Team & player name resolution (2026-10-27, user rule "مصيري": never a wrong team/player name) =====
// Order: exact dict -> normalized alias index (accents, punctuation, FC/CF/AFC..., St/Saint, Women/U21) -> KV verified cache (t3:/p3:)
// -> English Wikipedia Arabic langlink -> Wikidata Arabic label -> Arabic Wikipedia search (phonetic check) -> Gemini press spelling (phonetic check)
// -> careful phonetic transliteration (last resort, not cached, logged to KV rev:names). Google-translate meanings are never used for names.
const NM_DROP = new Set(["fc", "cf", "afc", "sfc", "sc", "ac", "as", "ssc", "cd", "ud", "club", "de", "del", "calcio", "football", "futbol", "foot", "the", "and", "fk", "sk", "bk", "ec", "se", "cr", "1907"]); // "and" 2026-11-15: "Bosnia and Herzegovina" == "Bosnia-Herzegovina" — one team; filler word, like "the" + "foot" (2026-11-14)
const NM_W = new Set(["women", "woman", "w", "wfc", "femenino", "feminin", "feminine", "femminile", "frauen", "ladies", "fem"]);
const nmBase = (s) => String(s || "").replace(/ø/g, "o").replace(/Ø/g, "O").replace(/æ/g, "ae").replace(/Æ/g, "Ae").replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/ı/g, "i").replace(/œ/g, "oe")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function teamKey(s) { // -> {k, women, youth}
  let w = nmBase(s).replace(/\((?:penalty|pen|w|women)\)/g, (m) => (/w/.test(m) ? " women " : " ")).replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  let women = false, youth = "";
  w = w.filter((x) => { if (NM_W.has(x)) { women = true; return false; } const u = x.match(/^u(1[5-9]|2[0-3])$/); if (u) { youth = u[1]; return false; } return true; });
  w = w.map((x) => (x === "st" || x === "ste" ? "saint" : x));
  const core = w.filter((x) => !NM_DROP.has(x));
  return { k: (core.length ? core : w).join(" "), raw: w.join(" "), women, youth }; // raw: tokens before NM_DROP (namesake guard)
}
const teamQual = (s) => [...String(s || "").matchAll(/\(([^)]*)\)/g)].map((m) => nmBase(m[1]).replace(/[^a-z0-9]+/g, " ").trim()).filter((q) => q && !/^(penalty|pen|w|women)$/.test(q)).join(" "); // wg10-F04: parenthetical disambiguator — "Estudiantes (RC)" -> "rc", unqualified names -> "" (teamKey strips parentheticals, so same-key siblings need this to stay distinct)
const playerKey = (s) => nmBase(s).replace(/\((?:footballer|soccer)\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean).map((x) => (x === "jr" ? "junior" : x)).join(" ");
const TEAMS_N = {};
function teamIndexAdd(k, v) { const t = teamKey(k); if (t.k && !t.women && !t.youth && !(t.k in TEAMS_N)) TEAMS_N[t.k] = v; }
for (const [k, v] of Object.entries(TEAMS)) teamIndexAdd(k, v);
for (const [k, v] of Object.entries(TEAMS_EXTRA)) { if (!(k in TEAMS)) TEAMS[k] = v; teamIndexAdd(k, v); }
for (const a of ["paris saint germain", "paris sg", "paris s g", "psg", "p s g", "paris saint germain fc", "paris st germain"]) TEAMS_N[teamKey(a).k] = "باريس سان جيرمان"; // PSG: one spelling only
const BIG_N = new Set([...BIG].map((x) => teamKey(x).k));
const isWomenTeam = (s) => teamKey(s).women;
let BIG_AR = null;
const bigTeam = (s) => { if (!s) return false; if (BIG.has(s)) return true; const t = teamKey(s); if (t.women || t.youth) return false; if (BIG_N.has(t.k)) return true;
  BIG_AR = BIG_AR || new Set([...BIG].map((x) => TEAMS[x]).filter(Boolean)); const a = teamLookup(s); return !!a && BIG_AR.has(a); };
let TEAMS_N_SIZE = 0;
function teamLookup(s) {
  s = (s || "").replace(/\s*\(penalty\)/i, "").trim();
  if (TEAMS[s]) return TEAMS[s];
  const nT = Object.keys(TEAMS).length; if (nT !== TEAMS_N_SIZE) { for (const [k, v] of Object.entries(TEAMS)) teamIndexAdd(k, v); TEAMS_N_SIZE = nT; } // TEAMS grows later (Object.assign)
  const t = teamKey(s); const base = TEAMS_N[t.k];
  if (!base) return null;
  return base + (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "");
}
const PLAYERS_N = {}, SURN = {};
for (const [k, v] of Object.entries({ ...PLAYERS_AR, ...NICK })) {
  const pk = playerKey(k); if (!pk) continue; PLAYERS_N[pk] = v;
  const w = pk.split(" "); if (w.length >= 2) { const s = w[w.length - 1]; (SURN[s] = SURN[s] || []).push({ i: w[0][0], v, full: pk }); }
}
function playerLookup(s) {
  s = (s || "").trim(); if (!s) return null;
  const pk = playerKey(s); if (PLAYERS_N[pk]) return PLAYERS_N[pk];
  const m = s.match(/^((?:[A-Z][a-z]?\.\s*)+)(.+)$/); // "K. Mbappé" -> initial + surname
  const sur = playerKey(m ? m[2] : s).split(" ").pop(); const ini = m ? nmBase(m[1])[0] : null;
  const c = (SURN[sur] || []).filter((x) => !ini || x.i === ini);
  const uniq = [...new Set(c.map((x) => x.v))];
  if (uniq.length === 1 && ini) return uniq[0]; // surname alone is never enough (Konate -> which Konate?)
  return null;
}
// names not resolved here become placeholders {{T:...}} / {{P:name@@team}} resolved by resolveCheap()
const tr = (s) => { s = (s || "").replace(/\s*\(penalty\)/i, "").trim(); const a = teamLookup(s); return a || (/[A-Za-z]/.test(s) ? `{{T:${s}}}` : s); };
const pl = (s, team = "") => { s = (s || "").trim(); const a = playerLookup(s); if (a) return a; return /[A-Za-z]/.test(s) ? `{{P:${s}@@${(team || "").replace(/\s*\(.*?\)/g, "")}}}` : s; };

// --- careful phonetic transliteration with Arabic football-press conventions (last resort only) ---
function translitName(q) {
  const R = [["sch", "ش"], ["tch", "تش"], ["sz", "س"], ["cz", "تش"], ["cs", "تش"], ["zs", "ج"], ["sh", "ش"], ["ch", "تش"], ["th", "ت"], ["ph", "ف"], ["kh", "خ"], ["gh", "غ"], ["dj", "ج"], ["dzh", "ج"],
    ["gn", "ني"], ["ll", "ل"], ["qu", "ك"], ["ck", "ك"], ["ou", "و"], ["oo", "و"], ["ee", "ي"], ["ea", "ي"], ["ie", "ي"], ["ei", "اي"], ["ai", "اي"], ["ay", "اي"], ["au", "او"], ["eu", "يو"], ["oe", "و"], ["ae", "ي"],
    ["a", "ا"], ["b", "ب"], ["d", "د"], ["e", "ي"], ["f", "ف"], ["g", "غ"], ["h", "ه"], ["i", "ي"], ["j", "ج"], ["k", "ك"], ["l", "ل"], ["m", "م"], ["n", "ن"], ["o", "و"], ["p", "ب"], ["q", "ك"], ["r", "ر"], ["s", "س"], ["t", "ت"], ["u", "و"], ["v", "ف"], ["w", "و"], ["x", "كس"], ["y", "ي"], ["z", "ز"]];
  const INIT = { a: "أ", e: "إ", i: "إ", o: "أو", u: "أو", y: "ي" };
  return nmBase(q).replace(/[^a-z\s'-]/g, "").split(/[\s'-]+/).filter(Boolean).map((w) => {
    let o = "", i = 0;
    if (INIT[w[0]] && !/^(ou|oo|ee|ea|ie|ei|ai|au|eu|ay)/.test(w)) { o = INIT[w[0]]; i = 1; } else if (/^(ou|au|eu)/.test(w)) { o = w[0] === "e" ? "يو" : w[0] === "o" ? "أو" : "أو"; i = 2; }
    while (i < w.length) {
      const m = R.find(([k]) => w.startsWith(k, i)); if (m) { o += m[1]; i += m[0].length; continue; } // table first: "ch"/"cz"/"cs"/"ck" must fire before the bare-"c" branch below
      if (w[i] === "c") { o += /[eiy]/.test(w[i + 1] || "") ? "س" : "ك"; i++; continue; }
      if (w[i] === w[i - 1] && !/[aeiou]/.test(w[i])) { i++; continue; } // double consonant
      i++;
    }
    return o.replace(/(.)\1+/g, "$1");
  }).join(" ");
}
// phonetic skeleton: compares an Arabic candidate with the Latin name (consonant classes, vowels dropped)
const SK_AR = { "ب": "B", "پ": "B", "ت": "T", "ط": "T", "ث": "T", "ج": "K", "غ": "K", "ق": "K", "ك": "K", "خ": "K", "گ": "K", "ح": "H", "ه": "", "د": "D", "ض": "D", "ذ": "D", "ر": "R", "ز": "Z", "ظ": "Z", "س": "S", "ص": "S", "ش": "S", "ف": "F", "ڤ": "F", "ل": "L", "م": "M", "ن": "N" };
const skel = (ar) => [...String(ar).replace(/^ال/, "")].map((c) => SK_AR[c] ?? "").join("").replace(/(.)\1+/g, "$1");
function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
function phonOK(latin, ar, min = 0.6) { // name-by-name similarity of consonant skeletons
  const a = skel(translitName(latin)), b = skel(ar.replace(/\s+/g, ""));
  if (!a || !b) return false;
  return 1 - lev(a, b) / Math.max(a.length, b.length) >= min;
}
const LITERAL_BAD = /القديس|المتحدة|المدينة|الغابة|قصر|الذئاب|الأسود|النسور|الحمر|الشياطين|القطط|الطيور|السيدة العجوز|الذئب|جديد/;
const cleanAr = (a) => String(a || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/ی/g, "ي").replace(/ک/g, "ك").replace(/(?<!ل)ـ/g, "").replace(/\s+/g, " ").trim();
const goodAr = (a, latin, kind) => AR(a) && !/[\u06A9\u06AF\u067E\u0686\u0698\u06CC]/.test(a) && !(kind === "P" && LITERAL_BAD.test(a)) && a.split(" ").length <= Math.max(2, latin.split(/[\s-]+/).length + (kind === "T" ? 3 : 1));
async function nmReview(env, n, kind, got, how) { // newly seen names for human review (KV rev:names, newest first, max 300)
  try { const k = "rev:names", L = JSON.parse((await env.STATE.get(k)) || "[]"); if (L.some((x) => x.n === n && x.k === kind)) return;
    L.unshift({ n, k: kind, a: got, how, t: new Date().toISOString() }); await env.STATE.put(k, JSON.stringify(L.slice(0, 300))); } catch {}
}
const teamLatin = (raw) => { const w = String(raw).split(/\s+/).filter((x) => { const k = nmBase(x).replace(/[^a-z0-9]/g, ""); return k && !NM_DROP.has(k) && !NM_W.has(k) && !/^u(1[5-9]|2[0-3])$/.test(k); }); return (w.length ? w : [raw]).join(" "); };
const WUA = { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } };
async function wdLabels(ids) { // Wikidata Arabic label / arwiki sitelink + description
  if (!ids.length) return {};
  const j = await (await fetch("https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels|sitelinks|descriptions&languages=ar|en&sitefilter=arwiki&ids=" + ids.join("|"), WUA)).json();
  const o = {}; for (const [q, e] of Object.entries(j.entities || {})) o[q] = { ar: cleanAr(e.sitelinks?.arwiki?.title || e.labels?.ar?.value || ""), lab: cleanAr(e.labels?.ar?.value || ""), desc: e.descriptions?.en?.value || "" };
  return o;
}
async function gemName(env, latin, kind, team) { // Gemini via service binding VOICE (kahwa-voice holds the AI Studio key)
  if (!env.VOICE || !env.VOICE_TOKEN) return "";
  const q = kind === "P" ? `Footballer: "${latin}"${team ? ` (plays for ${team})` : ""}. Give the standard Arabic sports-press spelling of this player's name as used by beIN Sports Arabic / Kooora / Arabic Wikipedia. Transliterate the sound of the name, never translate its meaning.`
    : `Football team: "${latin}". Give its standard Arabic name as used by beIN Sports Arabic / Kooora / Arabic Wikipedia (e.g. Paris Saint-Germain = باريس سان جيرمان, Manchester United = مانشستر يونايتد). Never translate words literally.`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: q + " Reply with the Arabic name only, no explanation." }] }], generationConfig: { temperature: 0 } });
  for (const m of ["gemini-3.5-flash-lite", "gemini-3.5-flash"]) {
    try {
      const r = await env.VOICE.fetch(`https://voice/raw?t=${env.VOICE_TOKEN}&m=${m}`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "kahwa-goalbot" }, body });
      if (!r.ok) continue;
      const j = await r.json(); const t = cleanAr(((j.candidates || [])[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("").split("\n")[0].replace(/["«».]/g, ""));
      if (AR(t)) {
        let a = kind === "T" ? t.replace(/^(?:نادي|فريق)\s+(?=\S)/, "") : t;
        const arabicOrigin = /\b(?:mo?hamm?e?d|ahmed|ahmad|abd|abdel|abdullah|ben|bin|el|al|youssef|yousef|youcef|yusuf|ibrahim|ismail|ismael|omar|ali|hassan|hussein|houssem|karim|khalil|said|saad|sofiane|soufiane|riyad|riad|yacine|yassine|amine|mehdi|nabil|rachid|zakaria|ayoub|bilal|hamza|walid|anis|ilyes|ilias|nasser|salah|mahmoud|mostafa|moustapha|tariq|tarek|samir)\b/i.test(nmBase(latin));
        if (!arabicOrigin) a = a.replace(/ص/g, "س").replace(/ط/g, "ت").replace(/ض/g, "د").replace(/ظ/g, "ز").replace(/ح/g, "ه"); // European names: plain letters, as the Arabic press writes them
        return a;
      }
    } catch {}
  }
  return "";
}
// resolve one batch of placeholders; returns {key: arabic}. Budget keeps the worker under 50 subrequests.
let NM_BUDGET = 5; // per-invocation cap on per-name network lookups (free plan: 50 subrequests per invocation); reset in scheduled()/fetch()
async function resolveNames(names, env, budget = 6) {
  const got = {}, how = {}, miss = [];
  const nmOf = (tn) => tn.slice(1).split("@@")[0].trim(), teamOf = (tn) => (tn.slice(1).split("@@")[1] || "").trim();
  const ck = (tn) => tn[0] === "P" ? (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? "p3i:" : "p3:") + playerKey(nmOf(tn).replace(/^(?:[A-Z][a-z]?\.\s*)+/, "")) + (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? "@@" + teamKey(teamOf(tn)).k : "") : "t3:" + teamKey(nmOf(tn)).k;
  for (const tn of names) {
    const d = tn[0] === "T" ? teamLookup(nmOf(tn)) : playerLookup(nmOf(tn));
    if (d) { got[tn] = d; how[tn] = "dict"; continue; }
    const c = env ? await env.STATE.get(ck(tn)) : null;
    if (c && AR(c)) { const t = teamKey(nmOf(tn)); got[tn] = tn[0] === "T" ? c + (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "") : c; how[tn] = "cache"; continue; }
    miss.push(tn);
  }
  const save = (tn, a, h) => { got[tn] = a; how[tn] = h; if (env) env.STATE.put(ck(tn), a.replace(/(?: (?:للسيدات|تحت \d+ سنة))+$/, "")); }; // strip ALL trailing qualifiers (either order) so restore cannot re-append a duplicate
  // 1) English Wikipedia (redirects) -> Arabic langlink / Wikidata label, one batched request
  const wq = miss.slice(0, 48).map((tn) => {
    const n = nmOf(tn).replace(/^(?:[A-Z][a-z]?\.\s*)+/, ""), t = teamKey(n);
    const base = tn[0] === "T" ? n.replace(/\s+(?:W|Women|U\d\d)$/i, "") : n;
    return { tn, latin: base, v: tn[0] === "T" ? [base, base + " F.C.", base + " FC"] : (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? [] : [base, base + " (footballer)", base + " (soccer)"]) };
  }).filter((x) => x.v.length);
  for (let c0 = 0; c0 < wq.length; c0 += 16) { const wqc = wq.slice(c0, c0 + 16); // 16 names x 3 variants <= 50 titles per request
    try {
      const j = await (await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=langlinks|pageprops&lllang=ar&lllimit=max&titles=" + encodeURIComponent(wqc.flatMap((x) => x.v).join("|")), WUA)).json();
      const map = {}; [...(j.query?.normalized || []), ...(j.query?.redirects || [])].forEach((r) => (map[r.from] = r.to));
      const pages = {}; (j.query?.pages || []).forEach((pg) => (pages[pg.title] = pg));
      const fin = (t) => { let x = t, k = 0; while (map[x] && k++ < 3) x = map[x]; return pages[x]; };
      const needWd = [];
      for (const x of wqc) for (const v of x.v) {
        const pg = fin(v); const desc = pg?.pageprops?.["wikibase-shortdesc"] || "";
        const okDesc = x.tn[0] === "P" ? /football|soccer/i.test(desc) && !/club|team/i.test(desc.replace(/footballer/i, "")) : /football|soccer|club|national team/i.test(desc);
        if (!pg || !okDesc) continue;
        let ar = cleanAr((pg.langlinks || [])[0]?.title || ""); if (x.tn[0] === "T") ar = ar.replace(/^نادي\s+(?=\S)/, "");
        if (goodAr(ar, x.latin, x.tn[0])) { save(x.tn, ar, "enwiki"); break; }
        if (pg.pageprops?.wikibase_item) { needWd.push([x, pg.pageprops.wikibase_item]); break; }
      }
      if (needWd.length) {
        const L = await wdLabels(needWd.map((y) => y[1]));
        for (const [x, q] of needWd) { let a = L[q]?.ar || ""; if (x.tn[0] === "T") a = a.replace(/^نادي\s+(?=\S)/, ""); if (goodAr(a, x.latin, x.tn[0])) save(x.tn, a, "wikidata"); }
      }
    } catch {}
  }
  // 2) per name (budget): Wikidata search with context -> Arabic Wikipedia search -> Gemini; Arabic candidates must agree phonetically with the Latin name
  for (const tn of miss.filter((x) => !got[x])) {
    const kind = tn[0], raw = nmOf(tn), latin = kind === "T" ? teamLatin(raw) : raw.replace(/^(?:[A-Z][a-z]?\.\s*)+/, ""), team = teamOf(tn);
    const ini = kind === "P" ? ((raw.match(/^([A-Z])[a-z]?\.\s*/) || [])[1] || "").toLowerCase() : "";
    if (budget <= 0 || NM_BUDGET <= 0) break;
    budget--; NM_BUDGET--;
    try { // Wikidata search
      const s = await (await fetch(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&type=item&limit=7&search=${encodeURIComponent(latin)}`, WUA)).json();
      const re = kind === "P" ? /football(?:er)?|soccer/i : /football|soccer|national .*team/i;
      const ids = (s.search || []).filter((x) => re.test(x.description || "") && (kind !== "P" || !/club|team\b/i.test((x.description || "").replace(/footballer|national team player/ig, ""))) && (kind !== "T" || !/footballer|player|coach|manager|referee|born/i.test(x.description || ""))).map((x) => x.id).slice(0, 5);
      if (ids.length) {
        const L = await wdLabels(ids); let best = "";
        const enLab = {}; for (const x of s.search || []) enLab[x.id] = x.label || "";
        for (const q of ids) { // prefer the candidate whose description mentions the team
          let a = L[q]?.ar || ""; if (kind === "T") a = a.replace(/^نادي\s+(?=\S)/, "");
          if (ini) { const tk = teamKey(team || "").k.split(" ").filter((w) => w.length > 2); // initial form: first-name initial AND club in the description, else reject
            if (nmBase(enLab[q] || "")[0] !== ini || !tk.length || !tk.some((w) => (L[q].desc || "").toLowerCase().includes(w))) continue;
            if (a.split(/\s+/).length < 2) continue; }
          if (!goodAr(a, latin, kind) || !phonOK(latin, a, kind === "T" ? 0.4 : 0.5)) continue;
          if (team && (L[q].desc || "").toLowerCase().includes(teamKey(team).k.split(" ")[0])) { best = a; break; }
          if (!best) best = a;
        }
        if (best) { save(tn, best, "wikidata-search"); continue; }
      }
    } catch {}
    if (ini) continue; // initial form not verified above: no unverifiable guesses (arwiki/Gemini) -> surname-only transliteration below
    try { // Arabic Wikipedia full-text search for the Latin spelling (Arabic articles quote the Latin name in the lead)
      const s = await (await fetch(`https://ar.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=5&srsearch=${encodeURIComponent('"' + latin + '"' + (kind === "P" ? " كرة القدم" : " نادي"))}`, WUA)).json();
      const cand = (s.query?.search || []).map((x) => cleanAr(x.title).replace(/^نادي\s+(?=\S)/, "")).find((a) => goodAr(a, latin, kind) && phonOK(latin, a, 0.65) && (kind !== "T" || a.split(/\s+/).length <= latin.split(/[\s-]+/).length)); // hyphen-aware Latin count, like goodAr (Saint-Germain -> two Arabic words)
      if (cand) { save(tn, cand, "arwiki-search"); continue; }
    } catch {}
    const g = await gemName(env, latin, kind, team);
    if (g && goodAr(g, latin, kind) && !LITERAL_BAD.test(g) && phonOK(latin, g, kind === "T" ? 0.45 : 0.55)) { save(tn, g, "gemini+phonetic"); if (env) await nmReview(env, raw, kind, g, "gemini+phonetic"); continue; }
    if (g && env) await nmReview(env, raw, kind, g, "gemini-rejected");
  }
  // 3) last resort: careful phonetic transliteration (never cached, logged for review; next run retries the verified sources)
  for (const tn of names) if (!got[tn]) {
    const raw = nmOf(tn), t = teamKey(raw);
    got[tn] = translitName(tn[0] === "T" ? teamLatin(raw) : raw.replace(/^(?:[A-Z][a-z]?\.\s*)+/, "")) + (tn[0] === "T" ? (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "") : "");
    how[tn] = "translit"; if (env) await nmReview(env, raw, tn[0], got[tn], "translit");
  }
  return { got, how };
}

// ===== Pre-publish guard: every caption (tagify) and every overlay text (xl/cardUrl) =====
const PSG_AR = "باريس سان جيرمان";
const GUARD_FIX = [
  [/(?:نادي[\s_]+)?(?:باريس|بارس)[\s_]+(?:سانت|ساينت|سان|سينت|سنت|سان[\s_]+ت|القديس)[\s_]*[-–]?[\s_]*(?:جيرمان|جرمان|جيرمين|جرمين|غيرماين|غيرمان|جيرماين|غرمان|قيرمان|جيرمن|جرماين|جيرمانز|ژرمان)(?:[\s_]+(?:إف|اف)[\s_]+سي)?/g, PSG_AR],
  [/(?:نادي[\s_]+)?القديس[\s_]+(?:جيرمان|جرمان|جيرمين|جرمين|غيرماين)/g, PSG_AR],
  [/باريس[\s_]+(?:إس|اس)[\s_]+جي(?![\u0600-\u06FF])/g, PSG_AR],
  [/(?<![\u0600-\u06FF])بي[\s_]+(?:إس|اس)[\s_]+(?:جي)(?![\u0600-\u06FF])/g, PSG_AR],
  [/(?<![\u0600-\u06FF])مانشستر[\s_]+(?:المتحدة|يونايتيد|يونيتد)/g, "مانشستر يونايتد"], [/(?<![\u0600-\u06FF])(?:مدينة[\s_]+مانشستر|مانشستر[\s_]+(?:المدينة|ستي|سيتى))/g, "مانشستر سيتي"],
  [/(?<![\u0600-\u06FF])(نيوكاسل|وست[\s_]+هام|ليدز)[\s_]+(?:المتحدة|يونايتيد)/g, "$1 يونايتد"], [/(?<![\u0600-\u06FF])بايرن[\s_]+(?:ميونيخ|ميونيح|ميونخن|ميونيك)/g, "بايرن ميونخ"],
  [/(?<![\u0600-\u06FF])(?:أتلتيك|اتلتيكو|أتليتيكو|اتلتيك|أتلتيكو[\s_]+دي)[\s_]+مدريد/g, "أتلتيكو مدريد"], [/(?<![\u0600-\u06FF])(?:إيه|ايه|اي)[\s_]+سي[\s_]+ميلان/g, "ميلان"], [/(?<![\u0600-\u06FF])إنتر[\s_]+ميلانو/g, "إنتر ميلان"],
  [/(?<![\u0600-\u06FF])قصر[\s_]+الكريستال/g, "كريستال بالاس"], [/(?:غابة[\s_]+نوتنغهام|نوتنغهام[\s_]+(?:الغابة|فوريست))/g, "نوتنغهام فورست"], [/(?<![\u0600-\u06FF])سبورتنغ[\s_]+لشبونة/g, "سبورتينغ لشبونة"],
  [/(?<![\u0600-\u06FF])لامين[\s_]+جمال/g, "لامين يامال"], [/(?<![\u0600-\u06FF])ساينت[\s_]+(?:إتيان|ايتيان|إيتيان)/g, "سانت إتيان"], [/(?<![\u0600-\u06FF])مونشن[\s_]+غلادباخ/g, "مونشنغلادباخ"],
  [/ی/g, "ي"], [/ک/g, "ك"],
];
const TRANSLIT_EN = /سي?نيماتيك|هي?غلي?غتس|هاي[\s_]?لايت|هايلايتس|هايلايتز|هيلايتس|كومبيلايشن|[إا]كستندد|ريأكشن|برس[\s_]كونفرنس|فول[\s_]ماتش|ماتش[\s_]هايلايت/;
function guardText(s, overlay = false) { // -> {text, issues:[...], block:bool}
  if (!s) return { text: s, issues: [], block: false };
  let t = String(s);
  for (const [re, rep] of GUARD_FIX) t = t.replace(re, (...m) => { const out = typeof rep === "string" ? rep.replace(/\$1/g, m[1] || "") : rep; return /_/.test(m[0]) && !/\s/.test(m[0]) ? out.replace(/\s+/g, "_") : out; });
  t = t.replace(/باريس سان جيرمان[\s_]+(?:إف|اف)[\s_]+سي/g, PSG_AR);
  const issues = [];
  if (/\{\{[TP]:/.test(t)) issues.push("unresolved-placeholder");
  if (/القديس|ساينت|غيرماين/.test(t)) issues.push("literal-or-wrong-spelling");
  if (TRANSLIT_EN.test(t)) issues.push("transliterated-english");
  const latin = t.replace(/https?:\/\/\S+/g, "").replace(/(?<![\w#])#[A-Za-z][A-Za-z0-9_]*/g, (m) => (tgLatinOk(m) || /^#sport$/i.test(m) ? "" : m)).replace(/\bVAR\b/g, "").replace(/[\u202A-\u202E]/g, "");
  if (/[A-Za-z]/.test(latin)) issues.push("latin-letters");
  if (/[\u0600-\u06FF][A-Za-z]|[A-Za-z][\u0600-\u06FF]/.test(latin)) issues.push("mixed-script");
  return { text: t, issues, block: issues.length > 0 };
}
function guardImageUrl(url) { // decode Cloudinary text layers and check them
  const bad = [];
  for (const m of String(url || "").matchAll(/l_text:[^:\/]+:([^,\/]+)/g)) { let s = m[1]; try { s = decodeURIComponent(decodeURIComponent(s)); } catch { try { s = decodeURIComponent(s); } catch {} } const g = guardText(s, true); if (g.block || g.text !== s) bad.push(s.slice(0, 60)); }
  return bad;
}
async function guardLog(env, what, text, issues) { try { const k = "guard:log", L = JSON.parse((await env.STATE.get(k)) || "[]"); L.unshift({ t: new Date().toISOString(), what, issues, text: String(text).slice(0, 200) }); await env.STATE.put(k, JSON.stringify(L.slice(0, 100))); } catch {} }

async function gtx(q) {
  const tries = [
    async () => { const r = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ar&dt=t&q=" + encodeURIComponent(q), { headers: { "user-agent": "Mozilla/5.0" } }); const j = await r.json(); return (j[0] || []).map((x) => x[0]).join("").trim(); },
    async () => { const r = await fetch("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=ar&q=" + encodeURIComponent(q), { headers: { "user-agent": "Mozilla/5.0" } }); const j = await r.json(); const v = Array.isArray(j) ? (Array.isArray(j[0]) ? j[0][0] : j[0]) : (j.sentences || []).map((x) => x.trans).join(""); return String(v || "").trim(); },
    async () => { const r = await fetch("https://api.mymemory.translated.net/get?langpair=en|ar&q=" + encodeURIComponent(q)); const j = await r.json(); return (j.responseData?.translatedText || "").trim(); },
  ];
  for (const t of tries) { try { const a = await t(); if (AR(a)) return a; } catch {} }
  return translit(q);
}
function translit(q) { // last resort: never leave Latin letters in a post
  const map = [["sch","ش"],["sh","ش"],["ch","تش"],["th","ث"],["ph","ف"],["kh","خ"],["gh","غ"],["ou","و"],["oo","و"],["ee","ي"],["qu","ك"],["a","ا"],["b","ب"],["c","ك"],["d","د"],["e","ي"],["f","ف"],["g","غ"],["h","ه"],["i","ي"],["j","ج"],["k","ك"],["l","ل"],["m","م"],["n","ن"],["o","و"],["p","ب"],["q","ك"],["r","ر"],["s","س"],["t","ت"],["u","و"],["v","ف"],["w","و"],["x","كس"],["y","ي"],["z","ز"]];
  return q.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/\s+/).map((w) => { let o = "", i = 0; while (i < w.length) { const m = map.find(([k]) => w.startsWith(k, i)); if (m) { o += (i > 0 && m[1] === "ا" && false) ? "" : m[1]; i += m[0].length; } else i++; } return o; }).join(" ");
}
async function wpage(t) {
  const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=langlinks|pageprops&lllang=ar&titles=" + encodeURIComponent(t), { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } });
  return Object.values((await r.json()).query?.pages || {})[0] || {};
}
async function wiki(full, team = "") { // common name of a footballer via English Wikipedia (redirects, then search)
  const n = full.replace(/^(?:[A-Z][a-z]?\.\s*)+/, "").trim();
  const sur = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[\s-]+/).pop();
  try {
    let p = n.includes(" ") && n === full ? await wpage(n) : { missing: "" };
    if ("missing" in p || !/football|soccer/i.test(p.pageprops?.["wikibase-shortdesc"] || "")) {
      const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=1&srsearch=" + encodeURIComponent(n + " footballer " + team), { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } });
      const t = (await r.json()).query?.search?.[0]?.title; const tt = (t || "").replace(/\s*\(.*?\)/g, ""), words = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[\s-]+/);
      if (!t || !words(n).includes(sur(tt))) return null;
      const ini = full.match(/^([A-Z])[a-z]?\./); if (ini && tt[0] !== ini[1]) return null;
      p = await wpage(t);
    }
    const desc = p.pageprops?.["wikibase-shortdesc"] || "";
    if (!/football|soccer/i.test(desc) || "disambiguation" in (p.pageprops || {})) return null;
    const en = (p.title || "").replace(/\s*\(.*?\)\s*/g, "").trim();
    let ar = ((p.langlinks || [])[0]?.["*"] || "").replace(/\s*\(.*?\)\s*/g, "").trim();
    if (!ar || ar.split(/\s+/).length > en.split(/\s+/).length) ar = await gtx(en);
    return AR(ar) ? ar : null;
  } catch {}
  return null;
}
async function resolve(txt, env) { return resolveCheap(txt, env); } // single verified name pipeline (2026-10-27)

// "... Home 1–0 Away. [(agg x–y)] [Assist: N.] League" -> {home, hs, as, away, league}
// Dotted fragments inside team names ("1.", "St.", "U.S.", "P.S.G.") end with
// ". " too — a ". " is a sentence boundary only if the token before the dot
// is not such a fragment. A digit token counts only at the start of the team
// segment ("1. FC …" prefix, never "Mainz 05." — the trailing number).
const TEAM_DOT_FRAG = /^(?:[A-Z][a-z]?|[A-Za-z](?:\.[A-Za-z])+)$/;
function sentDot(s, from = 0) { // index of the first REAL ". " at/after `from`, or -1
  let i = s.indexOf(". ", from);
  while (i >= 0) {
    const m = s.slice(0, i).match(/[A-Za-z0-9À-ÿ.]+$/);
    const tok = m ? m[0] : "", start = i - tok.length;
    const atSegStart = start === 0 || /—\s$/.test(s.slice(0, start)) || /for\s$/.test(s.slice(0, start)) || /\. $/.test(s.slice(0, start));
    if (TEAM_DOT_FRAG.test(tok) || (/^\d+$/.test(tok) && atSegStart)) { i = s.indexOf(". ", i + 1); continue; }
    return i;
  }
  return -1;
}
const lastSentDot = (s) => { let last = -1, i = sentDot(s, 0); while (i >= 0) { last = i; i = sentDot(s, i + 1); } return last; };
// "... Home 1–0 Away. [(agg x–y)] [Assist: N.] League" -> {home, hs, as, away, league}
function parseScore(text) {
  const m = text.match(/(\d+)–(\d+)/);
  if (!m) return null;
  const before = text.slice(0, m.index).trimEnd();
  const cut = Math.max(lastSentDot(before), before.lastIndexOf("— "));
  const home = cut < 0 ? before.trim() : before.slice(cut + 2).trim(); // 2026-11-27 (F-wave P2-N): both -1 (text begins directly with the home team) used to slice(1) and eat the first character ("Barcelona" -> "arcelona")
  let after = text.slice(m.index + m[0].length).trimStart();
  const dot = sentDot(after);
  if (dot < 0) return null;
  const away = after.slice(0, dot).trim();
  let rest = after.slice(dot + 2).replace(/^\(agg [^)]*\)\s*/, "").replace(/^[^.]*on agg\.\s*/, "").replace(/^Assist: (?:[A-Z][a-z]?\. )*[^.]*\.\s*/, "");
  const league = rest.split("\n")[0].replace(/\.\s*$/, "").trim();
  return { home, hs: m[1], as: m[2], away, league };
}
// varied human-style openers so posts don't read like a bot (user, 2026-10-25)
function goalHead(team, sc, min) {
  const o = [`⚽ هدف لـ${team}!`, `⚽ ${team} يسجل!`, `⚽ هدددف!`, `⚽ ${team} تهز الشباك!`];
  return o[(parseInt(min) + +sc.hs * 3 + +sc.as * 7) % o.length];
}
// country flag emoji for a national team (owner 2026-11-14: flags in the caption too, not only on the card). Clubs have no NAT_ISO entry -> no flag.
// 2026-11-15: subdivision flags — regional-indicator maths only works for 2-letter codes;
// "gb-eng" etc. produced garbage (England showed as 🇬🇧🇒🇪🇳🇬). England/Scotland/Wales get
// their proper tag-sequence flags; Northern Ireland has no Unicode flag → 🇬🇧.
const FLAG_SUB = {"gb-eng":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}","gb-sct":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}","gb-wls":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}","gb-nir":"\u{1F1EC}\u{1F1E7}"};
const flagOf = (name) => { try { const iso = NAT_ISO[teamKey(name).k]; if (!iso) return ""; if (FLAG_SUB[iso]) return FLAG_SUB[iso] + " "; if (iso.length !== 2) return ""; return String.fromCodePoint(...[...iso.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) + " "; } catch { return ""; } };
// one team per line so the score is never ambiguous in RTL (user, 2026-10-25)
function scoreLine(sc) {
  return `🔸 ${flagOf(sc.home)}${tr(sc.home)}: ${sc.hs}\n🔸 ${flagOf(sc.away)}${tr(sc.away)}: ${sc.as}`;
}
// goal scorers of one match from the league feed (for the full-time post)
let LAST_SC = null;
function goalInfo(text) {
  let m;
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores for\s(.+?)\.\s/))) return { min: m[1], p: m[2], team: m[3], pen: /\(penalty\)/i.test(m[3]) };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sGoal for\s(.+?)\.\s/))) return { min: m[2], p: m[1], team: m[3], pen: /\(penalty\)/i.test(m[3]) };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sOwn goal, for\s(.+?)\.\s/))) return { min: m[2], p: m[1], team: m[3], og: true };
  return null;
}
function scorersBlock(texts, sc) {
  const byScore = new Map(); // latest post per scoreline (drops goals later cancelled by VAR)
  for (const t of texts.slice().reverse()) { // oldest -> newest
    const line = t.split("\n")[0], g = goalInfo(line); if (!g) continue;
    const s2 = parseScore(line.replace(/\s\((?!agg)[^)]*\)/g, "")); if (!s2 || teamKey(s2.home).k !== teamKey(sc.home).k || teamKey(s2.away).k !== teamKey(sc.away).k) continue; // 2026-11-15: teamKey compare — "Bosnia-Herzegovina" vs "Bosnia and Herzegovina" are the same team
    byScore.set(`${s2.hs}-${s2.as}`, g);
  }
  const minNum = (m) => String(m).split("+").reduce((s, p) => s + (parseInt(p, 10) || 0), 0); // "90+4" -> 94, numeric sort without eval()
  const goals = [...byScore.values()].filter((g) => g).sort((a, b) => minNum(a.min) - minNum(b.min));
  if (!goals.length || goals.length !== +sc.hs + +sc.as) return ""; // never publish an incomplete or wrong list
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k); // 2026-11-15: teamKey compare, same reason
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { const k = g.p; if (!by.has(k)) by.set(k, []); by.get(k).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`);
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => `${pl(p, team)} ${ms.join("، ")}`).join(" - ");
  }).filter(Boolean);
  LAST_SC = { home: per[sc.home] || [], away: per[sc.away] || [], goals, sc };
  return lines.length ? `\n\n⚽ الأهداف:\n${lines.join("\n")}` : "";
}
function ftLine(sc) {
  const h = tr(sc.home), a = tr(sc.away), hs = +sc.hs, as = +sc.as;
  if (hs === as) return `🏁 نهاية المباراة بالتعادل بين ${flagOf(sc.home)}${h} و${flagOf(sc.away)}${a}`;
  return hs > as ? `🏁 نهاية المباراة بفوز ${flagOf(sc.home)}${h} على ${flagOf(sc.away)}${a}` : `🏁 نهاية المباراة بفوز ${flagOf(sc.away)}${a} على ${flagOf(sc.home)}${h}`;
}
// ESPN fallback for the scorers list when the feed never posted the goals (Uganda-Botswana 2026-11-14: the caf actor posted FT but the goals sat past the fetch window). ESPN summary details carry minute + team but NO scorer names, so the fallback lists team + minute only.
const ESPN_FALLBACK_LG = (lg) => { const L = String(lg || ""); if (/Africa Cup/i.test(L)) return /Qualif/i.test(L) ? "caf.nations_qual" : "caf.nations"; if (/Nations League/i.test(L)) return "uefa.nations"; if (/World Cup/i.test(L) && /Qualif/i.test(L)) return "fifa.worldq"; if (/^Premier League$/i.test(L)) return "eng.1"; if (/^La Liga$/i.test(L)) return "esp.1"; if (/^Serie A$/i.test(L)) return "ita.1"; if (/^Bundesliga$/i.test(L)) return "ger.1"; if (/^Ligue 1$/i.test(L)) return "fra.1"; if (/CAF Champions League/i.test(L)) return "caf.champions"; if (/Conference/i.test(L)) return "uefa.europa.conf"; if (/Champions League/i.test(L)) return "uefa.champions"; if (/Europa League/i.test(L) && !/Conference/i.test(L)) return "uefa.europa"; if (/CAF Confederation Cup/i.test(L)) return "caf.confed"; return ""; }; // extended 2026-11-14 (merged stats card): top leagues too — same fail-closed mapping, also feeds the scorers fallback
// FotMob matchDetails (same FMUA headers as the referee leg): one call gives goals + stats.
// The fm id IS the FotMob match id ("fm" + mt.id), so no ESPN-id resolution is needed here.
async function fmDetails(env, mid) {
  try { const r = await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA); if (!r.ok) return null; return await r.json(); } catch { return null; }
}
function fmScorersFrom(det, sc) { // same shape as espnScorersFallback {blk, home, away} — but WITH scorer names (ESPN path is minutes-only)
  const evs = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  if (!evs.length || evs.length !== +sc.hs + +sc.as) return null; // never publish an incomplete or wrong list
  const goals = evs.map((x) => {
    const min = String(x.timeStr ?? x.time).replace(/\s+/g, ""); // "90 + 4" -> "90+4"
    const pen = x.goalDescription === "Penalty" || x.suffix === "Pen";
    const og = x.ownGoal === true || x.suffix === "OG";
    const team = x.isHome ? sc.home : sc.away; // FotMob isHome is the CREDITED side for every goal incl. OGs (verified live 2026-11-16: Karnicnik OG, Slovenia player, isHome=false -> Kosovo, newScore [0,2]) — NO flip
    return { min, pen, og, team, p: x.player?.name || "", t: +x.time || 0, ot: +x.overloadTime || 0 };
  }).sort((a, b) => (a.t - b.t) || (a.ot - b.ot));
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k);
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { if (!by.has(g.p)) by.set(g.p, []); by.get(g.p).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`); // card columns: short markers, same as scorersBlock/LAST_SC
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => `${pl(p, team)} ${ms.join("، ")}`).join(" - "); // caption: full markers, same as scorersBlock
  }).filter(Boolean);
  if (!lines.length) return null;
  return { blk: `\n\n⚽ الأهداف:\n${lines.join("\n")}`, home: per[sc.home] || [], away: per[sc.away] || [] };
}
function fmStatsFrom(det) { // same shape as espnStatsFor {home, away} with string fields; FirstHalf preferred (All is identical at HT)
  const per = det?.content?.stats?.Periods?.FirstHalf ?? det?.content?.stats?.Periods?.All;
  if (!per) return null;
  const items = (per.stats || []).flatMap((g) => g.stats || []);
  const find = (k) => items.find((x) => x && x.key === k && Array.isArray(x.stats) && typeof x.stats[0] === "number" && typeof x.stats[1] === "number");
  const bp = find("BallPossesion"), sh = find("total_shots"), ot = find("ShotsOnTarget"), co = find("corners"); // note FotMob's own typo: BallPossesion
  const ap = items.find((x) => x && x.key === "accurate_passes" && Array.isArray(x.rawStats) && x.rawStats[0]?.total && x.rawStats[1]?.total);
  if (!bp || !sh || !ot || !co || !ap) return null; // fail-closed, same gates as espnStatsFor
  const pa = find("passes");
  const passes = pa ? [String(pa.stats[0]), String(pa.stats[1])] : [String(ap.rawStats[0].total), String(ap.rawStats[1].total)];
  const pct = (r) => String(Math.round((r.value / r.total) * 100));
  const one = (i) => ({ poss: String(bp.stats[i]), shots: String(sh.stats[i]), onTarget: String(ot.stats[i]), passes: passes[i], passPct: pct(ap.rawStats[i]), corners: String(co.stats[i]) });
  return { home: one(0), away: one(1) };
}
async function espnScorersFallback(env, sc) {
  const lg = ESPN_FALLBACK_LG(sc.league); if (!lg) return null;
  const findEv = (evs) => (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.home).k && teamKey(x.away || "").k === teamKey(sc.away).k) || (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.away).k && teamKey(x.away || "").k === teamKey(sc.home).k);
  let e = findEv(await espnEvents(env, lg, ymd(new Date())));
  if (!e) e = findEv(await espnEvents(env, lg, ymdShift(ymd(new Date()), -1))); // previous day too: a ~23:30Z kickoff reaches FT after midnight UTC, but the event is listed under the kickoff day
  if (!e) return null;
  if (String(e.id).startsWith("fm")) { const det = await fmDetails(env, String(e.id).slice(2)); return det ? fmScorersFrom(det, sc) : null; } // FotMob id IS the FotMob match id: goals + names from matchDetails
  const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/summary?event=${e.id}`, EH)).json();
  const det = ((j.header || {}).competitions || [{}])[0].details || [];
  const goals = det.filter((d) => d && d.clock && d.clock.displayValue && d.team && d.team.displayName && d.scoringPlay !== false).map((d) => ({ min: String(d.clock.displayValue).replace(/'/g, ""), team: d.team.displayName })); // 2026-11-15: scoringPlay !== false — a card in the details list must not break the 5-goal count
  if (!goals.length || goals.length !== +sc.hs + +sc.as) return null;
  goals.sort((a, b) => parseInt(a.min) - parseInt(b.min));
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k);
    if (!gs.length) return null;
    per[team] = gs.map((g) => `هدف ${g.min}'`);
    return `${flagOf(team)}${tr(team)}: ` + gs.map((g) => `هدف ${g.min}'`).join("، ");
  }).filter(Boolean);
  if (!lines.length) return null;
  return { blk: `\n\n⚽ الأهداف:\n${lines.join("\n")}`, home: per[sc.home] || [], away: per[sc.away] || [] };
}
// Merged FT/HT stats card (owner 2026-11-14, deep research: no big channel posts a separate stats post — the
// stats ride on the FT/HT card itself). Reads the ESPN summary boxscore (live totals, final at the whistle —
// no official Opta revision window exists, so no wait) and returns the 6 stats per team, or null (fail-closed
// -> the caller keeps the standard FT/HT card). One fetch per FT/HT post; no KV cache (HT != FT numbers).
async function espnStatsFor(env, sc) {
  const lg = ESPN_FALLBACK_LG(sc.league); if (!lg) return null;
  const today = ymd(new Date());
  let e = null;
  for (const d of [today, ymdShift(today, -1)]) { // wg09-F02: a ~23:30 kickoff reaching HT after midnight is listed under the previous day — same [today, yesterday] pattern as fotmobDay
    const evs = await espnEvents(env, lg, d);
    e = (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.home).k && teamKey(x.away || "").k === teamKey(sc.away).k) || (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.away).k && teamKey(x.away || "").k === teamKey(sc.home).k);
    if (e) break;
  }
  if (!e) return null;
  if (String(e.id).startsWith("fm")) { const det = await fmDetails(env, String(e.id).slice(2)); return det ? fmStatsFrom(det) : null; } // FotMob id IS the FotMob match id: HT stats from matchDetails
  const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/summary?event=${e.id}`, EH)).json();
  const teams = (j.boxscore || {}).teams || [];
  const one = (t) => {
    const arr = t.statistics || [];
    const get = (n) => { const s = arr.find((x) => x.name === n); return s ? s.displayValue : null; };
    const poss = parseFloat(get("possessionPct")), pass = parseFloat(get("passPct"));
    if (poss === null || isNaN(poss) || pass === null || isNaN(pass)) return null;
    const num = (n) => { const v = get(n); const x = parseFloat(v); return (v === null || !Number.isFinite(x)) ? null : String(Math.round(x)); }; // wg09-F01: non-numeric displayValue ("-") must fail closed, not render "NaN"
    const shots = num("totalShots"), onT = num("shotsOnTarget"), passes = num("totalPasses"), corners = num("wonCorners");
    if ([shots, onT, passes, corners].some((v) => v === null)) return null;
    return { poss: String(Math.round(poss)), shots, onTarget: onT, passes, passPct: String(Math.round(pass * 100)), corners };
  };
  const h = teams.find((t) => t.homeAway === "home") || teams.find((t) => (t.team || {}).displayName && teamKey(t.team.displayName).k === teamKey(sc.home).k);
  const a = teams.find((t) => t.homeAway === "away") || teams.find((t) => (t.team || {}).displayName && teamKey(t.team.displayName).k === teamKey(sc.away).k);
  if (!h || !a) return null;
  const hs = one(h), as = one(a); if (!hs || !as) return null;
  return { home: hs, away: as };
}
function leagueAr(l) {
  const map = { "Premier League": "الدوري الإنجليزي", "La Liga": "الدوري الإسباني", "Serie A": "الدوري الإيطالي",
    "Bundesliga": "الدوري الألماني", "Ligue 1": "الدوري الفرنسي", "UEFA Champions League": "دوري أبطال أوروبا",
    "UEFA Europa League": "الدوري الأوروبي", "UEFA Europa Conference League": "دوري المؤتمر الأوروبي",
    "Saudi Pro League": "الدوري السعودي", "CAF Champions League": "دوري أبطال إفريقيا",
    "CAF Confederation Cup": "كأس الكونفدرالية الإفريقية", "World Cup": "كأس العالم", "Friendlies": "مباراة ودية",
    "UEFA Nations League": "دوري الأمم الأوروبية", "Africa Cup of Nations": "كأس أمم إفريقيا",
    "Africa Cup of Nations - Qualification": "تصفيات كأس أمم إفريقيا", "Euro Championship": "كأس أمم أوروبا",
    "Copa America": "كوبا أمريكا", "Asian Cup": "كأس آسيا", "Arab Cup": "كأس العرب", "FIFA Arab Cup": "كأس العرب" };
  if (map[l]) return map[l];
  if (LG_MORE[l] !== undefined) return LG_MORE[l]; // audit 2026-10-28: domestic cups / super cups
  if (/^World Cup - Qualification/i.test(l)) return "تصفيات كأس العالم";
  if (/^Friendlies/i.test(l) && !/Women/i.test(l)) return "مباراة ودية دولية";
  return map[l] || l;
}

// user rule 2026-10-25: never mention Israel or the UAE (teams, clubs, players' clubs, leagues) on the page
const UAE_NT_ALT = "emirat|إمارات|امارات|\\bUAE\\b|"; // wg09-F03: the UAE-national-team alternatives, single source of truth for BANNED + BANNED_NO_UAE_NT (a literal replace on BANNED.source silently no-ops if the alternatives are ever edited)
const BANNED = new RegExp("israel|إسرائيل|اسرائيل|" + UAE_NT_ALT + "maccabi|hapoel|beitar|bnei|ironi|ashdod|haifa|tel[ -]?aviv|jerusalem|مكابي|هبوعيل|بيتار|حيفا|تل ?أبيب|أشدود|al[- ]ain\\b|shabab al[- ]ahli|al[- ]wahda|al[- ]jazira|sharjah|al[- ]nasr dubai|al[- ]wasl|baniyas|ajman|khor fakkan|dubai|abu dhabi|ADNOC|fujairah|kalba|al[- ]dhafra|bani yas", "i");
const BANNED_NO_UAE_NT = new RegExp(BANNED.source.replace(UAE_NT_ALT, ""), "i");
const EMIRATES_NON_UAE = /emirates\s+fa\s+cup|emirates\s+stadium/gi; // wg09-F04: sponsored names, not UAE entities — "Emirates FA Cup" is the English FA Cup, "Emirates Stadium" is Arsenal's ground
let BAN_UAE_NT = false; // legacy, tests only: production no longer reads this — isBanned(s, allowUaeNt) is purely parametric, so concurrent requests in one isolate cannot observe each other's flag
const isBanned = (s, allowUaeNt = false) => (allowUaeNt ? BANNED_NO_UAE_NT : BANNED).test(String(s || "").replace(EMIRATES_NON_UAE, "")); // allowUaeNt travels with the request (per-call), never in module state — wg09-F04 carve-out kept
function _setBanUae(v) { BAN_UAE_NT = !!v; } // tests only (legacy: no production reader remains)
const uaeLive = (env, raw) => env.ASIAN_CUP === "true" && env.ASIAN_CUP_UAE === "true" && /Asian Cup/i.test(String(raw || "").split("\n").slice(0, 3).join(" ")) && !/qualif/i.test(String(raw || ""));
const uaeOk = (env, k) => env.ASIAN_CUP_UAE === "true" && (k === "afc.asian.cup" || k === "asian");
// score card image via Cloudinary text overlays (cloud rilfrzt6, base images kahwa_{type}, font CairoBold.ttf)
let CAP_EXEMPT = false;
let CARD = null;
const cenc = (s) => encodeURIComponent(s).replace(/%2C/g, "%252C").replace(/%2F/g, "%252F");
const csz = (s, w, max, min = 28) => Math.max(min, Math.min(max, Math.floor(w / (0.55 * Math.max(1, [...s].length))))); // wg10-F01: floor is now a parameter (default 28, so all existing callers are unchanged) — long team names can shrink below 28

// ===== Crests / flags on live cards (user 2026-10-27): ESPN team logos per league, TheSportsDB badges for the Algerian league, flagcdn for
// national teams. A crest is used only when exactly one team of the source matches (normalized name or same dictionary Arabic name); both teams
// must have one, else the card stays text-only and the miss is logged in /?review=1 (kind C). Lists cached 7 days in the state store (crestl:<src>).
const CREST_LG = { "epl.goalbot.dev": ["eng.1", "eng.2"], "laliga.goalbot.dev": ["esp.1", "esp.2"], "seriea.goalbot.dev": ["ita.1", "ita.2"], "bundesliga.goalbot.dev": ["ger.1", "ger.2"], "ligue1.goalbot.dev": ["fra.1", "fra.2"], // 2nd divisions 2026-11-14: cup matches bring 2nd-tier clubs (Clermont Foot, Ligue 2 — crest-miss 2026-11-14)
  "ucl.goalbot.dev": ["uefa.champions", "uefa.europa", "uefa.europa.conf"], "caf.goalbot.dev": ["caf.champions", "caf.confed"], "algeria.goalbot.dev": ["tsdb:4753"] };
const CREST_ALL = ["uefa.champions", "eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.europa"];
const NAT_ISO = Object.fromEntries(("algeria:dz,morocco:ma,tunisia:tn,egypt:eg,libya:ly,sudan:sd,mauritania:mr,senegal:sn,mali:ml,ivory coast:ci,cote d ivoire:ci,ghana:gh,nigeria:ng,cameroon:cm,"
  + "south africa:za,dr congo:cd,congo dr:cd,congo:cg,burkina faso:bf,guinea:gn,gabon:ga,togo:tg,benin:bj,niger:ne,zambia:zm,angola:ao,kenya:ke,uganda:ug,tanzania:tz,ethiopia:et,cape verde:cv,cabo verde:cv,"
  + "equatorial guinea:gq,mozambique:mz,madagascar:mg,comoros:km,gambia:gm,the gambia:gm,sierra leone:sl,liberia:lr,zimbabwe:zw,namibia:na,botswana:bw,rwanda:rw,burundi:bi,malawi:mw,guinea bissau:gw,"
  + "central african republic:cf,chad:td,djibouti:dj,somalia:so,eritrea:er,south sudan:ss,lesotho:ls,eswatini:sz,mauritius:mu,seychelles:sc,sao tome and principe:st,"
  + "saudi arabia:sa,qatar:qa,iraq:iq,jordan:jo,syria:sy,lebanon:lb,palestine:ps,oman:om,bahrain:bh,kuwait:kw,yemen:ye,united arab emirates:ae,uae:ae,iran:ir,japan:jp,south korea:kr,korea republic:kr,"
  + "north korea:kp,china:cn,china pr:cn,australia:au,uzbekistan:uz,india:in,thailand:th,vietnam:vn,indonesia:id,malaysia:my,kyrgyzstan:kg,tajikistan:tj,"
  + "france:fr,spain:es,germany:de,italy:it,england:gb-eng,scotland:gb-sct,wales:gb-wls,northern ireland:gb-nir,republic of ireland:ie,ireland:ie,portugal:pt,netherlands:nl,belgium:be,croatia:hr,"
  + "switzerland:ch,austria:at,denmark:dk,sweden:se,norway:no,finland:fi,iceland:is,poland:pl,czechia:cz,czech republic:cz,slovakia:sk,hungary:hu,romania:ro,bulgaria:bg,serbia:rs,slovenia:si,"
  + "bosnia and herzegovina:ba,montenegro:me,north macedonia:mk,albania:al,kosovo:xk,greece:gr,turkey:tr,turkiye:tr,ukraine:ua,georgia:ge,armenia:am,azerbaijan:az,kazakhstan:kz,cyprus:cy,luxembourg:lu,"
  + "brazil:br,argentina:ar,uruguay:uy,colombia:co,chile:cl,peru:pe,ecuador:ec,paraguay:py,bolivia:bo,venezuela:ve,mexico:mx,united states:us,usa:us,canada:ca,costa rica:cr,panama:pa,jamaica:jm,honduras:hn,"
  + "el salvador:sv,guatemala:gt,haiti:ht,trinidad and tobago:tt,curacao:cw,new zealand:nz,"
  // 2026-11-14: Pakistan + Bangladesh crest-miss (FT post 122111105751518080 went out flag-less) — NAT_ISO lacked them; completed here with all
  // other missing FIFA members so no national team in any feed (AFC/CAF/UEFA/CONMEBOL/CONCACAF/WC) misses its flag again. Keys must match teamKey()
  // output (lowercase, spaces, "st"->"saint", diacritics stripped); codes are flagcdn ISO alpha-2.
  + "pakistan:pk,bangladesh:bd,nepal:np,sri lanka:lk,myanmar:mm,afghanistan:af,turkmenistan:tm,singapore:sg,philippines:ph,cambodia:kh,laos:la,lao pdr:la,brunei:bn,brunei darussalam:bn,mongolia:mn,hong kong:hk,macau:mo,macao:mo,taiwan:tw,chinese taipei:tw,maldives:mv,bhutan:bt,timor leste:tl,east timor:tl,guam:gu,"
  + "fyr macedonia:mk,macedonia:mk,bosnia:ba,faroe islands:fo,gibraltar:gi,liechtenstein:li,malta:mt,andorra:ad,san marino:sm,moldova:md,estonia:ee,latvia:lv,lithuania:lt,belarus:by,russia:ru,"
  // 2026-11-15: and-less aliases — ESPN/feed write "Bosnia-Herzegovina" (key "bosnia herzegovina"),
  // "Trinidad & Tobago" etc.; without these the flag/crest/ESPN lookups miss.
  + "bosnia herzegovina:ba,trinidad tobago:tt,saint kitts nevis:kn,antigua barbuda:ag,sao tome principe:st,saint vincent grenadines:vc,turks caicos:tc,turks caicos islands:tc,"
  + "guyana:gy,suriname:sr,"
  + "belize:bz,nicaragua:ni,dominican republic:do,cuba:cu,bermuda:bm,barbados:bb,grenada:gd,saint lucia:lc,saint vincent and the grenadines:vc,antigua and barbuda:ag,saint kitts and nevis:kn,dominica:dm,aruba:aw,bahamas:bs,puerto rico:pr,us virgin islands:vi,u s virgin islands:vi,british virgin islands:vg,cayman islands:ky,turks and caicos:tc,turks and caicos islands:tc,anguilla:ai,montserrat:ms,martinique:mq,guadeloupe:gp,french guiana:gf,sint maarten:sx,saint martin:mf,bonaire:bq,"
  + "fiji:fj,papua new guinea:pg,solomon islands:sb,vanuatu:vu,new caledonia:nc,tahiti:pf,samoa:ws,american samoa:as,tonga:to,cook islands:ck,kiribati:ki,tuvalu:tv").split(",").map((x) => x.split(":")));
const NAT_ACTORS = /^(uefa|conmebol|afc|concacaf|worldcup)\.goalbot\.dev$/;
async function crestList(env, src) {
  const ck = "crestl:" + src;
  try { const c = await env.STATE.get(ck); if (c) return JSON.parse(c); } catch {}
  const L = [];
  try {
    if (src.startsWith("tsdb:")) return null; // per-team search (free key's lookup_all_teams returns a fixed sample of another league!)
    else {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${src}/teams`, { signal: AbortSignal.timeout(8000) })).json();
      for (const { team: t } of j.sports?.[0]?.leagues?.[0]?.teams || []) { const u = (t.logos || [])[0]?.href; if (u) L.push({ n: [t.displayName, t.shortDisplayName, t.name].filter(Boolean), u }); }
    }
  } catch { return null; }
  if (L.length) { try { await env.STATE.put(ck, JSON.stringify(L), { expirationTtl: 7 * 86400 }); } catch {} }
  else { try { await env.STATE.put(ck, "[]", { expirationTtl: 3600 }); } catch {} try { await guardLog(env, "crest_empty", src, []); } catch {} } // wg10-F02: a logo-less source is cached empty for 1h (was refetched on every card, up to 10 ESPN /teams fetches per card) and logged; a fetch error still caches nothing (retry next card, as in crestTsdb)
  return L.length ? L : null;
}
function crestMatch(L, name) {
  const t = teamKey(name); if (!t.k || t.women || t.youth) return null;
  const ar = teamLookup(name);
  const hit = L.filter((x) => x.n.some((n) => { const q = teamKey(n); return !q.women && !q.youth && (q.k === t.k || (ar && teamLookup(n) === ar)); }));
  const us = [...new Set(hit.map((x) => x.u))];
  return us.length === 1 ? us[0] : null;
}
async function crestFor(env, name, actor = "") {
  const t = teamKey(name || ""); if (!t.k || t.women || t.youth) return null;
  const iso = NAT_ISO[t.k]; if (iso) return { u: `https://flagcdn.com/w320/${iso}.png`, flag: true }; // a country name is never a club name in these feeds
  if (NAT_ACTORS.test(actor)) return null;
  const own = CREST_LG[actor] || [], srcs = [...own, ...CREST_ALL.filter((x) => !own.includes(x))].slice(0, own.length + 2);
  for (const s of srcs) {
    if (s.startsWith("tsdb:")) { const u = await crestTsdb(env, name, "Algerian Ligue 1"); if (u) return { u }; continue; }
    const L = await crestList(env, s); if (!L) continue; const u = crestMatch(L, name); if (u) return { u }; }
  const ug = await crestTsdb(env, name, null); if (ug) return { u: ug }; // general TheSportsDB fallback (2026-11-14: lower-division cup clubs)
  return null;
}
async function crestTsdb(env, name, league) { // TheSportsDB team search; accepted only for exact normalized name/alternate + unique badge.
  // league set -> only that league (Algerian path); league null -> any league (general club fallback, 2026-11-14: lower-division cup clubs
  // like Vendée Fontenay are in no ESPN list). Retries accent-stripped (Vendée -> Vendee). A fetch error caches nothing (retry next card).
  const q0 = teamQual(name); // wg10-F04: qualifier of the queried name ("rc" for "Estudiantes (RC)", "" when unqualified)
  const ck = (league ? "crestt:" : "cresttg:") + teamKey(name).k + (q0 ? "|" + q0 : "");
  try { const c = await env.STATE.get(ck); if (c !== null && c !== undefined) return c || null; } catch {}
  let u = null, ok = false;
  for (const q of [...new Set([name, nmBase(name)])]) {
    if (u) break;
    try {
      const j = await (await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) })).json();
      ok = true;
      const hit = (j.teams || []).filter((t) => (!league || t.strLeague === league) && t.strBadge && [t.strTeam, ...String(t.strTeamAlternate || "").split(",")].some((n) => n.trim() && teamKey(n).k === teamKey(name).k && (!q0 || teamQual(n) === q0))); // wg10-F04: a qualified query accepts only a candidate carrying the same qualifier — a lone same-key sibling can no longer lend its badge (or its 30-day cache slot) to the other sibling
      const us = [...new Set(hit.map((t) => t.strBadge))]; u = us.length === 1 ? us[0] : null;
    } catch {}
  }
  if (ok) { try { await env.STATE.put(ck, u || "", { expirationTtl: u ? 30 * 86400 : 86400 }); } catch {} }
  return u;
}
async function cardCrests(env, card, actor) { // sets card.hcr / card.acr only when BOTH are verified
  if (env.CARD_CRESTS === "false" || !card || !card.homeEn || !card.awayEn) return;
  try {
    const [h, a] = [await crestFor(env, card.homeEn, actor), await crestFor(env, card.awayEn, actor)];
    if (h && a) { card.hcr = h; card.acr = a; return; }
    for (const [n, c] of [[card.homeEn, h], [card.awayEn, a]]) if (!c) await nmReview(env, n, "C", "", "crest-miss " + actor);
  } catch {}
}
async function warmCard(url, fallback) { // render once before publishing: a transient Cloudinary error on a crest card falls back to a variant, then to text-only
  for (const u of [url, url.replace("/q_87/", "/q_86/")]) {
    try { const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (r.ok && /image/.test(r.headers.get("content-type") || "")) return u; } catch {}
  }
  return fallback();
}
function crestLayers(c) { // inside the score band, at the outer ends; names move inward
  const one = (cr, g) => cr.flag
    ? `l_fetch:${b64u(cr.u)},w_118,h_80,c_fit,r_8/fl_layer_apply,g_${g},x_38,y_198`
    : `l_fetch:${b64u(cr.u)},w_112,h_112,c_pad,b_rgb:00000000/fl_layer_apply,g_${g},x_38,y_198`;
  return [one(c.hcr, "east"), one(c.acr, "west")];
}
// OFFICIAL LOGOS FIRST (user rule 2026-10-28 01:27 «الأولوية للرسمي دائما اذا كان لا يضر الصفحة»): every card about an African CLUB competition
// carries that competition's OFFICIAL logo (CAF CL = kahwa_br/cxl_cafcl, Confederation Cup = kahwa_logo_cafcc from Wikipedia, CAF Super Cup =
// kahwa_br/cxl_cafsc). Our gold Africa emblem (kahwa_caf_emblem) is only the fallback for a CAF key without an official file, or forced by CAF_EMBLEM=true.
// Detected by ESPN league id (CAF_LG), exact feed league name (CAF_LG_NAMES) or cx logo key (CAF_LOGO_KEYS). Extra placements off: CAF_MARKS=false.
const CAF_EMB_ID = "kahwa_caf_emblem";
const CAF_OFFICIAL = { cafcl: "kahwa_br:cxl_cafcl", cafcc: "kahwa_logo_cafcc", cafsc: "kahwa_br:cxl_cafsc" };
const CAF_LG_KEY = { "caf.champions": "cafcl", "caf.confed": "cafcc", "caf.super_cup": "cafsc", "caf.nations_qual": "cafnq", "caf.nations": "cafnq" }; // wg10-F03: AFCON finals ("caf.nations") was missing while the qualifiers were covered — finals fixtures now get the CAF mark (gold emblem fallback, no official file for cafnq)
const CAF_NAME_KEY = { "CAF Champions League": "cafcl", "CAF Confederation Cup": "cafcc", "CAF Super Cup": "cafsc", "Africa Cup of Nations - Qualification": "cafnq", "Africa Cup of Nations": "cafnq" }; // wg10-F03: see CAF_LG_KEY
const CAF_LG = new Set(Object.keys(CAF_LG_KEY));
const CAF_LG_NAMES = new Set(Object.keys(CAF_NAME_KEY));
const CAF_LOGO_KEYS = new Set(["cafcl", "cafcc", "cafsc", "cafnq"]);
let CAF_EMB_ON = true; // extra CAF placements (live corner, lineup, bracket, fallback card)
let CAF_FORCE_EMB = false; // CAF_EMBLEM=true -> our emblem instead of the official logos (emergency only)
const cafLayerId = (key) => (!CAF_FORCE_EMB && CAF_OFFICIAL[key]) ? CAF_OFFICIAL[key] : CAF_EMB_ID;
const cafMarkL = (key, w, g, x, y) => `l_${cafLayerId(key)},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`;
const cafEmbL = (w, g, x, y) => `l_${CAF_EMB_ID},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`;
function cardUrl(type, c) {
  const L = [];
  const t = (txt, size, col, g, x, y) => L.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(txt, true).text)},co_rgb:${col}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const cr = c.hcr && c.acr;
  if (cr) L.push(...crestLayers(c));
  if (c.lg) t(c.lg, csz(c.lg, c.caf ? 500 : 700, 34), "FFD400", "north", c.caf ? 100 : 0, 48); // world-class header: competition name on every card (research 2026-11-14: every big channel does it) — shifted right when the emblem sits top-right, so it clears the baked KAHWA badge (left) and the emblem (right)
  if (c.home) t(c.home, cr ? csz(c.home, 250, 56, 16) : csz(c.home, 330, 64, 16), "FFFFFF", "east", cr ? 168 : 70, 200); // wg10-F01: min 16 — the 24-char audit name computes to 18 (237px vs the 250px crest budget), below the old 28 floor that rendered it at 370px over the score digits
  if (c.away) t(c.away, cr ? csz(c.away, 250, 56, 16) : csz(c.away, 330, 64, 16), "FFFFFF", "west", cr ? 168 : 70, 200);
  if (type !== "ko") { t(String(c.hs), 120, "FFD400", "center", 72, 195); t(String(c.as), 120, "FFD400", "center", -72, 195); }
  if (c.hsc || c.asc) {
    const n = Math.max((c.hsc || "").split("\n").length, (c.asc || "").split("\n").length);
    const longest = Math.max(...[c.hsc, c.asc].join("\n").split("\n").map((x) => [...x].length));
    const fs = Math.max(20, Math.min(36, Math.floor(165 / (n * 1.55)), Math.floor(440 / (0.5 * Math.max(1, longest)))));
    const st = (txt, g, al) => txt && L.push(`l_text:CairoBold.ttf_${fs}_${al}_line_spacing_-4:${cenc(guardText(txt, true).text)},co_rgb:FFD400/fl_layer_apply,g_${g},x_70,y_845`);
    st(c.hsc, "north_east", "right"); st(c.asc, "north_west", "left");
  } else if (c.sub) t(c.sub, csz(c.sub, 960, type === "goal" ? 64 : 58), type === "goal" ? "FFD400" : "FFFFFF", "center", 0, 390); // goal: scorer line is the hero (gold, larger); others: competition name when no scorers
  if (type === "ko" && c.dt) t(c.dt, csz(c.dt, 960, 24), "FFFFFF", "north", 0, 958); // KO fixture line: date + three clocks
  if (type === "ft" && c.pp) L.unshift(...ppLayers(c.pp));
  if (c.caf && CAF_EMB_ON) L.push(cafMarkL(c.caf === true ? "" : c.caf, 124, "north_east", 50, 28));
  const base = (type === "ht" || type === "red") ? `kahwa_br/kahwa_${type}` : `kahwa_${type}`; // ht + red bases live under kahwa_br/ (unsigned preset forces the folder)
  return `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_87/${base}.jpg`;
}
// Merged FT/HT stats card (owner 2026-11-14): one card carrying score + scorers + the 6-row stats table,
// on the kahwa_br/kahwa_stats_pro3 base (blue number cells + white numbers, scorer line under the score
// band). Caller uses it ONLY when c.stats exists AND both teams have crests (hcr/acr); otherwise the
// standard cardUrl above. Geometry verified against the rendered pro3 sample (merged-ft.jpg, 2026-11-14).
function statsCardUrl(type, c) {
  const L = [];
  const t = (txt, size, col, g, x, y) => L.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(txt, true).text)},co_rgb:${col}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  t(type === "ft" ? "نهاية المباراة" : "نهاية الشوط الأول", 84, "FFFFFF", "north", 0, 40);
  if (c.lg) t(c.lg, csz(c.lg, 700, 28), "FFD400", "north", 0, 135);
  const fl = (cr, g) => { if (!cr || !cr.u) return; L.push(cr.flag ? `l_fetch:${b64u(cr.u)},w_118,h_80,c_fit,r_8/fl_layer_apply,g_${g},x_176,y_200` : `l_fetch:${b64u(cr.u)},w_84,h_84,c_fit/fl_layer_apply,g_${g},x_176,y_200`); };
  fl(c.hcr, "north_west"); fl(c.acr, "north_east");
  if (c.home) t(c.home, csz(c.home, 250, 32), "FFFFFF", "north", -305, 295);
  if (c.away) t(c.away, csz(c.away, 250, 32), "FFFFFF", "north", 305, 295);
  t(String(c.hs), 140, "FFD400", "center", -72, -250); t("-", 140, "FFFFFF", "center", 0, -250); t(String(c.as), 140, "FFD400", "center", 72, -250);
  const scLine = [c.hsc, c.asc].filter(Boolean).join("\n").split("\n").filter(Boolean).join("، ");
  if (scLine) t(scLine, csz(scLine, 960, 34), "FFD400", "north", 0, 416);
  const rows = [["الاستحواذ (%)", c.stats.home.poss, c.stats.away.poss], ["التسديدات", c.stats.home.shots, c.stats.away.shots], ["على المرمى", c.stats.home.onTarget, c.stats.away.onTarget], ["التمريرات", c.stats.home.passes, c.stats.away.passes], ["دقة التمرير (%)", c.stats.home.passPct, c.stats.away.passPct], ["الركنيات", c.stats.home.corners, c.stats.away.corners]];
  rows.forEach(([label, h, a], r) => { const y0 = 455 + r * 75; t(label, 30, "FFFFFF", "north", 0, y0 + 22); t(String(h), 40, "FFFFFF", "north", -395, y0 + 17); t(String(a), 40, "FFFFFF", "north", 395, y0 + 17); });
  if (c.caf && CAF_EMB_ON) L.push(cafMarkL(c.caf === true ? "" : c.caf, 70, "north", 0, 920));
  return `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_87/kahwa_br/kahwa_stats_pro3_ftr.jpg`;
}
// ---------- FIFA ranking (owner 2026-11-15: post the ranking every time FIFA
// publishes a new one; Momo waits for the OFFICIAL 18 Nov 2026 release, NOT
// the live/unofficial projection). PRIMARY source (owner 2026-11-15, "ركبو
// في البوت"): FIFA's own FDCP API — found by JS-chunk analysis, verified live
// 2026-11-15, NO auth/key: the schedule endpoint serves the official table
// (211 teams) and the ranking page's _next/data JSON gives lastUpdateDate +
// the current schedule id. GATE: before publication the schedule endpoint
// serves the LIVE table, so a post is allowed ONLY when lastUpdateDate flips
// to a new edition date — the DATE, never the table, decides. FALLBACK leg:
// the Wikipedia module (official, structured, free) — any FIFA failure falls
// back to it, fail-closed. NOTE: the OLD api.fifa.com /api/v3/rankings path
// is STALE (Jul 2026) and ignores dateId — do NOT use it; the live path is
// /api/v3/fifarankings/rankings/rankingsbyschedule. FIFA publishes ~5-6x/year,
// NOT strictly monthly; the Worker detects a new release by polling
// lastUpdateDate, whatever the date. Schedule-id pattern (validated):
// FRS_Male_Football_<previous-edition-date>, e.g. the 18 Nov 2026 edition is
// FRS_Male_Football_20261007 — but the id is ALWAYS read from the _next/data
// JSON, never hardcoded. Card base: kahwa_br/kahwa_ranking
// (1080x1080, title + footer baked in; rows + date as text layers).
const FIFA_RANK_WIKI_API = "https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=Module:SportsRankings/data/FIFA_World_Rankings&rvprop=content&rvslots=main&format=json&formatversion=2";
const FIFA_MONTHS_EN = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
const FIFA_MONTHS_AR = ["", "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const FIFA_ARAB_TEAMS = ["Morocco", "Egypt", "Tunisia", "Algeria", "Saudi Arabia", "Qatar", "Iraq", "Jordan", "Oman", "Bahrain", "Kuwait", "Lebanon", "Syria", "Palestine", "Libya"]; // owner rule: UAE never mentioned (wg11-F01) — "United Arab Emirates" removed; tr() still maps it but no ranking path may select it
function fifaDateStr(d) { // {day, month, year} -> {iso:"2026-10-07", ar:"7 أكتوبر 2026"}
  const m = FIFA_MONTHS_EN[d.month] || 0;
  return { iso: `${d.year}-${String(m).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`, ar: `${d.day} ${FIFA_MONTHS_AR[m] || d.month} ${d.year}` };
}
const FIFA_RANK_PAGE = "https://inside.fifa.com/fifa-rankings/world-ranking/men";
const FIFA_RANK_SCHED_API = "https://api.fifa.com/api/v3/fifarankings/rankings/rankingsbyschedule";
function fifaIsoDate(iso) { // "2026-10-07T10:10:08.375Z" -> {iso:"2026-10-07", ar:"7 أكتوبر 2026"}
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return null;
  const mo = +m[2];
  return { iso: `${m[1]}-${m[2]}-${m[3]}`, ar: `${+m[3]} ${FIFA_MONTHS_AR[mo] || mo} ${m[1]}` };
}
async function fifaRankingFetchFifa(env) { // FIFA-first; null on ANY failure (caller falls back to Wikipedia)
  try {
    const html = await (await fetch(FIFA_RANK_PAGE, WUA)).text();
    let bid = null;
    const ndm = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (ndm) { try { bid = JSON.parse(ndm[1]).buildId || null; } catch {} }
    if (!bid) { const lm = html.replace(/\\\//g, "/").match(/\/_next\/data\/([^\/]+)\/fifa-rankings\/world-ranking\/men\.json/); bid = lm ? lm[1] : null; }
    if (!bid) return null;
    const nd = await (await fetch(`https://inside.fifa.com/_next/data/${bid}/fifa-rankings/world-ranking/men.json`, WUA)).json();
    const rk = nd?.pageProps?.pageData?.ranking;
    if (!rk?.lastUpdateDate) return null;
    const updated = fifaIsoDate(rk.lastUpdateDate);
    if (!updated) return null;
    const next = rk.nextUpdateDate ? fifaIsoDate(rk.nextUpdateDate) : null;
    let sid = null;
    outer: for (const y of (rk.dates || [])) for (const d of (y.dates || [])) if (d.iso === rk.lastUpdateDate) { sid = d.id; break outer; }
    if (!sid) return null;
    const r = await fetch(`${FIFA_RANK_SCHED_API}?rankingScheduleId=${sid}&language=all`);
    if (!r.ok) return null;
    const j = await r.json();
    const rows = (j?.Results || []).map((x) => {
      const names = Array.isArray(x.TeamName) ? x.TeamName : [];
      const en = names.find((n) => n.Locale === "en-GB")?.Description || names[0]?.Description || "";
      return { team: en, rank: +x.Rank, move: +x.RankingMovement, pts: +x.TotalPoints };
    }).filter((x) => x.team && x.rank > 0).sort((a, b) => a.rank - b.rank);
    if (rows.length < 20) return null;
    return { updated, next, rows, alg: rows.find((x) => x.team === "Algeria") || null, via: "fifa" };
  } catch { return null; }
}
async function fifaRankingFetchWiki(env) { // -> {updated, next, rows:[{team,rank,move,pts}], alg} | {err} (fallback leg)
  try {
    const r = await fetch(FIFA_RANK_WIKI_API, WUA);
    if (!r.ok) return { err: "wiki http " + r.status };
    const j = await r.json();
    const content = j?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
    if (!content) return { err: "wiki no content" };
    const up = content.match(/data\.updated\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    const nx = content.match(/data\.next\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    if (!up) return { err: "wiki no updated date" };
    const rows = [...content.matchAll(/\{\s*"([^"]+)",\s*(-?\d+),\s*(-?\d+),\s*([\d.]+)/g)].map((m) => ({ team: m[1], rank: +m[2], move: +m[3], pts: +m[4] }));
    if (rows.length < 20) return { err: "wiki only " + rows.length + " rows" };
    return { updated: fifaDateStr({ day: +up[1], month: up[2], year: +up[3] }), next: nx ? fifaDateStr({ day: +nx[1], month: nx[2], year: +nx[3] }) : null, rows, alg: rows.find((x) => x.team === "Algeria") || null };
  } catch (e) { return { err: "wiki fetch " + String(e).slice(0, 80) }; }
}
async function fifaRankingFetch(env) { // -> {updated, next, rows, alg, via:"fifa"|"wiki"} | {err}; FIFA first, Wikipedia fallback
  const f = await fifaRankingFetchFifa(env);
  if (f) return f;
  const w = await fifaRankingFetchWiki(env);
  if (w.err) return w;
  return { ...w, via: "wiki" };
}
function fifaRowAr(r) { // one Top-20 row for the card: "5. المغرب  1807.37 (+2)" (USA short: "أمريكا")
  const name = r.team === "USA" ? "أمريكا" : tr(r.team);
  const mv = r.move > 0 ? ` (+${r.move})` : r.move < 0 ? ` (${r.move})` : "";
  return `${r.rank}. ${name}  ${r.pts.toFixed(2)}${mv}`;
}
function rankingCardUrl(rows, updated) { // COMBINED card (owner 2026-11-15, v3 sample bein-inspired-ranking-combined-v3.jpg): ONE portrait 1080x1350 base
  // kahwa_br/kahwa_ranking_combined3 — world Top 10 (2 cols x 5) + Arab Top 10 (2 cols x 5). (v1 base kahwa_ranking_combined is ORPHANED: it baked the
  // date "7 أكتوبر 2026", wrong for the 18 Nov release. combined3 has NO baked date — the date is the dynamic layer below.) BASE CONTRACT:
  // the base carries everything STATIC baked in — hero photo band (full Spain team, world #1) + KAHWA SPORTS badge + gold "تصنيف الفيفا" title,
  // both gold-outline panels, the gold "المنتخبات العربية" header and the footer, plus the 20 EMPTY white pills + gold rank chips (no text
  // — combined3, baked 2026-11-15; v1/v2 bases are ORPHANED). This function draws ONLY the dynamic layers: the date line + per pill (flag
  // image, rank number on the chip, "name points (move)"). Pill geometry (v3, exact): world y0=425, arab y0=905, step=78, half-height 30;
  // flag centre rel +125 (84x56), main text centred rel -82. FLAG ASSETS live on Cloudinary at kahwa_br/kahwa_flags/<iso> (the unsigned preset
  // forces the kahwa_br folder; referenced in layers as l_kahwa_br:kahwa_flags:<iso> — plain l_kahwa_flags:<iso> 400s "Resource not found").
  // HARD RULE: Algeria identical to every other Arab team — no highlight, no special colour, anywhere.
  const L = [];
  xl(L, "التصنيف الرسمي - " + updated.ar, 30, "FFFFFF", "north", 0, 283); // dynamic date (v3 date_y=300 centre; y=283 renders centred at 300 — verified by measurement on the live render)
  const pill = (r, col, yc) => {
    const iso = NAT_ISO[teamKey(r.team).k];
    if (iso) L.push(`l_kahwa_br:kahwa_flags:${iso},w_84,h_56,c_fit/fl_layer_apply,g_north,x_${col + 125},y_${yc - 28}`); // flags live at public_id kahwa_br/kahwa_flags/<iso> (unsigned preset forces the kahwa_br folder; each / becomes : in a layer) — missing ISO -> skip flag, never break the URL
    L.push(`l_text:CairoBold.ttf_30:${r.rank}/fl_layer_apply,g_north,x_${col + 201},y_${yc - 16}`); // rank on the baked gold chip (no co_rgb: Cloudinary default black; sample navy 10,14,46 is ~black on white — omitting the 14 chars x 40 layers keeps the URL under 5.6K)
    const nm = r.team === "USA" ? "أمريكا" : tr(r.team);
    const mv = r.move > 0 ? ` (+${r.move})` : r.move < 0 ? ` (${r.move})` : " –"; // ASCII move: CairoBold has NO ▲▼ glyphs (verified: tofu boxes) — proven (+2)/(-1) style
    const main = `${nm} ${r.pts.toFixed(2)}${mv}`;
    const size = Math.max(22, Math.min(28, Math.floor(280 / (0.55 * Math.max(1, [...main].length))))); // fit the 306px slot (csz floors at 28, too big here)
    L.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(main, true).text)}/fl_layer_apply,g_north,x_${col - 82},y_${yc - Math.floor(size / 2) - 1}`); // no co_rgb (default black, see rank layer)
  };
  rows.slice(0, 10).forEach((r, i) => pill(r, i < 5 ? 270 : -270, 425 + (i % 5) * 78)); // world Top 10
  rows.filter((r) => FIFA_ARAB_TEAMS.includes(r.team)).sort((a, b) => a.rank - b.rank).slice(0, 10)
    .forEach((r, i) => pill(r, i < 5 ? 270 : -270, 905 + (i % 5) * 78)); // Arab Top 10, same pill style
  return `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_87/kahwa_br/kahwa_ranking_combined3.jpg`;
}
function rankingCaption(d) { // dynamic caption from the parsed data (works for any release; no HH:MM time, so threeClockOk passes)
  const top20 = d.rows.slice(0, 20);
  const top1 = top20[0];
  const climber = [...top20].filter((r) => r.move > 0).sort((a, b) => b.move - a.move)[0] || null;
  const faller = [...top20].filter((r) => r.move < 0).sort((a, b) => a.move - b.move)[0] || null;
  const arab = top20.find((r) => FIFA_ARAB_TEAMS.includes(r.team)) || null;
  const seen = new Set();
  const lines = [`⚽ التصنيف العالمي للفيفا — ${d.updated.ar} (رسمي)`];
  if (top1) { lines.push(`${flagOf(top1.team)}${tr(top1.team)} في الصدارة (${top1.pts.toFixed(2)} نقطة)`); seen.add(top1.team); }
  if (climber && !seen.has(climber.team)) { lines.push(`${flagOf(climber.team)}${tr(climber.team)} يقفز إلى المركز الـ${climber.rank} (+${climber.move})`); seen.add(climber.team); }
  if (faller && !seen.has(faller.team)) { lines.push(`${flagOf(faller.team)}${tr(faller.team)} يتراجع إلى المركز الـ${faller.rank} (${faller.move})`); seen.add(faller.team); }
  if (arab && !seen.has(arab.team)) { lines.push(`${flagOf(arab.team)}${tr(arab.team)} في المركز الـ${arab.rank} (${arab.pts.toFixed(2)} نقطة)`); seen.add(arab.team); }
  if (d.alg && !seen.has(d.alg.team)) { lines.push(`${flagOf(d.alg.team)}${tr(d.alg.team)} في المركز الـ${d.alg.rank} (${d.alg.pts.toFixed(2)} نقطة)`); seen.add(d.alg.team); } // wg12-F01: Algeria already listed as top1/climber/faller/first-Arab must not repeat
  lines.push(`📋 التصنيف الرسمي الصادر في ${d.updated.ar}`);
  if (d.next) lines.push(`📅 التصنيف القادم: ${d.next.ar}`);
  // PHOTO CREDIT (CC-BY, required): the combined card's hero band is the full Spain team photo (world #1) by Biso / Wikimedia Commons.
  // The credit is tied to the BASE photo — if #1 changes in a later release, the base needs a new photo and this line must change with it.
  // wg-d-F09 (additional fix, 30 Nov 2026): the credit MUST be Arabic-script — the Latin "Biso / Wikimedia Commons" tripped guardText's
  // latin-letters block, so bufferPost returned guard_block and NO ranking post could ever publish (rankingTick never reached the Make
  // fallback or the ranking:last mark). Attribution preserved by transliteration (بيسو / ويكيميديا كومنز), same author + source.
  lines.push("📷 منتخب إسبانيا — بيسو / ويكيميديا كومنز");
  lines.push("#كأس_العالم #الفيفا #تصنيف_الفيفا");
  return lines.join("\n");
}
async function rankingSeed(env, force = false) { // one-time deploy step: mark the current official release as already-handled, so the first cron run does not re-post it (the module still holds 7 Oct until FIFA publishes 18 Nov)
  const last = JSON.parse((await env.STATE.get("ranking:last")) || "null");
  if (last && !force) return { ok: false, err: "already-seeded", seeded: last.updated, kind: last.kind || null }; // re-seeding would silently suppress the current release's post: refuse unless force=1
  const d = await fifaRankingFetch(env);
  if (d.err) return { ok: false, err: d.err };
  await env.STATE.put("ranking:last", JSON.stringify({ updated: d.updated.iso, kind: "seeded", postedAt: new Date().toISOString(), top1: d.rows[0] ? d.rows[0].team : "", via: "seed", src: d.via }), { expirationTtl: 365 * 86400 });
  return { ok: true, seeded: d.updated.iso };
}
async function rankingTick(env, o = {}) { // -> {ok, dup?, posted?, updated, ...}; dry=1 builds without posting; dedupe on ranking:last (official release date)
  const dry = !!o.dry;
  const d = await fifaRankingFetch(env);
  if (d.err) return { ok: false, err: d.err };
  const last = JSON.parse((await env.STATE.get("ranking:last")) || "null");
  if (last && last.updated === d.updated.iso) return { ok: true, dup: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, src: d.via };
  const top20 = d.rows.slice(0, 20);
  const card = rankingCardUrl(d.rows, d.updated); // full rows: the Arab section needs ranks 25-81 (outside the Top 20); the card slices the world Top 10 itself
  const msg = tagify(rankingCaption(d));
  if (dry) return { ok: true, dry: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, card, msg, src: d.via };
  if (isBanned(msg)) return { ok: false, err: "banned" };
  if (!threeClockOk(msg)) return { ok: false, err: "three_clock" };
  if (!(await dayCap(env))) return { ok: false, err: "day_cap" };
  const bp = await bufferPost(env, msg, card);
  let via = "";
  if (bp === true) via = "buffer:" + (LAST_VIA || "chain");
  else if (bp) return { ok: false, err: "chain_skip:" + bp, updated: d.updated.iso };
  else {
    const r = await fetch(env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: "", image: card }) });
    if (!r.ok) return { ok: false, err: "make_fail:" + r.status, updated: d.updated.iso };
    via = "make";
  }
  // wg12-F02: the ranking:last mark must not take the post down with it — one retry, then report (posted:true) instead of throwing
  const lastRec = { updated: d.updated.iso, kind: "official", postedAt: new Date().toISOString(), top1: top20[0] ? top20[0].team : "", via, src: d.via };
  let rankSaved = true;
  try { await env.STATE.put("ranking:last", JSON.stringify(lastRec), { expirationTtl: 365 * 86400 }); }
  catch { try { await env.STATE.put("ranking:last", JSON.stringify(lastRec), { expirationTtl: 365 * 86400 }); } catch { rankSaved = false; } }
  if (!rankSaved) { await guardLog(env, "ranking_last_failed", "ranking:last write failed for " + d.updated.iso, []); return { ok: false, err: "ranking_last_failed", posted: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, via, card, src: d.via }; }
  return { ok: true, posted: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, via, card, src: d.via };
}
// owner rule 2026-11-14 (strong viewership only): domestic-cup detection for the cup gate in toArabic. A "cup" name that is really a
// national-team tournament, a super cup or the Club World Cup is NOT a domestic cup (those keep posting).
const CUP_RE = /cup|coupe|copa|coppa|pokal/i;
const NOT_CUP_RE = /nations|world cup|confederation cup|club world|intercontinental|super ?cup|supercup|supercopa|supercoppa|trophée|trophee|community shield|gulf cup|kirin|asian cup|arab cup|copa america|africa cup/i;
// owner rule 2026-11-14 (same order, extended to the league): 2nd-division league names. "Championship" is the EFL Championship; "Champions"
// (UEFA/CAF Champions League) does NOT contain "championship", so the big continental competitions are safe.
const DIV2_RE = /laliga 2|ligue 2|championship|segunda|serie b|2\. bundesliga|eerste divisie|liga portugal 2/i;
// owner rule 2026-11-15 ("دورة الكونكاكاف ننقل فقط المباريات المهمة" + "ماتقولوش نتائج الفرق الضعاف"):
// CONCACAF competitions — Nations League, Gold Cup, Champions Cup, qualifiers.
const CONCACAF_RE = /concacaf/i;
function toArabic(raw, actor = "", allowUaeNt = false) {
  CARD = null;
  if (isBanned(raw, allowUaeNt)) return null;
  // VAR: "❌⚽ VAR: Goal Disallowed 78'[ — ...]\nHome 1–1 Away\nLeague" -> rebuild as one line
  const L = raw.split("\n");
  if (/^❌⚽ VAR: Goal Disallowed/.test(L[0]) && L[1] && L[2]) raw = `VARX ${(L[0].match(/(\d+(?:\+\d+)?)'/) || [, "?"])[1]}' — ${L[1]}. ${L[2]}`;
  const text = raw.split("\n")[0];
  const sc = parseScore(text.replace(/\s\((?!agg)[^)]*\)/g, ""));
  if (!sc) return null;
  // small-match rule (2026-11-14): small matches -> FT only; Arab-team matches -> detailed
  const isFT = /^🏁 FULLTIME/.test(text);
  const isArab = CX_ARAB_NT.test(sc.home) || CX_ARAB_NT.test(sc.away);
  if (!bigTeam(sc.home) && !bigTeam(sc.away) && !isFT && !isArab) return null; // only popular matches (+ FT + Arab)
  // owner rule 2026-11-14 ("حبس ماتشات الدرجة الثانية فالكاس" + "لازم المباريات اللي تتنشر تكون عندها نسبة مشاهدة قوية"): a small match in a
  // DOMESTIC cup is not published at all, not even FT (cup minnow ties like Vendée Fontenay–Clermont flooded the page 2026-11-14). Big/Arab
  // cup ties still post; league FTs are unchanged ("don't miss 2nd-division matches" = the league).
  if (!bigTeam(sc.home) && !bigTeam(sc.away) && !isArab && CUP_RE.test(sc.league || "") && !NOT_CUP_RE.test(sc.league || "")) return null;
  // owner rule 2026-11-14, extended 18:15 CET ("مام فالدوري الدرجة الثانية ايضا مايتنشرش"): a 2nd-division LEAGUE match is not published
  // either, whatever the teams — categorical (a relegated big club's 2nd-division match is still a 2nd-division match). The feed carries no
  // 2nd-division league matches today (verified for ligue1: 0 Ligue 2 in the last 100 posts), so this gate guards any future source.
  if (DIV2_RE.test(sc.league || "")) return null;
  // owner rule 2026-11-15 ("دورة الكونكاكاف ننقل فقط المباريات المهمة" + "ماتقولوش نتائج الفرق الضعاف"):
  // CONCACAF: only IMPORTANT matches post — a match with NO big team posts NOTHING, not even FT.
  if (CONCACAF_RE.test(sc.league || "") && !bigTeam(sc.home) && !bigTeam(sc.away)) return null;
  let lg = actor.startsWith("algeria") && sc.league === "Ligue 1" ? "الرابطة المحترفة الأولى الجزائرية" : leagueAr(sc.league);
  const ht = (x) => `#[[${x}]]`;
  LG_UNMAPPED = ""; if (!lg || /[A-Za-z]/.test(lg)) { LG_UNMAPPED = sc.league || "?"; lg = ""; } // unknown competition -> omitted (a Latin name is blocked by the guard = lost post)
  const tag = `${lg ? `\n\n🏆 ${lg}` : ""}\n\n${[ht(tr(sc.home)), ht(tr(sc.away)), ...(lg ? [ht(lg)] : []), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ")}`;
  CARD = { home: tr(sc.home), away: tr(sc.away), hs: sc.hs, as: sc.as, sub: lg, lg, dt: koDtLine(), homeEn: sc.home, awayEn: sc.away, lgEn: sc.league, caf: CAF_NAME_KEY[String(sc.league || "").trim()] || false };
  let m;
  if ((m = text.match(/^VARX\s([\d+?]+)'/))) {
    return `❌ إلغاء الهدف بعد العودة لتقنية الفيديو في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  // Goals: "GOAL! 83' — T. Makubo scores for X." | "Name 39' — Goal for X." | "Name 39' — Own goal, for X." | "GOAL! 85' — X."
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores for\s(.+?)\.\s/))) {
    const pen = /pen/i.test(text) ? " (ركلة جزاء)" : "";
    CARD.sub = `${pl(m[2], m[3])} (${tr(m[3])}) في الدقيقة ${m[1]}${pen}`;
    return `⚽ هدف! ${pl(m[2], m[3])} يسجل لـ${tr(m[3])} في الدقيقة ${m[1]}${pen}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sGoal for\s(.+?)\.\s/))) {
    const pen = /pen/i.test(text) ? " (ركلة جزاء)" : "";
    CARD.sub = `${pl(m[1], m[3])} (${tr(m[3])}) في الدقيقة ${m[2]}${pen}`;
    return `⚽ هدف! ${pl(m[1], m[3])} يسجل لـ${tr(m[3])} في الدقيقة ${m[2]}${pen}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sOwn goal, for\s(.+?)\.\s/))) {
    CARD.sub = `هدف عكسي — ${pl(m[1])} لصالح ${tr(m[3])} في الدقيقة ${m[2]}`;
    return `⚽ هدف عكسي! ${pl(m[1])} يسجل خطأ في مرماه لصالح ${tr(m[3])} في الدقيقة ${m[2]}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\.\s/))) {
    CARD.sub = `هدف لـ${tr(m[2])} في الدقيقة ${m[1]}`;
    return `⚽ هدددف لـ${tr(m[2])} في الدقيقة ${m[1]}!\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^🏁 FULLTIME/.test(text)) return `${ftLine(sc)}\n\n${scoreLine(sc)}${tag}`;
  if (/^⏸️ HALFTIME/.test(text)) return `⏸️ نهاية الشوط الأول\n\n${scoreLine(sc)}${tag}`; // owner 2026-11-14: halftime card (live branch: before the GOALS_ONLY gate)
  if (env_kickoff && /^⚽ KICKOFF/.test(text)) return `🔔 انطلاق المباراة: ${flagOf(sc.home)}${tr(sc.home)} ضد ${flagOf(sc.away)}${tr(sc.away)}${tag}`;
  if ((m = text.match(/^PENALTY MISSED!\s([\d+]+)'\s—\s(.+?)'s penalty is (?:missed|saved) for\s(.+?)\.\s/))) {
    CARD.sub = `${pl(m[2], m[3])} (${tr(m[3])}) في الدقيقة ${m[1]}`;
    return `❌ ضربة جزاء ضائعة! ${pl(m[2], m[3])} يضيّع ركلة جزاء لـ${tr(m[3])} في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^PENALTY MISSED!/.test(text)) return `❌ ضربة جزاء ضائعة!\n\n${scoreLine(sc)}${tag}`;
  if ((m = text.match(/^🟥\s(?:Red Card|Second Yellow \(off\))\s([\d+]+)'\s(?:—\s(.+?)\s)?\((.+?)\)/))) { // owner 2026-11-15: red card posts (live branch: before the GOALS_ONLY gate)
    return `🟥 بطاقة حمراء${m[2] ? " لـ" + pl(m[2], m[3]) : ""} (${tr(m[3])}) في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  if (GOALS_ONLY) return null; // wg13-F02: the FT/HT/KO/missed-penalty branches below this gate were unreachable (GOALS_ONLY is const true) — deleted; the live branches above stay
  return null; // skip substitutions, yellow cards, lineups, ratings, 2nd half
}

// Volume rules (user OK 2026-10-26 "احسنت"): live goals/VAR/missed pens only for TOP matches; others = FT card only; kickoff only for TOP (user 14:08); daily cap DAILY_CAP (default 30); TOP kickoff/lineup/FT exempt.
// audit 2026-10-28: TOP is decided by team identity (isTopMatch/topLine, audit2 patch). This regex is only the fallback for an unparseable line:
// no bare "Atlético" (every Atlético X matched), no country words (league names like "Coupe de France" matched), reserve/other-country namesakes excluded.
const TOP_RE = /Real Madrid(?! Castilla| B\b)|\bBarcelona\b(?! SC| B\b| Atl)|Atl[eé]tico(?: de)? Madrid|Manchester City|Man City|Manchester United|Man United|\bLiverpool\b(?! Montevideo)|\bArsenal\b(?! Tula| de Sarand)|\bChelsea\b|\bBayern\b(?! II| Hof)|\bDortmund\b(?! II)|Paris S(?:aint|t\.?\b|G\b|-G\b)|\bPSG\b|\bInter\b(?! Miami| Turku| Club| Bratislava| Kashi| de )|Internazionale|AC Milan|Juventus(?! Next)|\bNapoli\b|MC Alger|USM Alger|CR Belouizdad|JS Kabylie|ES S[eé]tif/;
async function dayCap(env, exempt = false) {
  const k = "pday:" + new Date().toISOString().slice(0, 10), raw = await env.STATE.get(k);
  let n = parseInt(raw || "0");
  if (Number.isNaN(n)) { await guardLog(env, "day_cap_corrupt", "pday value corrupt: " + String(raw).slice(0, 80), []); n = 0; } // wg13-F01: a corrupt pday: value (e.g. "NaN") must count as 0, not poison every cap check
  if (!capAllowed(env, CAP_TIER, n, exempt)) { await guardLog(env, "day_cap", "tier " + (CAP_TIER || (exempt ? "exempt" : "C")) + " n=" + n, []); return false; }
  await env.STATE.put(k, String(n + 1), { expirationTtl: 172800 }); CAP_K = k; return true;
}
let STORY_AFTER = [];
// ===== Shadow failover (tffh copy only, 2026-11-10; live-post wiring phase 2, 2026-11-10) =====
// The Monobb558 worker stays the LIVE publisher; this tffh copy only WATCHES
// it. On every tick the copy fetches the live worker's public ?zstat=1 and
// reads lastOk (its last successful post). A postable big-team event seen by
// this copy is recorded in fo:pending; if the event is older than
// FO_GRACE_MS and the live worker's lastOk is still older than the event,
// the live worker is presumed dead. SHADOW MODE (FAILOVER_SHADOW="true",
// the default): only LOG "WOULD POST" (console + fo:shadow:last KV +
// guardLog) and post NOTHING. ARMED MODE (FAILOVER_SHADOW="false"):
// foPost() sends the event through the normal publish chain (bufferPost:
// buffer > zernio > woop > hermoso > shapeless), with the same claimOnce
// dedupe — a per-event fo:claim key first, then bufferPost's own pub:
// claim — and only while the master switch ENABLED is "true" (the same
// gate as the normal live-goal path; ENABLED2 governs the secondary jobs,
// which failover never touches). No extra day-cap slot: run__0 already
// counted the event when it was first seen. No story, no Make fallback.
// A failed post is retried on later ticks until the 15-min MAX_AGE window
// prunes the event; a dup/guard block drops it.
// Fail CLOSED: a failed ?zstat=1 fetch or a null lastOk means
// "inconclusive" — log it and post nothing. A network blip never flips.
// livePostWired in the foEvaluate result (and ?zstat=1) is true ONLY when
// the wiring exists AND the flag is armed AND ENABLED is "true".
// Live-goal loop only (daily/5-min jobs are NOT included here).
async function foCheck(env) { // liveness probe of the live (Monobb558) worker; never throws
  const url = (env.LIVE_URL || "https://kahwa-goalbot.monobb558.workers.dev") + "/?zstat=1";
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: env.QUOTA_KEY ? { "x-kahwa-key": env.QUOTA_KEY.trim() } : {} });
    if (!r.ok) return { ok: false, err: "http " + r.status, checkedAt: new Date().toISOString() };
    const j = await r.json().catch(() => null);
    const t = j && j.lastOk && j.lastOk.t ? Date.parse(j.lastOk.t) : NaN;
    if (!j || isNaN(t)) return { ok: false, err: "no lastOk", checkedAt: new Date().toISOString() };
    return { ok: true, lastOk: j.lastOk.t, lastOkMs: t, checkedAt: new Date().toISOString() };
  } catch (e) { return { ok: false, err: String(e && e.message || e).slice(0, 120), checkedAt: new Date().toISOString() }; }
}
async function foRecord(env, ev) { // record a postable event seen by this copy (real ticks only); never throws
  try {
    const list = JSON.parse((await env.STATE.get("fo:pending")) || "[]");
    if (list.some((x) => x.uri === ev.uri)) return;
    list.push(ev);
    await env.STATE.put("fo:pending", JSON.stringify(list.slice(-FO_MAX_PENDING)));
  } catch {}
}
const FO_LIVE_POST_WIRED = true; // phase-2 (2026-11-10): the armed live-post path (foPost -> bufferPost) exists in this build; the reported indicator is still false until armed (see foEvaluate)
async function foPost(env, ev) { // ARMED MODE ONLY: post one dead-worker event via the normal publish chain; returns "posted" | "dup" | "blocked" | "failed" | "gated"; never throws
  if (env.ENABLED !== "true") return "gated"; // master publishing switch (same gate as the normal live-goal path in run__0)
  const text = ev.full || ev.message || "";
  if (!text) return "blocked";
  const prevCrit = CLAIM_CRIT; CLAIM_CRIT = true; // this event already passed every guard in run__0 and would otherwise be lost: TOP-event posture (memory-only claim if DO+KV are both down)
  try {
    const ck = "fo:claim:" + (await sha16(ev.uri || text)); // failover-path dedupe: one event must never post twice, even if foEvaluate runs twice (tick + retry)
    if (!(await claimOnce(env, ck, 43200, "fo"))) { await guardLog(env, "failover_dup_claim", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: already claimed by an earlier failover pass", [ev.actor]); return "dup"; }
    let r = false;
    try { r = await bufferPost(env, text, ev.image || ""); } catch { r = false; } // publish chain: buffer > zernio > woop > hermoso > shapeless; NO Make fallback (the chain's own pub: dedupe must stay the single guard against double-posting with a recovering live worker)
    if (r === true) { await guardLog(env, "failover_posted", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via " + (LAST_VIA || "?") + " " + String(ev.message || "").slice(0, 80), [ev.actor, LAST_VIA || ""]); return "posted"; }
    if (r === "dup_block") { await guardLog(env, "failover_dup_block", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: content already out (pub: claim)", [ev.actor]); return "dup"; } // same content already published — drop, never retry
    if (r === "guard_block") { await guardLog(env, "failover_guard_block", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: pre-publish guard refused it", [ev.actor]); return "blocked"; } // will never pass the guard — drop
    await unclaim(env, ck); // nothing went out: release the fo claim so the next tick can retry inside MAX_AGE (bufferPost already released its pub: claim)
    await guardLog(env, "failover_post_failed", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: chain failed (" + String(r) + "), retry next tick", [ev.actor]);
    return "failed";
  } catch { return "failed"; } finally { CLAIM_CRIT = prevCrit; }
}
async function foEvaluate(env, dry = false) { // evaluate pending events vs the live worker; returns the decision; never throws
  const now = Date.now();
  const shadow = env.FAILOVER_SHADOW !== "false"; // default ON (shadow = log only)
  const armed = !shadow, gatesOpen = env.ENABLED === "true";
  let list = [];
  try { // wg13-F03: a corrupt fo:pending value must self-heal (log + reset to "[]") instead of silently dropping every pending event each tick
    const raw = (await env.STATE.get("fo:pending")) || "[]";
    try { list = JSON.parse(raw); } catch { await guardLog(env, "fo_pending_corrupt", String(raw).slice(0, 200), []); try { await env.STATE.put("fo:pending", "[]"); } catch {} list = []; }
    if (!Array.isArray(list)) { await guardLog(env, "fo_pending_corrupt", "fo:pending not an array: " + String(raw).slice(0, 200), []); try { await env.STATE.put("fo:pending", "[]"); } catch {} list = []; }
  } catch {}
  const fresh = list.filter((x) => x && x.eventTime && now - Date.parse(x.eventTime) < MAX_AGE_MS); // prune past the 15-min window
  const check = await foCheck(env);
  const out = { shadow, livePostWired: FO_LIVE_POST_WIRED && armed && gatesOpen, checkedAt: check.checkedAt, liveOk: check.ok, liveLastOk: check.lastOk || null, liveErr: check.err || null, pending: fresh.length, wouldPost: [], alive: [], inconclusive: [], posted: [], postFailed: [] };
  if (armed && !gatesOpen) console.log("[failover] ARMED (FAILOVER_SHADOW=false) but ENABLED!=true — posting gated off, logging only");
  if (!check.ok) { // fail closed: cannot tell whether the live worker is dead
    out.inconclusive = fresh.map((x) => x.uri);
    console.log("[failover] INCONCLUSIVE live check failed (" + (check.err || "?") + "); pending=" + fresh.length + "; posting nothing");
  } else {
    for (const ev of fresh) {
      const et = Date.parse(ev.eventTime);
      // wg14-F01: NO alive proxy — a global lastOk (the live worker's last post of ANY event) is not proof THIS event posted; without it, a missed event goes to wouldPost (fail-safe: the publish chain dedupes per event via fo:claim: + pub:)
      if (now - et < FO_GRACE_MS) continue; // inside the 5-min grace: wait
      out.wouldPost.push(ev.uri); // grace expired and the live worker still hasn't posted at/after this event
      if (shadow || dry) { console.log("[failover] WOULD POST " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: " + String(ev.message || "").slice(0, 80) + " (live lastOk " + check.lastOk + ")"); continue; } // shadow mode, or a read-only dry run: log only, never post
      const pr = await foPost(env, ev); // ARMED: send it through the normal publish chain
      if (pr === "posted") { out.posted.push(ev.uri); console.log("[failover] POSTED " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via " + LAST_VIA + " (live lastOk " + check.lastOk + ")"); }
      else if (pr === "failed" || pr === "gated") out.postFailed.push(ev.uri); // nothing went out: keep in pending, retry next tick (inside MAX_AGE)
      // "dup" / "blocked": already out / never postable — dropped below (foPost already guard-logged)
    }
  }
  const keep = fresh.filter((x) => !out.alive.includes(x.uri) && (!out.wouldPost.includes(x.uri) || out.postFailed.includes(x.uri))); // drop alive + handled events; keep grace-period, inconclusive, and failed/gated ones for retry
  if (!dry) { // persist the decision (real ticks only; dry runs are read-only)
    try { await env.STATE.put("fo:shadow:last", JSON.stringify({ ...out, at: new Date().toISOString() })); } catch {}
    if (keep.length !== list.length) { try { await env.STATE.put("fo:pending", JSON.stringify(keep)); } catch {} }
    if (shadow) for (const uri of out.wouldPost) { const ev = fresh.find((x) => x.uri === uri); if (ev) await guardLog(env, "failover_would_post", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: " + String(ev.message || "").slice(0, 80), [ev.actor]); } // armed mode: foPost already guard-logged posted/dup/blocked/failed per event
  }
  return out;
}
async function run__0(env, dry = false) {
  const out = []; STORY_AFTER = [];
  if (env.STATE.prefetch) await env.STATE.prefetch(ACTORS.map((a) => "last:" + a)); // one DO call for all 13 bots
  for (const actor of ACTORS) {
    const r = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${actor}&limit=20&filter=posts_no_replies`);
    if (!r.ok) continue;
    const feed = (await r.json()).feed || [];
    const key = `last:${actor}`;
    const last = await env.STATE.get(key);
    const items = feed.filter((f) => !f_isRepost(f)).map((f) => f.post).filter((p) => p && p.author?.handle !== undefined); // wg14-F02: repost-ness lives on the feed ITEM (reason), not the post — filter before mapping; the second filter keeps the old malformed-post drop
    if (!items.length) continue;
    if (!last) { // first run: remember newest, post nothing
      if (!dry) await env.STATE.put(key, items[0].indexedAt);
      continue;
    }
    const fresh = items.filter((p) => p.indexedAt > last && Date.now() - Date.parse(p.indexedAt) < MAX_AGE_MS).reverse();
    for (const p of fresh) {
      const allowUae = uaeLive(env, p.record?.text || ""); // Asian Cup finals only (per-record local: never module state)
      let ar = toArabic(p.record?.text || "", actor, allowUae);
      if (!ar) continue;
      if (LG_UNMAPPED && !dry && !LG_SEEN.has(LG_UNMAPPED)) { LG_SEEN.add(LG_UNMAPPED); await guardLog(env, "league_unmapped", LG_UNMAPPED, [actor]); }
      const card = CARD;
      if ((ar.startsWith("🏁") || ar.startsWith("⏸️")) && card) { // FT + HT: scorers (names + minutes) in the caption AND on the card
        try {
          const sc0 = parseScore((p.record?.text || "").split("\n")[0].replace(/\s\((?!agg)[^)]*\)/g, ""));
          let texts = [], cur = "", blk = "";
          for (let pg = 0; pg < 6 && !blk; pg++) { // deeper than 3: a busy feed buries the goals (Uganda-Botswana 2026-11-14: both goals past post 100)
            const j2 = await (await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${actor}&limit=100&filter=posts_no_replies${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`)).json();
            texts = texts.concat((j2.feed || []).map((f) => f.post?.record?.text || "")); cur = j2.cursor;
            LAST_SC = null;
            blk = sc0 ? scorersBlock(texts, sc0) : "";
            if (!cur) break;
          }
          let fb = null;
          if (!blk && sc0) { try { fb = await espnScorersFallback(env, sc0); } catch {} } // feed has no goal posts: ESPN minutes (no names there)
          if (blk || fb) {
            const ins = blk || fb.blk;
            ar = ar.includes("\n\n🏆") ? ar.replace("\n\n🏆", ins + "\n\n🏆") : ar.replace("\n\n#[[", ins + "\n\n#[[");
            card.hsc = blk ? LAST_SC.home.join("\n") : fb.home.join("\n"); card.asc = blk ? LAST_SC.away.join("\n") : fb.away.join("\n");
            if (blk && ar.startsWith("🏁")) { try { const st = ftStar(LAST_SC.goals, LAST_SC.sc); if (st) card.pp = await portraitFor(env, st); } catch {} } // FT scorer portrait (Wikimedia library, else none)
          }
        } catch {}
      }
      ar = tagify(await resolve(ar, env));
      if (isBanned(ar, allowUae)) continue;
      const kind = ar.startsWith("⚽") ? "goal" : ar.startsWith("🏁") ? "ft" : ar.startsWith("🔔") ? "ko" : ar.startsWith("⏸️") ? "ht" : ar.startsWith("🟥") ? "red" : (ar.includes("VAR") || ar.includes("إلغاء الهدف") || ar.includes("تقنية الفيديو")) ? "var" : "pen";
      const top = topLine((p.record?.text || "").split("\n")[0], card); // audit 2026-10-28: teams, not substrings
      const arab = card && card.homeEn && (CX_ARAB_NT.test(card.homeEn) || CX_ARAB_NT.test(card.awayEn)); // Arab matches -> detailed even when not top
      if (!top && !arab && kind !== "ft") continue;
      // owner 2026-11-14: kickoff posts EVEN when the lineup card is already out (KO_MERGE suppression removed — the lineup and the kickoff are different posts)
      CAP_TIER = top && kind === "ft" ? "A" : top && kind === "ko" ? "B" : "C";
      try { if (!dry && !(await dayCap(env, top && (kind === "ft" || kind === "ko")))) continue; } finally { CAP_TIER = ""; }
      let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/${kind}.jpg`;
      if (card) { for (const k of ["home", "away", "sub", "hsc", "asc"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, ""); if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, actor);
        let merged = null; // owner 2026-11-16 (M-1 pick = Sample C): FT always uses the standard two-column card; merged stats card is HT-only now
        if (kind === "ht" && card.hcr && card.acr && card.lgEn) { try { const st = await espnStatsFor(env, { home: card.homeEn, away: card.awayEn, league: card.lgEn, hs: card.hs, as: card.as }); if (st) { card.stats = st; merged = statsCardUrl(kind, card); } } catch {} }
        image = merged || cardUrl(kind, card);
        if (card.hcr && !dry) image = await warmCard(image, () => { delete card.hcr; delete card.acr; delete card.stats; return cardUrl(kind, card); }); }
      CLAIM_CRIT = !!top; // KV guard v2: TOP events still go out if every dedupe store is down
      let evK = "";
      if (!dry && env.EV_DEDUPE !== "false") { evK = "ev:" + (await sha16(evKey(kind, ar))); if (!(await claimOnce(env, evK, 6 * 3600, actor))) { await guardLog(env, "dup_event", ar, [actor]); await capUndo(env); continue; } }
      out.push({ actor, message: ar, image });
      if (!dry) await foRecord(env, { uri: p.uri, actor, kind, eventTime: p.indexedAt, message: ar.split("\n")[0], full: ar, image, seenAt: new Date().toISOString() }); // failover: record the postable event for the liveness evaluation (full = whole post text for the armed live-post path; message = headline for logs)
      const storyable = top && (kind === "goal" || kind === "ft" || kind === "ko");
      if (!dry && env.ENABLED === "true" && env.MAKE_WEBHOOK) {
        const okb = await bufferPost(env, ar, image);
        if (okb === true && storyable) STORY_AFTER.push({ kind, text: ar.split("\n")[0], card: image });
        if (okb) { if (okb !== true) { await capUndo(env); if (evK) await unclaim(env, evK); } continue; } // guard_block / dup_block / quota_skip: nothing went out; release the ev claim so a later retry can post
        const mon = "count:" + new Date().toISOString().slice(0, 7), rawMon = (await env.STATE.get(mon)) || "0", nRaw = parseInt(rawMon), capRaw = parseInt(env.MONTHLY_CAP || "480");
        const n = Number.isFinite(nRaw) ? nRaw : 0, cap = Number.isFinite(capRaw) ? capRaw : 480;
        if (n !== nRaw || cap !== capRaw) await guardLog(env, "monthly_cap_nan", `count=${rawMon} cap=${env.MONTHLY_CAP}`, [actor]); // wg15-F02: corrupt counter/cap: repair to 0/480 instead of silently bypassing the monthly cap (a NaN count wrote "NaN" back and never self-healed)
        const apk = "apcount:" + new Date().toISOString().slice(0, 7), rawApk = (await env.STATE.get(apk)) || "0", apn = Number.isFinite(parseInt(rawApk)) ? parseInt(rawApk) : 0;
        const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && n >= cap && apn < 900));
        if (useAP) {
          await env.STATE.delete("aptest");
          await env.STATE.put(apk, String(apn + 1), { expirationTtl: 3456000 });
          await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: ar.slice(0, 120) }), { expirationTtl: 604800 });
          // wg15-F01: an unchecked AP post counted as posted even on HTTP failure, and a throw aborted the whole tick (remaining actors + HWM + stories lost) — check the status, release the ev claim, refund the day-cap slot, never throw
          let apRes = null;
          try { apRes = await fetch(env.AP_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: ar, image }) }); } catch { await guardLog(env, "ap_fetch_fail", ar, [actor]); }
          if (!apRes || !apRes.ok) { if (apRes) await guardLog(env, "ap_http_" + apRes.status, ar, [actor]); await capUndo(env); if (evK) await unclaim(env, evK); continue; }
          continue;
        }
        if (n >= cap) { await capUndo(env); continue; } // Make free = 1000 ops/month, 2 ops per post
        await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
        // wg15-F01: same as the AP leg above — a failed Make post must not consume the monthly cap, queue the story, or hold the ev claim
        let mkRes = null;
        try { mkRes = await fetch(env.MAKE_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ message: ar, image, source: p.uri }) }); } catch { await guardLog(env, "make_fetch_fail", ar, [actor]); }
        if (!mkRes || !mkRes.ok) {
          if (mkRes) await guardLog(env, "make_http_" + mkRes.status, ar, [actor]);
          try { const cur = parseInt((await env.STATE.get(mon)) || "0"); if (!Number.isNaN(cur) && cur > 0) await env.STATE.put(mon, String(cur - 1), { expirationTtl: 3456000 }); } catch {} // refund the monthly-cap slot this post just took
          await capUndo(env); if (evK) await unclaim(env, evK); continue;
        }
        if (storyable) STORY_AFTER.push({ kind, text: ar.split("\n")[0], card: image });
      }
    }
    if (!dry && items[0].indexedAt > last) await env.STATE.put(key, items[0].indexedAt);
  }
  for (const s of STORY_AFTER.splice(0)) { try { await postStory(env, { kind: s.kind, big: true }, s.text, s.card); } catch {} } // story plan: goals prio 1 (no spacing), FT prio 1, kickoff prio 3
  return out;
}
// ===== Official highlights & press conferences (YouTube RSS of official league channels) =====
const YT = [
  { ch: "UCTv-XvfzLX3i4IGWAm4sbmA", lg: "الدوري الإسباني" },
  { ch: "UCG5qGWdu8nIRZqJ_GgDwQ-w", lg: "الدوري الإنجليزي" },
  { ch: "UCBJeMCIeLQos7wacox4hmLQ", lg: "الدوري الإيطالي" },
  { ch: "UC6UL29enLNe4mqwTfAyeNuw", lg: "الدوري الألماني" },
  { ch: "UCQsH5XtIc9hONE1BQjucM0g", lg: "الدوري الفرنسي" },
  { ch: "UCyGa1YEx9ST66rYrJTGIKOw", lg: "يويفا" },
];
const YT_POP = ["real madrid","barcelona","barça","atletico","atlético","bayern","dortmund","juventus","inter","milan","napoli","roma","psg","paris","marseille","manchester","man city","man utd","liverpool","arsenal","chelsea","tottenham","spurs","newcastle"];
const ytNorm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(Fc|Cf|Ud|Sc|Ac|As|Rc|Cd|Ssc|Tsg|Vfb|Vfl|Psg|Ogc|Rcd|Afc)\b/g, (m) => m.toUpperCase());
function ytParseTeams(title) {
  for (const seg of title.split("|").map((x) => x.replace(/LIVE\s*🔴|🔴/g, "").trim())) {
    if (/[!?]/.test(seg)) continue;
    const m = seg.match(/^(.{3,40}?)\s*(?:(\d+)\s*-\s*(\d+)|\s-\s|\svs\.?\s)\s*(.{3,40})$/i); // wg15-F03: no bare "-" separator — it split hyphenated names ("Paris Saint-Germain" -> "Paris Saint" / "Germain vs Real Madrid"); an unspaced "A-B" title now returns null (skipped) instead of posting garbled teams
    if (!m) continue;
    const a = m[1].trim(), b = m[4].trim();
    if (a.split(/\s+/).length > 4 || b.split(/\s+/).length > 4 || /\d/.test(a + b)) continue;
    return { a, b, hs: m[2], as: m[3] };
  }
  return null;
}
async function ytRun(env, dry = false) {
  const out = [];
  if (!dry && env.HIGHLIGHTS !== "true") return out; // user 2026-10-27 19:03: no YouTube highlight/press link shares at all
  for (const { ch, lg } of YT) {
    let xml = "";
    try { const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch}`, { headers: { "user-agent": "Mozilla/5.0" } }); if (!r.ok) continue; xml = await r.text(); } catch { continue; }
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => ({
      id: (m[1].match(/<yt:videoId>([^<]+)/) || [])[1],
      title: ((m[1].match(/<title>([^<]+)/) || [])[1] || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"'),
      link: (m[1].match(/<link rel="alternate" href="([^"]+)/) || [])[1] || "",
      pub: (m[1].match(/<published>([^<]+)/) || [])[1],
    })).filter((e) => e.id);
    const init = await env.STATE.get("ytinit:" + ch);
    if (!init && !dry) { for (const e of entries) await env.STATE.put("yt:" + e.id, "1", { expirationTtl: 1209600 }); await env.STATE.put("ytinit:" + ch, "1"); continue; }
    for (const e of entries.reverse()) {
      if (!e.link.includes("/watch")) continue; // skip shorts
      if (Date.now() - Date.parse(e.pub) > 3 * 3600 * 1000) continue; // fresh videos only (user rule 2026-10-26: nothing stale)
      if (!dry && (await env.STATE.get("yt:" + e.id))) continue;
      const hl = /(resumen|highlights|sintesi|résumé|\bresume\b)/i.test(e.title) && !/every|best|top \d|all goals|weekend/i.test(e.title);
      const press = /(rueda de prensa|press conference|conferenza stampa|conférence de presse|pressekonferenz)/i.test(e.title);
      if (!hl && !press) continue;
      const t = ytParseTeams(e.title); if (!t) continue;
      const n = ytNorm(t.a + " " + t.b);
      if (!YT_POP.some((k) => n.includes(ytNorm(k)))) continue; // wg15-F05: normalise the list entries too — "barça" could never match the ytNorm-normalised n (ç stripped), so Barça-vs-minnow videos were skipped
      const clean = (x) => titleCase(x).replace(/\b(FC|CF|SC|UD|SSC|AFC|CD|RC|AC)\b/g, "").replace(/\s+/g, " ").trim();
      const A = tr(clean(t.a)), B = tr(clean(t.b));
      const mk = "ytm:" + (hl ? "h:" : "p:") + ytNorm(clean(t.a) + "|" + clean(t.b)).replace(/[^a-z|]/g, "");
      if (await env.STATE.get(mk)) continue;
      const ht = (x) => `#[[${x}]]`;
      const tags = [ht(A), ht(B), ht(lg), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ");
      let msg = hl
        ? `🎥 ملخص وأهداف مباراة ${A} و${B}${t.hs !== undefined ? `\n\n🔸 ${A}: ${t.hs}\n🔸 ${B}: ${t.as}` : ""}\n\n📺 شاهد الملخص من القناة الرسمية لـ${lg} 👇\n${e.link}\n\n${tags}`
        : `🎙️ المؤتمر الصحفي بعد مباراة ${A} و${B}\n\n📺 شاهد التصريحات كاملة من القناة الرسمية لـ${lg} 👇\n${e.link}\n\n${tags}`;
      msg = tagify(await resolve(msg, env));
      if (isBanned(msg) || isBanned(e.title)) continue;
      out.push({ kind: hl ? "highlights" : "press", title: e.title, message: msg, link: e.link });
      if (dry) continue; // wg15-F04: dry runs are read-only — the old no-TTL write of the dedupe key suppressed that fixture's post forever (the live path writes the same key with a 24h TTL)
      await env.STATE.put(mk, "1", { expirationTtl: 86400 });
      await env.STATE.put("yt:" + e.id, "1", { expirationTtl: 1209600 });
      if (env.ENABLED2 === "true" && env.MAKE_WEBHOOK2) {
        if (await bufferPost(env, msg)) continue;
        const mon = "count2:" + new Date().toISOString().slice(0, 7), rawMon = (await env.STATE.get(mon)) || "0", cRaw = parseInt(rawMon), capRaw = parseInt(env.MONTHLY_CAP2 || "450");
        const c = Number.isFinite(cRaw) ? cRaw : 0, cap = Number.isFinite(capRaw) ? capRaw : 450;
        if (c !== cRaw || cap !== capRaw) await guardLog(env, "monthly_cap_nan", `count2=${rawMon} cap2=${env.MONTHLY_CAP2}`, ["yt"]); // wg15-F02: corrupt counter/cap: repair to 0/450 instead of silently bypassing the monthly cap
        if (c >= cap) continue;
        await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
        // wg15-F01: an unchecked Make post counted as posted on HTTP failure, and a throw aborted ytRun (lineup + cup ticks skipped) — check the status, refund the cap, release the dedupe keys so a later tick can retry, never throw
        let ytRes = null;
        try { ytRes = await fetch(env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: e.link }) }); } catch { await guardLog(env, "make_fetch_fail", msg, ["yt"]); }
        if (!ytRes || !ytRes.ok) {
          if (ytRes) await guardLog(env, "make_http_" + ytRes.status, msg, ["yt"]);
          try { const cur = parseInt((await env.STATE.get(mon)) || "0"); if (!Number.isNaN(cur) && cur > 0) await env.STATE.put(mon, String(cur - 1), { expirationTtl: 3456000 }); } catch {} // refund the monthly-cap slot
          try { await env.STATE.delete(mk); await env.STATE.delete("yt:" + e.id); } catch {} // nothing went out — release the dedupe keys so a later tick retries
          continue;
        }
      }
    }
  }
  return out;
}

// ===== Daily quota gate (user rule 2026-10-27, critical): max 30 STORIES and max 30 REELS per rolling 24h on the Page,
// whatever tool publishes (Buffer, Make, Zernio, ...). KV q24:story / q24:reel = JSON list of ms timestamps, pruned >24h.
// Every publisher (this worker, work/kahwa_publish.py, any future provider) must reserve here BEFORE posting a story/reel.
// Reel quota full -> publish as normal video post. Story quota full -> skip silently (logged in KV qskip).
const QUOTA_MAX = 30, QUOTA_WIN = 86400000, QUOTA_KINDS = ["story", "reel"];
// Storage: Durable Object QuotaDO (single instance "page", strongly consistent + single-threaded, so parallel publishers
// can never both take slot 30). DO storage key "<prefix><kind>" = sorted list of ms timestamps, pruned >24h on every call.
// #27 (2026-11-06): every DO write is counted (wc:<UTC day>, flushed every 25 writes) for /dostats + the 70 % alert; reads that
// change nothing no longer write (status / sp_status used to re-put their key on every call).
function countStore(raw, o) {
  const day = () => new Date().toISOString().slice(0, 10);
  const add = async (n) => { const d = day(); if (o.day !== d) { o.day = d; o.n = (await raw.get("wc:" + d).catch(() => 0)) || 0; }
    o.n += n; if (o.n % 25 < n) { try { await raw.put("wc:" + d, o.n); } catch {} } };
  o.today = async () => { const d = day(); if (o.day !== d) { o.day = d; o.n = (await raw.get("wc:" + d).catch(() => 0)) || 0; } return o.n; };
  return new Proxy(raw, { get(t, k) { const v = t[k]; if (typeof v !== "function") return v;
    if (k === "put" || k === "delete") return async (...a) => { const r = await v.apply(t, a); const x = a[0];
      await add(Array.isArray(x) ? x.length : x && typeof x === "object" ? Object.keys(x).length : 1); return r; };
    return v.bind(t); } });
}
export class QuotaDO {
  constructor(state) { this.wc = { n: 0, day: "" }; this.st = countStore(state.storage, this.wc); }
  async fetch(req) {
    const b = await req.json(), key = (b.prefix || "q24:") + b.kind, max = b.max || QUOTA_MAX, now = Date.now();
    if (b.op === "wc") return Response.json({ ok: true, day: new Date().toISOString().slice(0, 10), writes: await this.wc.today() });
    if (String(b.op || "").startsWith("sp_")) return Response.json(await spHandle(this.st, b));
    if (String(b.op || "").startsWith("kc_")) return Response.json(await kcHandle(this.st, b)); // state store // story plan (same DO, own key sp:plan)
    const a0 = (await this.st.get(key)) || [];
    let a = (Array.isArray(a0) ? a0 : []).filter((t) => now - t < QUOTA_WIN && t <= now + 60000).sort((x, y) => x - y); // non-array stored value (external corruption) -> treat as empty, never throw (next reserve overwrites it)
    const save = () => this.st.put(key, a);
    const res = (o) => Response.json({ kind: b.kind, max, count: a.length, left: Math.max(0, max - a.length), resetAt: a.length ? new Date(a[0] + QUOTA_WIN).toISOString() : null, last: a.length ? a[a.length - 1] : null, ...o });
    if (b.op === "reserve") {
      // Idempotency: one reservation id (rid) per attempt. If the DO commits
      // the slot but the response is lost, the caller's retry with the same
      // rid replays the SAME timestamp instead of taking a second slot.
      const rk = "qrid:" + key; let rm = {};
      if (b.rid) { try { rm = (await this.st.get(rk)) || {}; if (typeof rm !== "object" || Array.isArray(rm)) rm = {}; } catch {} rm = Object.fromEntries(Object.entries(rm).filter(([, t]) => typeof t === "number" && now - t < QUOTA_WIN)); if (rm[b.rid] != null) return res({ ok: true, ts: rm[b.rid], dup: true }); }
      if (a.length >= max) return res({ ok: false });
      let ts = now; while (a.includes(ts)) ts++;
      a.push(ts); await save();
      if (b.rid) { rm[b.rid] = ts; try { await this.st.put(rk, rm); } catch {} }
      return res({ ok: true, ts });
    }
    if (b.op === "release") { const t = b.ts ? +b.ts : a[a.length - 1]; const i = a.indexOf(t); if (i >= 0) { a.splice(i, 1); await save(); } return res({ ok: i >= 0 }); }
    if (b.op === "clear") { const n = a.length; a = []; await this.st.delete(key); return res({ ok: true, cleared: n }); }
    if (b.op === "seed") { const rk = "qrid:" + key; let rm = {}; try { rm = (await this.st.get(rk)) || {}; if (typeof rm !== "object" || Array.isArray(rm)) rm = {}; } catch {}
      for (const t of b.list || []) { if (typeof t !== "number" || now - t >= QUOTA_WIN) continue; const rid = b.rids && b.rids[t]; if (rid && rm[rid] != null) continue; // same story already reserved in the DO under another timestamp (commit + lost response, then KV fallback) — do not count it twice
        if (!a.includes(t)) { a.push(t); if (rid) rm[rid] = t; } }
      a.sort((x, y) => x - y); await save(); if (b.rids) { try { await this.st.put(rk, rm); } catch {} } return res({ ok: true }); }
    if (a.length !== a0.length) await save(); return res({ ok: true }); // status: write only when entries expired
  }
}
async function quotaDO(env, body) {
  KV_STATS.q++;
  const stub = env.QUOTA.get(env.QUOTA.idFromName("page"));
  const r = await stub.fetch("https://quota/", { method: "POST", body: JSON.stringify(body) });
  return r.json();
}
const quotaStatus = (env, kind, prefix = "q24:", max = QUOTA_MAX) => quotaDO(env, { op: "status", kind, prefix, max });
// fail-open (#27, owner design 2026-11-06 10:05): DO refused (daily free quota / outage) -> the same rolling 24 h counter in KV
// (STATE qfb:<prefix><kind>, a few writes per story/reel), publishing never stops; when the DO answers again the KV entries are
// seeded back into it (op seed) and the KV key is deleted.
async function quotaKV(env, op, kind, prefix, max, ts, rid) {
  const k = "qfb:" + prefix + kind, now = Date.now();
  let a = []; let corrupt = false;
  try { a = JSON.parse((await env.STATE.get(k)) || "[]"); if (!Array.isArray(a)) corrupt = true; } catch { corrupt = true; }
  if (corrupt) return { kind, max, count: max, left: 0, fallback: "kv", ok: false, why: "corrupt_fallback" }; // fail closed: never silently forget up to 24 h of quota history; the corrupt value is left in place for a manual repair (quotaReserve logs the skip)
  a = a.filter((t) => now - t < QUOTA_WIN).sort((x, y) => x - y);
  const out = (o) => ({ kind, max, count: a.length, left: Math.max(0, max - a.length), fallback: "kv", ...o });
  if (op === "reserve") { if (a.length >= max) return out({ ok: false }); let t = now; while (a.includes(t)) t++; a.push(t);
    await env.STATE.put(k, JSON.stringify(a), { expirationTtl: 2 * 86400 }).catch(() => {});
    if (rid) { try { const fk = "qfr:" + prefix + kind; let fm = JSON.parse((await env.STATE.get(fk)) || "{}"); if (typeof fm !== "object" || Array.isArray(fm)) fm = {}; fm = Object.fromEntries(Object.entries(fm).filter(([, x]) => typeof x === "number" && now - x < QUOTA_WIN)); fm[rid] = t; await env.STATE.put(fk, JSON.stringify(fm), { expirationTtl: 2 * 86400 }).catch(() => {}); } catch {} } // record rid -> ts so the resync seed can recognise this entry as the same story the DO already holds
    return out({ ok: true, ts: t }); }
  if (op === "release") { const i = a.indexOf(+ts); if (i >= 0) { a.splice(i, 1); await env.STATE.put(k, JSON.stringify(a), { expirationTtl: 2 * 86400 }).catch(() => {}); } return out({ ok: i >= 0 }); }
  return out({ ok: true });
}
let QFB_SYNC_AT = 0;
async function quotaResync(env, kind, prefix) { // DO is back: move the KV fallback entries into it once
  if (Date.now() - QFB_SYNC_AT < 600e3) return; QFB_SYNC_AT = Date.now();
  const k = "qfb:" + prefix + kind; let a = null; try { a = JSON.parse((await env.STATE.get(k)) || "null"); } catch {}
  if (!a || !a.length) return;
  let rids = null; try { const fm = JSON.parse((await env.STATE.get("qfr:" + prefix + kind)) || "null"); if (fm && typeof fm === "object") rids = Object.fromEntries(Object.entries(fm).map(([rid, t]) => [t, rid])); } catch {}
  try { await quotaDO(env, { op: "seed", kind, prefix, list: a, ...(rids ? { rids } : {}) }); await env.STATE.delete(k); await env.STATE.delete("qfr:" + prefix + kind); } catch {}
}
async function quotaReserve(env, kind, prefix = "q24:", max = QUOTA_MAX, note = "") {
  if (!QUOTA_KINDS.includes(kind)) return { ok: true, kind, count: 0, max, ungated: true };
  const rid = crypto.randomUUID(); // one id per reservation attempt (see the DO reserve replay above)
  let r, fromDO = false;
  try { r = await quotaDO(env, { op: "reserve", kind, prefix, max, rid }); if (!r || typeof r.ok !== "boolean") throw new Error("bad DO answer"); fromDO = true; }
  catch (e) { try { r = await quotaDO(env, { op: "reserve", kind, prefix, max, rid }); if (!r || typeof r.ok !== "boolean") throw new Error("bad DO answer"); fromDO = true; } // the first attempt may have committed before its response was lost: the same rid replays it instead of taking a second slot
    catch (e2) { r = await quotaKV(env, "reserve", kind, prefix, max, undefined, rid); } } // DO still refusing: KV fallback, tagged with the same rid so the later resync dedupes it
  if (fromDO) await quotaResync(env, kind, prefix);
  if (!r.ok) await env.STATE.put(prefix === "q24:" ? "qskip" : "qskip_test", JSON.stringify({ t: new Date().toISOString(), kind, count: r.count, note: String(note).slice(0, 80) }), { expirationTtl: 1209600 });
  return r;
}
const quotaRelease = async (env, kind, ts, prefix = "q24:") => { try { const r = await quotaDO(env, { op: "release", kind, ts, prefix }); if (r && r.ok) return r; } catch {}
  return quotaKV(env, "release", kind, prefix, QUOTA_MAX, ts); };
// Provider-agnostic gate: returns the Facebook type to actually use ("story"|"reel"|"post") or null = skip.
async function publishGate(env, fbType, note = "") {
  if (fbType !== "story" && fbType !== "reel") return { type: "post" };
  const r = await quotaReserve(env, fbType, "q24:", QUOTA_MAX, note);
  if (r.ok) return { type: fbType, ts: r.ts, count: r.count };
  return fbType === "reel" ? { type: "post", downgraded: true, count: r.count } : { type: null, skipped: true, count: r.count, resetAt: r.resetAt };
}
// ===== STORY PLAN (user rule 2026-10-27 17:30, replaces "story after every post") =====
// ONE central gate for every Facebook story (worker paths, /storyplan API for sandbox/Hark scripts). Day = Africa/Algiers (UTC+1, no DST).
// Budget: 12 stories/day normal day, 15 on big-match days (any TOP match that day). Spacing >= 20 min between stories, except live TOP goals.
// Priority: 1 TOP live goals / FT results > 2 big news (Ballon d'Or, cup qualified/champion) > 3 TOP lineups/kickoff > 4 tables/scorers/brackets > 5 others (never).
// Peak 19:00-23:30 Algiers: outside peak, prio 3/4 may only use the budget minus a peak reserve (3 normal / 6 big day).
// Same card never twice (key, 72 h). Spacing-blocked prio 1-4 items wait in a small queue (expiry per prio), drained by the minute cron.
// The 30 stories / rolling 24 h quota (publishGate) stays the hard ceiling AFTER this gate.
// State lives in the QuotaDO Durable Object (strongly consistent, atomic) under "sp:plan" — KV read-modify-write lost updates (see quota gate notes).
const SP = { normal: 12, big: 15, gap: 20 * 60000, keyTtl: 72 * 3600000, peakFrom: 19 * 60, peakTo: 23 * 60 + 30, reserveN: 3, reserveB: 6, qMax: 12 };
const SP_PRIO = { spotlight: 3, album: 4, goal: 1, ft: 1, bdor: 2, champion: 2, qualified: 2, cxqual: 2, news: 2, lineup: 3, ko: 3, table2: 4, scorers: 4, bracket: 4, cxgroup: 4, cxround: 4, standings: 4 };
const SP_QEXP = { 1: 45 * 60000, 2: 3 * 3600000, 3: 60 * 60000, 4: 3 * 3600000 };
const dzNow = (now) => new Date(now + 3600000); // Algiers wall clock as a UTC date
const spDay = (now) => dzNow(now).toISOString().slice(0, 10);
const spMin = (now) => { const d = dzNow(now); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
function spFresh(st, now) {
  st = st || {};
  const day = spDay(now);
  if (st.day !== day) { st.day = day; st.n = 0; st.big = false; st.log = []; }
  st.keys = Object.fromEntries(Object.entries(st.keys || {}).filter(([, t]) => now - t < SP.keyTtl));
  st.q = (st.q || []).filter((x) => x.exp > now && spDay(x.t) === day);
  st.log = st.log || []; st.n = Number.isFinite(+st.n) ? +st.n : 0; st.last = st.last || 0;
  return st;
}
// pure decision (exported for tests): returns {ok, why}
function spDecide(st, b, now) {
  const prio = +b.prio || SP_PRIO[b.kind] || 5;
  if (prio >= 5) return { ok: false, why: "low_priority", prio };
  if (b.key && st.keys[b.key]) return { ok: false, why: "duplicate", prio };
  const bigDay = st.big || !!b.big; // the big-day cap applies to this check, but the latch persists only on acceptance (spTake)
  const cap = bigDay ? SP.big : SP.normal, m = spMin(now), peak = m >= SP.peakFrom && m < SP.peakTo;
  if (st.n >= cap) return { ok: false, why: "day_cap", prio, cap };
  let lim = cap;
  if (prio === 3) lim = cap - 1; if (prio === 4) lim = cap - 2; // keep the last slots for goals/results/big news
  if (!peak && prio >= 3) lim = Math.min(lim, cap - (bigDay ? SP.reserveB : SP.reserveN));
  if (st.n >= lim) return { ok: false, why: peak ? "prio_budget" : "peak_reserve", prio, cap, lim };
  const liveGoal = b.kind === "goal" && prio === 1;
  if (!liveGoal && st.last && now - st.last < SP.gap) return { ok: false, why: "spacing", prio, wait: SP.gap - (now - st.last) };
  return { ok: true, prio, cap, n: st.n + 1 };
}
function spTake(st, b, now) { st.n++; st.last = now; if (b.key) st.keys[b.key] = now; if (b.big) st.big = true; st.log.push({ t: now, k: b.kind, p: +b.prio || SP_PRIO[b.kind] || 5 }); if (st.log.length > 40) st.log.shift(); }
async function spHandle(storage, b) {
  const now = b.now || Date.now();
  let st = spFresh(await storage.get("sp:plan"), now);
  const save = () => storage.put("sp:plan", st);
  const stat = () => ({ day: st.day, n: st.n, cap: st.big ? SP.big : SP.normal, big: st.big, last: st.last ? new Date(st.last).toISOString() : null, queue: st.q.map((x) => ({ kind: x.kind, prio: x.prio, exp: new Date(x.exp).toISOString() })), log: st.log.slice(-15) });
  if (b.op === "sp_status") { const raw0 = await storage.get("sp:plan"); if (JSON.stringify(raw0) !== JSON.stringify(st)) await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_big") { st.big = true; await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_reset") { const old = b.keys === false ? spFresh(await storage.get("sp:plan"), now) : null; st = spFresh({}, now); if (old && Object.keys(old.keys).length) { st.keys = old.keys; await save(); } else await storage.delete("sp:plan"); return { ok: true }; }
  if (b.op === "sp_release") { if (st.n > 0) st.n--; if (b.key && b.dropKey) delete st.keys[b.key]; st.log.push({ t: now, k: "release", p: 0 }); await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_check") {
    const d = spDecide(st, b, now);
    if (d.ok) { spTake(st, b, now); await save(); return { ...d, ...stat() }; }
    if (d.why === "spacing" && d.prio <= 4 && !b.noqueue && b.item && !st.q.some((x) => x.key && x.key === b.key)) { // wait for the 20-min gap instead of losing it
      const exp = Math.min(now + SP_QEXP[d.prio], b.until ? +b.until : Infinity);
      if (exp > now + d.wait) { st.q.push({ t: now, exp, prio: d.prio, kind: b.kind, key: b.key || "", big: !!b.big, item: b.item }); st.q.sort((x, y) => x.prio - y.prio || x.t - y.t); st.q = st.q.slice(0, SP.qMax); d.queued = true; }
    }
    await save(); return { ...d, ...stat() };
  }
  if (b.op === "sp_next") { // drain: first queued item allowed now is reserved and returned
    for (let i = 0; i < st.q.length; i++) {
      const x = st.q[i], d = spDecide(st, x, now);
      if (d.ok) { st.q.splice(i, 1); spTake(st, x, now); await save(); return { ok: true, item: x.item, kind: x.kind, prio: x.prio, key: x.key }; }
      if (d.why !== "spacing") { st.q.splice(i, 1); i--; } // no longer possible today (cap/duplicate/budget) -> drop
    }
    await save(); return { ok: false, queued: st.q.length };
  }
  return { ok: false, why: "op?" };
}
// story plan fail-open (#27): DO refused -> a minimal KV plan (daily cap SP.normal/SP.big + 20-min gap); no queue while degraded
// A check tags its answer with the ledger that holds the slot (via "do"/"kv"); a release pinned with via goes to THAT ledger only —
// a DO/KV flap between check and release must never silently credit the other ledger (leak on one side, phantom-free on the other).
async function spDO(env, body) {
  if (body.via === "kv") return spKV(env, body);
  if (body.via === "do") { try { const r = await quotaDO(env, body); if (r && typeof r === "object" && ("ok" in r)) { if (r.ok) r.via = "do"; return r; } } catch {} return { ok: false, why: "sp_ledger_down" }; }
  try { const r = await quotaDO(env, body); if (r && typeof r === "object" && ("ok" in r)) { if (r.ok) r.via = "do"; return r; } throw new Error("bad DO answer"); }
  catch (e) { return spKV(env, body); }
}
async function spKV(env, b) {
  const now = Date.now(), k = "spfb:" + spDay(now); let st = {}; try { st = JSON.parse((await env.STATE.get(k)) || "{}"); } catch {}
  st.n = Number.isFinite(+st.n) ? +st.n : 0; st.last = st.last || 0; st.keys = st.keys || {};
  const cap = b.big || st.big ? SP.big : SP.normal, put = () => env.STATE.put(k, JSON.stringify(st), { expirationTtl: 2 * 86400 }).catch(() => {});
  if (b.op === "sp_check") {
    if (b.key && st.keys[b.key]) return { ok: false, why: "duplicate", fallback: "kv" };
    if (st.n >= cap) return { ok: false, why: "cap", fallback: "kv" };
    if (now - st.last < SP.gap) return { ok: false, why: "spacing", wait: SP.gap - (now - st.last), fallback: "kv" };
    st.n++; st.last = now; if (b.key) st.keys[b.key] = now; if (b.big) st.big = true; await put(); return { ok: true, fallback: "kv", via: "kv" };
  }
  if (b.op === "sp_release") { if (st.n > 0) st.n--; if (b.key && b.dropKey) delete st.keys[b.key]; await put(); return { ok: true, fallback: "kv", via: "kv" }; }
  if (b.op === "sp_big") { st.big = true; await put(); return { ok: true, fallback: "kv", via: "kv" }; }
  return { ok: false, why: "degraded", fallback: "kv" };
}
// Every story goes through here. sp = {kind, prio?, key?, until?, big?}; card = feed image (converted to 9:16 lazily), story = ready 9:16 url.
let SP_TOKEN = 0;
async function postStory(env, sp, text, card = "", story = "") {
  if (env.STORY_PLAN === "false") return { ok: false, why: "story_plan_off" };
  const key = sp.key || (story || card ? "c" + t2hash(story || card) : "");
  const item = { text: String(text || "").slice(0, 300), card, story };
  const r = await spDO(env, { op: "sp_check", kind: sp.kind, prio: sp.prio, key, until: sp.until, big: sp.big, item, noqueue: sp.noqueue });
  if (!r.ok) { await env.STATE.put("splast", JSON.stringify({ t: new Date().toISOString(), kind: sp.kind, why: r.why, queued: !!r.queued }), { expirationTtl: 604800 }).catch(() => {}); return r; }
  return storyPublish(env, sp.kind, key, item, r.via);
}
async function storyPublish(env, kind, key, item, via) {
  let story = item.story || (item.card ? await cxStoryOf(item.card) : "");
  if (!story) { await spDO(env, { op: "sp_release", key, dropKey: true, ...(via ? { via } : {}) }); return { ok: false, why: "no_story_image" }; }
  SP_TOKEN++; const tok = SP_TOKEN;
  let res = false; try { res = await bufferPost(env, tgRetag(item.text, "story"), story, "", "story", { planned: tok }); } catch { res = false; }
  if (res !== true) await spDO(env, { op: "sp_release", key, dropKey: res === false, ...(via ? { via } : {}) }); // not published -> give the day slot back (quota_skip keeps the card marked)
  return { ok: res === true, via: LAST_VIA, res };
}
async function storyDrain(env) { // minute cron: publish at most one queued story whose spacing is now satisfied
  if (env.STORY_PLAN === "false") return null;
  const r = await spDO(env, { op: "sp_next" });
  if (!r.ok || !r.item) return r;
  return storyPublish(env, r.kind, r.key, r.item, "do"); // sp_next only ever succeeds via the DO (spKV answers "degraded"), so the slot lives on the DO ledger
}
const spBig = (env) => spDO(env, { op: "sp_big" }).catch(() => null);

// ===== FT card scorer portrait (user rule 2026-10-27 17:30) =====
// Photo library built offline (work/ft-portrait/build_lib.py): Wikimedia Commons only, CC0/PD preferred else CC BY/BY-SA, face to camera,
// sharp (Laplacian), bright, never upscaled (crop >= 600 px short side), uploaded to Cloudinary kahwa_br/pp_*; KV "pp:lib" = {playerKey: {id, cr, t:[teams]}}.
// No acceptable photo -> card stays as before (no portrait). Credit: small Arabic on-screen line «تصوير: الاسم / ويكيميديا» (never in captions).
let PP_LIB = null;
function playerPk(s) { // canonical dictionary key of a scorer name as the bots write it ("K. Mbappé", "Kylian Mbappé")
  s = (s || "").trim(); if (!s) return null;
  const pk = playerKey(s); if (PLAYERS_N[pk]) return pk;
  const m = s.match(/^((?:[A-Z][a-z]?\.\s*)+)(.+)$/);
  const sur = playerKey(m ? m[2] : s).split(" ").pop(), ini = m ? nmBase(m[1])[0] : null;
  const u = [...new Set((SURN[sur] || []).filter((x) => !ini || x.i === ini).map((x) => x.full))];
  return u.length === 1 && (ini || pk.split(" ").length === 1) ? u[0] : null;
}
const goalMin = (m) => String(m).split("+").reduce((a, x) => a + (+x || 0), 0);
// star of the match: unique top scorer with >= 2 goals, else the winning-goal scorer; draws without a brace -> none
function ftStar(goals, sc) {
  if (!goals || !sc) return null;
  const tm = (g) => g.team.replace(/\s*\(.*?\)/g, "").trim();
  const real = goals.filter((g) => !g.og);
  const cnt = {}; for (const g of real) { const k = g.p + "@@" + tm(g); cnt[k] = (cnt[k] || 0) + 1; }
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
  if (top.length && top[0][1] >= 2 && (top.length === 1 || top[1][1] < top[0][1])) { const [p, team] = top[0][0].split("@@"); return { p, team, n: top[0][1], why: top[0][1] >= 4 ? "سوبر هاتريك" : top[0][1] === 3 ? "هاتريك" : "ثنائية" }; }
  const hs = +sc.hs, as = +sc.as; if (hs === as) return null;
  const wT = hs > as ? sc.home : sc.away, lose = Math.min(hs, as);
  const wg = goals.slice().sort((a, b) => goalMin(a.min) - goalMin(b.min)).filter((g) => tm(g) === wT); // own goals "for" the winner count too
  const g = wg[lose]; if (!g || g.og) return null; // winning goal = winner's goal number (loser score + 1)
  return { p: g.p, team: wT, n: 1, why: "صاحب هدف الفوز" };
}
async function portraitFor(env, st) {
  if (env.FT_PORTRAIT === "false") return null;
  const pk = playerPk(st.p); if (!pk) return null;
  if (!PP_LIB) { try { PP_LIB = JSON.parse((await env.STATE.get("pp:lib")) || "{}"); } catch { PP_LIB = {}; } }
  const e = PP_LIB[pk]; if (!e || !e.id) return null;
  const want = teamLookup(st.team.replace(/\s*\(.*?\)/g, "").trim()); // the scorer's team must be one of the library player's teams (no namesakes)
  if (!want || !(e.t || []).some((t) => teamLookup(t) === want)) return null;
  return { id: e.id, cr: e.cr || "", name: playerLookup(st.p) || "", why: st.why };
}
// TV-style portrait: soft yellow glow, circular photo with a yellow ring, label plate, tiny Arabic credit (photo pre-cropped on the face offline)
function ppLayers(pp) {
  const L = [], P = (s) => s.replace(/\//g, ":");
  const tl = (txt, size, col, extra = "") => `l_text:CairoBold.ttf_${size}${extra}:${cenc(guardText(txt, true).text)},co_rgb:${col}`;
  L.push(`l_kahwa_br:t2_px/c_scale,w_400,h_400/e_colorize:100,co_rgb:FFD21F/r_max/e_blur:1200/o_75/fl_layer_apply,g_north,y_42`);
  L.push(`l_kahwa_br:t2_px/c_scale,w_352,h_352/e_colorize:100,co_rgb:FFD21F/r_max/fl_layer_apply,g_north,y_66`);
  L.push(`l_${P(pp.id)}/c_fill,w_336,h_336,g_face/r_max/fl_layer_apply,g_north,y_74`);
  const lab = pp.why && pp.name ? `${pp.why}: ${pp.name}` : pp.name || pp.why || "";
  if (lab) {
    const fs = Math.max(26, Math.min(36, Math.floor(560 / (0.55 * Math.max(1, [...lab].length)))));
    const w = Math.min(700, Math.round([...lab].length * fs * 0.56 + 60));
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_${fs + 22}/e_colorize:100,co_rgb:0A0F1E/o_92/fl_layer_apply,g_north,y_${426}`);
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_4/e_colorize:100,co_rgb:FFD21F/fl_layer_apply,g_north,y_${426 + fs + 22}`);
    L.push(`${tl(lab, fs, "FFD21F")}/fl_layer_apply,g_north,y_${426 + 6}`);
  }
  if (pp.cr) L.push(`${tl(pp.cr, 17, "C9CED8")}/fl_layer_apply,g_north_east,x_40,y_44`); // top-right corner: never collides with the scorers list
  return L;
}
function getLastSc() { return LAST_SC; } // tests/samples

// ===== STATE STORE (2026-10-27 18:15, Cloudflare mail: account at 50% of the FREE KV daily limit — writes 1000/day were the cap) =====
// Cause: KV used as an HTTP cache + locks (sb:/t2sb:/cup:/cxst:/cxwk:/cxact ESPN/Wikipedia caches re-written on every TTL expiry, t2lock/cxlock
// written AND deleted every 15 min, counters/logs on every post) = ~15 writes/hour even at night (~360/day) + ~150-250 on match days.
// Fix: env.STATE is wrapped per invocation. Every key except the few shared with outside tools now lives in the QuotaDO Durable Object
// (SQLite, free 100k rows written/day, strongly consistent). Old KV values are still honoured: a DO miss falls back to KV once and is copied
// into the DO (migrate-on-read); deletes leave a DO tombstone so a legacy KV value can never resurrect. Pure caches/locks never touch KV.
// KV keeps only: skip flags set by the watchdog / sandbox (bskip zskip wskip sskip hskip), Make monthly counters read by kahwa_publish.py
// (count:/count2:/apcount:), force_pub/force_log (set by hand), pp:lib (portrait library, 1 read per isolate), bul: (bulletin dedupe).
// Fail-open: a KV error (429 / daily limit) never throws — reads return null (skip flags off, counters 0), writes are dropped; dedupe marks are
// in the DO, so a KV outage can't cause a double post. If the DO itself fails the store falls back to KV for the rest of the invocation.
const KV_ONLY = /^(bskip|zskip|wskip|sskip|hskip|count2?:|apcount:|aptest|aplast|force_pub|force_log:|pp:lib|bul:|wd:)/;
const NO_FALLBACK = /^(sb:|t2sb:|cup:|cxst:|cxwk:|cxact|t2lock|cxlock|tsdb429|t2chk:|splast|spbypass|qskip)/;
const KC_MIGRATE_TTL = 400 * 86400; // copy of a legacy KV value (unknown TTL): long is safe for dedupe marks
// ===== KV GUARD v2 (2026-10-28 01:30, user «مصيري جدا»: the KV free limit must never be approached again and posting must never depend on KV) =====
// Measured (GraphQL): before the 27 Oct 18:13 store fix namespace kahwa-goalbot-state ran ~25k reads + ~550 writes/day (55 % of 1k writes);
// after it ~1.5k reads + ~40 writes/day. This layer adds, on top of the DO store (wrapState below):
//  * isolate read cache for read-mostly flags (skip flags, pp:lib): 60 s normally, 15 min when throttled;
//  * mirror of shared keys (Make counters count:/count2:/apcount:, bul: bulletin dedupe, force_pub) into the DO as kvm:<key>, so they stay readable
//    when KV refuses (429 / daily limit) -> no duplicate bulletin, Make counter keeps counting; the five skip flags are mirrored too,
//    so a provider cooldown survives a level-2 KV drop (wg18-F01);
//  * throttle levels kept per UTC day in the QuotaDO record kvc:<date> (resets with the KV quota at 00:00 UTC):
//      0 normal · 1 (any KV op type >= 70 % of the free cap, own count + watchdog report + gateway reserve): non-critical KV writes dropped,
//      flags cached 15 min, no list() · 2 (>= 90 %, or KV answered 429/limit): KV not touched at all for the rest of the day, DO mirror only;
//  * KV list() never reaches KV (no caller needs it; free cap 1k/day);
//  * DO request counter (q) so the watchdog also sees the Durable Object free limit (100k requests/day).
// Watchdog: POST /kvthr {src:"wd", ops:{r,w,d,l}} reports its own KV ops; GET /health.kvUsage = {r,w,d,l,err,q,ext,tot,pct,lvl,why}.
// Switches: KV_GUARD=false -> no cache/mirror/throttle (store fix of 27 Oct unchanged). STORE_DO=false -> plain KV (old behaviour).
const KV_CACHE_RE = /^(bskip|zskip|wskip|sskip|hskip|pp:lib|aptest|aplast)/; // read-mostly; set by the watchdog / by hand
const KV_NONCRIT_W = /^(force_log:|aptest|aplast)/; // diagnostics only: dropped at level >= 1
const KV_MIRROR_RE = /^(count2?:|apcount:|bul:|force_pub|bskip$|zskip$|wskip$|sskip$|hskip$)/; // shared with outside tools AND needed by goalbot itself; skip flags are mirrored too so a level-2 KV drop cannot lose a provider cooldown (wg18-F01)
const KV_LIMITS = { r: 100000, w: 1000, d: 1000, l: 1000, q: 100000 }; // Workers free plan, per UTC day (q = DO requests)
const KV_GW_RESERVE = { r: 2000, w: 150, d: 20, l: 20 }; // kahwa-bulletin-gw (own KV namespace, not self-counted): measured max 27 Oct 481 r / 30 w -> 4x margin
const KV_THR = [70, 90]; // % -> level 1, level 2
let KV_STATS = { r: 0, w: 0, d: 0, l: 0, err: 0, q: 0, lastErr: "" };
let KV_LVL = 0, KV_LVL_AT = 0, KV_LVL_DAY = "";
const KVRC = new Map(); // isolate cache: key -> {v, t}
function kvCacheClear() { KVRC.clear(); KV_LVL = 0; KV_LVL_AT = 0; KV_LVL_DAY = ""; }
const isLimitErr = (s) => /limit exceeded|exceeded for the day|daily limit|over (the )?limit/i.test(String(s || "")); // the free-plan daily cap message ("KV put() limit exceeded for the day."); a plain 429 (per-key 1 write/s) is NOT a cap hit
// ===== KV BUDGET v3 (2026-10-28 KV root-cause audit; see work/kv-fix/ROOT_CAUSE.md) =====
// DO-down mode used to send every key to raw KV (busy-day simulation: 2,230 writes/day = 223 % of the free cap). Now, while the DO is unreachable:
// caches/locks + logs live in isolate memory, last:<actor> reaches KV at most every 10 min, and raw KV writes are budgeted per isolate per UTC day.
const KVB_MEM = /^(rev:|guard:|[bzwsh](?:ok|err)$|fp:shadow|crestt:|crestl:|tsdb:|t2form:|force_log:)/; // logs/diagnostics/caches: memory only when the DO is down
const KVB_RATE = /^last:/; // per-bot newest-post mark: memory + KV at most every KVB_RATE_MS
const KVB_RATE_MS = 600e3, KVB_SOFT = 200, KVB_HARD = 300; // per isolate per UTC day (free cap 1000 writes+1000 deletes per account)
const KVB_CRIT = /^(last:|pday:|q:|yt:|lu:|luk:|ev:|pub:|bul:|count2?:|apcount:|cx[gfrq]|t2(?:hist|snap|pend|seen|day)|alb|sp)/; // dedupe marks/counters: allowed up to KVB_HARD
const DMEM = new Map(); // key -> {v, x (expiry ms, 0 none), down (written while the DO was down)}
let KVB = { day: "", w: 0, rl: new Map() };
function kvbDay() { const d = new Date().toISOString().slice(0, 10); if (KVB.day !== d) KVB = { day: d, w: 0, rl: new Map() }; return KVB; }
function kvbAllow(k) { const b = kvbDay(); if (b.w >= KVB_HARD) return false; if (b.w >= KVB_SOFT && !KVB_CRIT.test(k)) return false; b.w++; return true; }
function dmemGet(k) { const e = DMEM.get(k); if (!e) return undefined; if (e.x && e.x < Date.now()) { DMEM.delete(k); return undefined; } return e.v; }
function dmemSet(k, v, ttl, down = true) { if (DMEM.size > 4000) { const now = Date.now(); for (const [ek, e] of DMEM) if (e.x && e.x < now) DMEM.delete(ek); if (DMEM.size > 4000) { let n = DMEM.size - 3000; for (const ek of DMEM.keys()) { if (n-- <= 0) break; DMEM.delete(ek); } } } DMEM.set(k, { v, x: ttl ? Date.now() + ttl * 1000 : 0, down }); } // memory guard evicts expired first, then oldest down to 3000 — never wipes the whole live dedupe state at once (wg18-F03)
function kvbReset() { DMEM.clear(); KVB = { day: "", w: 0, rl: new Map() }; }
// ===== /KV BUDGET v3 =====
function wrapState(env) {
  REACH_ON = !(env && env.REACH_GUARD === "false");
  const kv = env.STATE;
  if (!kv || kv.__wrapped || !env.QUOTA || env.STORE_DO === "false") return env;
  const guard = env.KV_GUARD !== "false", kvb = env.KV_BUDGET !== "false";
  const memo = new Map(); // invocation-scoped read-your-writes cache (never shared across invocations)
  let doDown = false;
  const day = () => new Date().toISOString().slice(0, 10);
  const DO = async (b) => { const r = await quotaDO(env, b); if (!r || r.ok === undefined) throw new Error("do"); return r; };
  async function lvl() { // today's throttle level (DO), refreshed every 5 min per isolate
    if (!guard) return 0;
    const d = day(); if (KV_LVL_DAY !== d) { KV_LVL = 0; KV_LVL_AT = 0; KV_LVL_DAY = d; }
    if (Date.now() - KV_LVL_AT > 300e3 && !doDown) { KV_LVL_AT = Date.now(); try { const s = await DO({ op: "kc_stats" }); KV_LVL = Math.max(KV_LVL, +s.lvl || 0); } catch { doDown = true; } }
    return KV_LVL;
  }
  const kvErr = (e) => { KV_STATS.err++; KV_STATS.lastErr = String(e && e.message || e).slice(0, 120); if (guard && isLimitErr(KV_STATS.lastErr)) { KV_LVL = 2; KV_LVL_DAY = day(); KV_LVL_AT = Date.now(); } };
  const mirrorGet = async (k) => { if (doDown) return null; try { const m = (await DO({ op: "kc_mget", keys: ["kvm:" + k] })).m || {}; const e = m["kvm:" + k]; return e && !e.tomb ? e.v : null; } catch { doDown = true; return null; } };
  const ttlOf = (o = {}) => (o.expiration ? Math.max(60, o.expiration - Math.floor(Date.now() / 1000)) : o.expirationTtl || 0);
  const kvGet = async (k) => {
    if (guard && KV_CACHE_RE.test(k)) { const c = KVRC.get(k); const L = await lvl(); if (c && Date.now() - c.t < (L >= 1 ? 900e3 : 60e3)) return c.v; if (L >= 2) { if (guard && KV_MIRROR_RE.test(k)) { const m = await mirrorGet(k); if (m != null) return m; if (!doDown) return null; } return c ? c.v : null; } }
    const L = await lvl();
    if (L >= 2) return guard && KV_MIRROR_RE.test(k) ? mirrorGet(k) : (KVRC.get(k) || {}).v ?? null;
    KV_STATS.r++;
    try { const v = await kv.get(k); if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v, t: Date.now() }); return v; }
    catch (e) { kvErr(e); return guard && KV_MIRROR_RE.test(k) ? mirrorGet(k) : (KVRC.get(k) || {}).v ?? null; }
  };
  const kvPut = async (k, v, o) => {
    if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v, t: Date.now() });
    if (guard && KV_MIRROR_RE.test(k) && !doDown) { try { await DO({ op: "kc_put", k: "kvm:" + k, v, ttl: ttlOf(o) || 40 * 86400 }); } catch { doDown = true; } }
    const L = await lvl();
    if (L >= 2 || (L >= 1 && KV_NONCRIT_W.test(k))) return; // throttled: the DO mirror (if any) holds it
    if (kvb && !kvbAllow(k)) return; // isolate daily KV budget
    KV_STATS.w++; try { await kv.put(k, v, o); } catch (e) { kvErr(e); }
  };
  const kvDel = async (k) => {
    if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v: null, t: Date.now() });
    if (guard && KV_MIRROR_RE.test(k) && !doDown) { try { await DO({ op: "kc_del", k: "kvm:" + k }); } catch { doDown = true; } }
    if ((await lvl()) >= 2) return;
    if (kvb && !kvbAllow(k)) return;
    KV_STATS.d++; try { await kv.delete(k); } catch (e) { kvErr(e); }
  };
  const parse = (v, t) => { if (v == null) return null; if (t === "json" || (t && t.type === "json")) { try { return JSON.parse(v); } catch { return null; } } return v; }; // corrupt cached JSON reads as a miss (refetch path), never throws out of S.get (wg18-F02 / wg19-F04)
  async function fill(keys) { // DO first, then legacy KV (+ copy into the DO)
    const todo = keys.filter((k) => !memo.has(k));
    if (!todo.length) return;
    const kvKeys = todo.filter((k) => KV_ONLY.test(k)), doKeys = todo.filter((k) => !KV_ONLY.test(k));
    for (const k of kvKeys) memo.set(k, await kvGet(k));
    if (!doKeys.length) return;
    let got = null;
    if (!doDown) { try { got = (await DO({ op: "kc_mget", keys: doKeys })).m || {}; } catch { doDown = true; } }
    for (const k of doKeys) {
      if (kvb && !got) { const mv = dmemGet(k); if (mv !== undefined) { memo.set(k, mv); continue; } if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) { memo.set(k, null); continue; } }
      if (kvb && got && KVB_RATE.test(k)) { const de = DMEM.get(k); if (de && de.down) { const dv = got[k] && got[k].v; DMEM.delete(k);
        if (de.v != null && (dv == null || String(de.v) > String(dv))) { memo.set(k, de.v); try { await DO({ op: "kc_put", k, v: de.v, ttl: 0 }); } catch { doDown = true; } continue; } } }
      const e = got ? got[k] : undefined;
      if (e && e.tomb) { memo.set(k, null); continue; }
      if (e && e.v != null) { memo.set(k, e.v); continue; }
      if (NO_FALLBACK.test(k) && got) { memo.set(k, null); continue; }
      if (got && guard && (await lvl()) >= 1) { memo.set(k, null); continue; } // throttled: no legacy migrate-on-read (DO is the truth since 27 Oct)
      KV_STATS.r++; let v = null; try { v = await kv.get(k); } catch (er) { kvErr(er); }
      memo.set(k, v); if (kvb && !got && v != null) dmemSet(k, v, 300, false); // DO down: remember the legacy read for 5 min
      if (v != null && got && !doDown) { try { await DO({ op: "kc_put", k, v, ttl: KC_MIGRATE_TTL }); } catch { doDown = true; } }
    }
  }
  const S = {
    __wrapped: true, raw: kv,
    async get(k, t) { await fill([k]); return parse(memo.get(k), t); },
    async prefetch(keys) { try { await fill(keys); } catch {} },
    async put(k, v, o = {}) {
      v = String(v); memo.set(k, v);
      if (KV_ONLY.test(k)) return kvPut(k, v, o);
      if (!doDown) { try { await DO({ op: "kc_put", k, v, ttl: ttlOf(o) }); return; } catch { doDown = true; } }
      if (kvb) { // KV budget v3: DO unreachable
        if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) return dmemSet(k, v, ttlOf(o));
        dmemSet(k, v, ttlOf(o));
        if (KVB_RATE.test(k)) { const b = kvbDay(), t = b.rl.get(k) || 0; if (Date.now() - t < KVB_RATE_MS) return; b.rl.set(k, Date.now()); }
        if (!kvbAllow(k)) return;
      }
      if ((await lvl()) >= 2) return; KV_STATS.w++; try { await kv.put(k, v, o); } catch (e) { kvErr(e); }
    },
    async delete(k) {
      memo.set(k, null);
      if (KV_ONLY.test(k)) return kvDel(k);
      if (!doDown) { try { await DO({ op: "kc_del", k }); return; } catch { doDown = true; } }
      if (kvb) { if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) { DMEM.delete(k); return; } dmemSet(k, null, 3600); if (!kvbAllow(k)) return; }
      if ((await lvl()) < 2) { KV_STATS.d++; try { await kv.delete(k); } catch (e) { kvErr(e); } }
    },
    async list(o) { // never needed by goalbot code; guarded so a future caller can't burn the 1k/day list cap
      if (guard && (await lvl()) >= 1) return { keys: [], list_complete: true };
      KV_STATS.l++; try { return await kv.list(o); } catch (e) { kvErr(e); return { keys: [], list_complete: true }; }
    },
  };
  return { ...env, STATE: S };
}
// Durable Object side (QuotaDO storage, keys "kc:<key>" = {v, e(ms, 0 = none)} / {tomb, e})
async function kcHandle(st, b) {
  const now = Date.now(), K = (k) => "kc:" + k;
  if (b.op === "kc_mget") {
    const m = {}, keys = (b.keys || []).slice(0, 128);
    const got = await st.get(keys.map(K)); // Map
    for (const k of keys) { const e = got.get(K(k)); if (e && (!e.e || e.e > now)) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; }
    return { ok: true, m };
  }
  if (b.op === "kc_put") {
    await st.put(K(b.k), { v: String(b.v), e: b.ttl ? now + b.ttl * 1000 : 0 });
    KC_PUTS++; if (KC_PUTS % 300 === 0) await kcPrune(st, now);
    return { ok: true };
  }
  if (b.op === "kc_claim") { const e = await st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now)) return { ok: false, v: e.v }; await st.put(K(b.k), { v: String(b.v || "1"), e: now + (b.ttl || 43200) * 1000 }); return { ok: true }; } // atomic put-if-absent (DO is single-threaded)
  if (b.op === "kc_del") { await st.put(K(b.k), { tomb: 1, e: now + 30 * 86400000 }); return { ok: true }; }
  if (b.op === "kc_stats") { // per UTC day KV op counters + throttle level (self-measured; watchdog reports its own ops as ext.wd)
    const dk = "kvc:" + new Date(now).toISOString().slice(0, 10), cur = (await st.get(dk)) || { r: 0, w: 0, d: 0, err: 0 };
    let dirty = false;
    if (b.add) { for (const x of ["r", "w", "d", "l", "err", "q"]) cur[x] = (+cur[x] || 0) + (+b.add[x] || 0); if (b.add.lastErr) cur.lastErr = b.add.lastErr; dirty = true; }
    if (b.ext && b.src) { const sk = String(b.src).slice(0, 8), o = (cur.ext = cur.ext || {})[sk] || {}; for (const x of ["r", "w", "d", "l", "err"]) o[x] = (+o[x] || 0) + (+b.ext[x] || 0); cur.ext[sk] = o; dirty = true; } // per-tick increments from the watchdog
    const tot = {}, pct = {};
    for (const x of ["r", "w", "d", "l"]) { tot[x] = (+cur[x] || 0) + (KV_GW_RESERVE[x] || 0) + Object.values(cur.ext || {}).reduce((a, e) => a + (+e[x] || 0), 0); pct[x] = Math.round(100 * tot[x] / KV_LIMITS[x]); }
    pct.q = Math.round(100 * (+cur.q || 0) / KV_LIMITS.q);
    const mx = Math.max(pct.r, pct.w, pct.d, pct.l);
    let L = mx >= KV_THR[1] ? 2 : mx >= KV_THR[0] ? 1 : 0, why = L ? `${mx}% of a free KV cap` : "";
    if ((b.add && isLimitErr(b.add.lastErr)) || (b.ext && b.ext.limitHit)) { L = 2; why = "KV refused: " + String((b.add && b.add.lastErr) || "watchdog saw 429").slice(0, 80); }
    if (b.lvl != null && +b.lvl > L) { L = Math.min(2, +b.lvl); why = String(b.why || "set by watchdog").slice(0, 80); }
    if (L > (+cur.lvl || 0)) { cur.lvl = L; cur.why = why; cur.lvlAt = new Date(now).toISOString(); dirty = true; } // only rises within a UTC day
    if (dirty) await st.put(dk, cur);
    return { ok: true, day: dk.slice(4), ...cur, lvl: +cur.lvl || 0, tot, pct, reserve: KV_GW_RESERVE };
  }
  return { ok: false };
}
let KC_PUTS = 0, KC_PRUNE_AFTER = ""; // resume cursor: the kc: sweep advances across prune runs instead of re-listing the same first page
async function kcPrune(st, now) { // drop expired cache rows/tombstones (rows read are cheap on SQLite DOs)
  try { let pages = 0;
    for (;;) { const L = await st.list({ prefix: "kc:", limit: 2000, ...(KC_PRUNE_AFTER ? { startAfter: KC_PRUNE_AFTER } : {}) }); const keys = [...L.keys()]; const dead = []; for (const [k, e] of L) if (e && e.e && e.e < now) dead.push(k);
      for (let i = 0; i < dead.length; i += 128) await st.delete(dead.slice(i, i + 128));
      if (keys.length < 2000) { KC_PRUNE_AFTER = ""; break; } KC_PRUNE_AFTER = keys[keys.length - 1]; if (++pages >= 5) break; } } catch {} // bounded work per run (<= 5 pages); the cursor resumes on the next prune (wg19-F03)
}
async function kvFlush(env) { // add this invocation's KV op counts (+ DO request count) to today's record (one DO call, no KV write); the DO raises the level itself
  const a = KV_STATS; KV_STATS = { r: 0, w: 0, d: 0, l: 0, err: 0, q: 0, lastErr: "" };
  if (!a.r && !a.w && !a.d && !a.l && !a.err && !a.q) return;
  a.q += 1; // this call
  try { const s = await quotaDO(env, { op: "kc_stats", add: a }); if (s && s.lvl > KV_LVL) { KV_LVL = s.lvl; KV_LVL_AT = Date.now(); KV_LVL_DAY = s.day; } } catch { for (const k of ["r", "w", "d", "l", "err", "q"]) KV_STATS[k] += a[k] || 0; if (a.lastErr) KV_STATS.lastErr = a.lastErr; } // DO unreachable: keep the counts for the next flush instead of dropping them (wg19-F02)
}
async function kvUsage(env) { try { return await quotaDO(env, { op: "kc_stats" }); } catch (e) { return { err: String(e).slice(0, 80) }; } }

// ===== WoopSocial (3rd publisher, free, unlimited posts, max 5 concurrent req/key). Media must be uploaded to its library first.
// Success ONLY when socialAccountPosts[].deliveryStatus == PUBLISHED. Secret WOOP_KEY; vars WOOP_ON, WOOP_ACCOUNT, WOOP_PROJECT. KV wskip / wok / werr.
async function woopPost(env, text, image = "", video = "", fbType = "post") {
  if (env.WOOP_ON !== "true" || !env.WOOP_KEY) return false;
  if (await env.STATE.get("wskip")) return false;
  const media = video || image;
  const ptype = fbType === "story" ? "STORY" : fbType === "reel" ? "REEL" : video ? "VIDEO" : image ? "IMAGE" : "TEXT_ONLY";
  if (ptype !== "TEXT_ONLY" && !media) return false;
  const base = "https://api.woopsocial.com/v1", acct = env.WOOP_ACCOUNT || "188444449943060480", proj = env.WOOP_PROJECT || "188444136934735872";
  const A = { authorization: "Bearer " + env.WOOP_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const call = async (url, init = {}) => { for (let i = 0; i < 3; i++) { const r = await fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); if (r.status !== 429) return r; await new Promise((res) => setTimeout(res, 1500)); } return fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); };
  const fbOf = (p) => (p?.socialAccountPosts || []).find((x) => x.socialAccountId === acct || x.platform === "FACEBOOK") || {};
  let ok = false, why = "", pid = null, wSent = false;
  try {
    const item = { text };
    if (media) {
      item.media = [];
      for (const one of video ? [video] : asList(image)) { // album = several images, uploaded one by one
        const m = await fetch(one, { signal: AbortSignal.timeout(30000) });
        if (!m.ok) throw new Error("media fetch " + m.status);
        const fd = new FormData();
        fd.append("file", new Blob([await m.arrayBuffer()], { type: m.headers.get("content-type") || (video ? "video/mp4" : "image/jpeg") }), video ? "media.mp4" : "media.jpg");
        const u = await call(`${base}/media?projectId=${proj}`, { method: "POST", body: fd, signal: AbortSignal.timeout(60000) });
        const mid = (await u.json().catch(() => ({})))?.mediaId;
        if (!mid) throw new Error("media upload " + u.status);
        item.media.push({ type: "MEDIA_LIBRARY", mediaId: mid });
      }
    }
    const body = { content: [item], schedule: { type: "PUBLISH_NOW" }, socialAccounts: [{ platform: "FACEBOOK", socialAccountId: acct, postType: ptype }], autoDeleteMediaAfterPublish: true };
    wSent = true;
    const r = await call(`${base}/posts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(45000) });
    const d = await r.json().catch(() => ({}));
    pid = d?.id;
    if (![200, 201].includes(r.status) || !pid) throw new Error(`${r.status} ${JSON.stringify(d).slice(0, 250)}`);
    let st = fbOf(d).deliveryStatus, err = fbOf(d).errorMessage;
    for (let i = 0; i < 5 && !["PUBLISHED", "FAILED"].includes(st); i++) {
      await new Promise((res) => setTimeout(res, 6000));
      try { const p = await (await call(`${base}/posts/${pid}`, { signal: AbortSignal.timeout(10000) })).json(); if (fbOf(p).deliveryStatus) { st = fbOf(p).deliveryStatus; err = fbOf(p).errorMessage; } } catch {}
    }
    if (st === "PUBLISHED") ok = true;
    else if (st === "FAILED") why = "FAILED " + String(err || "").slice(0, 250);
    else { // only NOT_STARTED can be deleted; SENDING = going out -> count as published so Make does not duplicate it
      const r3 = await call(`${base}/posts/${pid}`, { method: "DELETE", signal: AbortSignal.timeout(10000) }).catch(() => null);
      if (r3 && r3.status === 204) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
    }
  } catch (e) { why = why || String(e).slice(0, 300);
    // "assumed published" only when the POST provably left the worker but the answer was lost (timeout abort after send):
    // a pre-send failure (DNS / connect / TLS) means nothing could have published, so fail and let the next publisher try.
    if (wSent && !pid && /abort|timeout/i.test(String((e && e.name) || "") + " " + why) && !/^(?:Error: )?\d{3} /.test(why)) { ok = true; why = "assumed (POST sent, no answer): " + why; } // never let the next publisher duplicate it
  }
  if (!ok) await env.STATE.put("werr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("wok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why }), { expirationTtl: 1209600 });
  return ok;
}
// ===== Zernio (2nd publisher, free: 100 FB posts/day, 25/h, 60 req/min). Success ONLY when the Facebook entry is "published" =====
// Secret ZERNIO_KEY (profile-scoped key "kahwa-goalbot-worker"), var ZERNIO_ON=true, ZERNIO_ACCOUNT, ZERNIO_DAILY. KV zskip / zday:<date> / zok / zerr.
async function zernioFind(api, H, text, why) { // -> {ok, pid, why}; found & not failed = published/going out; lookup impossible = assumed (never risk a duplicate)
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(`${api}?limit=50`, { headers: H, signal: AbortSignal.timeout(12000) }); // 50 covers a 15-min window of busy traffic; 10 did not (11th+ post invisible -> false "not created" -> duplicate)
      if (!r.ok) throw new Error("list " + r.status);
      const L = (await r.json())?.posts || [];
      const hit = L.find((p) => String(p.content || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || 0) < 900e3);
      if (hit) { const st = fb(hit).status || hit.status; return st === "failed" || st === "cancelled" ? { ok: false, pid: hit._id, why: why + " | found " + st } : { ok: true, pid: hit._id, why: "found after error (" + st + ")" }; }
    } catch (e) { if (!i) { await new Promise((res) => setTimeout(res, 6000)); continue; } return { ok: true, pid: null, why: "assumed (no response, lookup failed): " + why }; } // retry once on lookup failure; assume published only after BOTH attempts fail
    if (!i) await new Promise((res) => setTimeout(res, 6000));
  }
  return { ok: false, pid: null, why: why + " | not created" };
}
async function zernioPost(env, text, image = "", video = "", fbType = "post") {
  if (env.ZERNIO_ON !== "true" || !env.ZERNIO_KEY) return false;
  if (await env.STATE.get("zskip")) return false; // 429 cooldown
  const day = "zday:" + new Date().toISOString().slice(0, 10);
  const n = parseInt((await env.STATE.get(day)) || "0");
  if (!Number.isFinite(n)) return false; // corrupt zday: counter fails closed (never bypass the cap, never persist "NaN")
  const zLim = parseInt(env.ZERNIO_DAILY || "95");
  if (n >= (Number.isFinite(zLim) ? zLim : 95)) return false; // corrupt ZERNIO_DAILY falls back to the 95 default, never disables the cap
  const media = video || image;
  if (fbType === "story" && !media) return false;
  const ent = { platform: "facebook", accountId: env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a" };
  if (fbType === "story" || fbType === "reel") ent.platformSpecificData = { contentType: fbType };
  const body = { content: text, platforms: [ent], publishNow: true };
  if (media) body.mediaItems = video ? [{ type: "video", url: video }] : asList(image).map((u) => ({ type: "image", url: u })); // album = several images
  const H = { "content-type": "application/json", authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  const api = "https://zernio.com/api/v1/posts";
  let ok = false, why = "", pid = null, zResp = false;
  try {
    const r = await fetch(api, { method: "POST", signal: AbortSignal.timeout(45000), headers: { ...H, "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(body) });
    zResp = true;
    const d = await r.json().catch(() => ({}));
    pid = d?.post?._id;
    let st = fb(d?.post).status, err = fb(d?.post).errorMessage;
    if (r.status === 409 && d?.details?.existingPostId) { // same content already sent within 24h: success only if that one is published
      let st2; try { const r2 = await fetch(`${api}/${d.details.existingPostId}`, { headers: H, signal: AbortSignal.timeout(10000) }); st2 = fb((await r2.json().catch(() => ({})))?.post).status; } catch { st2 = undefined; }
      st = st2; ok = st === "published" || st === undefined; why = "409 dup " + (st || "unconfirmed"); // 409 = Zernio already holds it: unconfirmable status fails safe toward assumed published
    } else if (r.status === 429) {
      const ra = Math.max(60, Math.min(3600, parseInt(r.headers.get("retry-after") || "300") || 300));
      await env.STATE.put("zskip", "429", { expirationTtl: ra }); why = "429 " + JSON.stringify(d).slice(0, 250);
    } else if (![200, 201, 207].includes(r.status) || !pid) {
      why = `${r.status} ${JSON.stringify(d).slice(0, 250)}`;
    } else {
      for (let i = 0; i < 4 && !["published", "failed", "cancelled"].includes(st); i++) { // poll the platform status (a refusal can come as 207/200 + failed)
        await new Promise((res) => setTimeout(res, 5000));
        try { const r2 = await fetch(`${api}/${pid}`, { headers: H, signal: AbortSignal.timeout(10000) }); const p = (await r2.json().catch(() => ({})))?.post; if (fb(p).status) { st = fb(p).status; err = fb(p).errorMessage; } } catch {}
      }
      if (st === "published") ok = true;
      else if (st === "failed" || st === "cancelled") why = `${r.status} ${st} ${String(err || "").slice(0, 250)}`;
      else { // still pending: cancel so Make does not double-post; a published post cannot be deleted (400) -> it went out
        const r3 = await fetch(`${api}/${pid}`, { method: "DELETE", headers: H, signal: AbortSignal.timeout(10000) }).catch(() => null);
        const t3 = r3 ? await r3.text().catch(() => "") : "";
        if (r3 && r3.status === 400 && /publish/i.test(t3)) ok = true;
        else if (!r3 || !r3.ok) { ok = true; why = `timeout status ${st}; delete unconfirmed ${r3 ? r3.status : "failed"} (assumed published)`; } // cancel outcome unknown: the post may still go out -> assumed, to avoid duplicates
        else why = `timeout status ${st}; delete ${r3.status}`;
      }
    }
  } catch (e) { why = String(e).slice(0, 300);
    if (!zResp) ({ ok, pid, why } = await zernioFind(api, H, text, why)); // timeout/network: it may have been published (2026-10-27 15:01 duplicate)
  }
  await env.STATE.put(day, String(n + 1), { expirationTtl: 172800 });
  if (!ok) await env.STATE.put("zerr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("zok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType }), { expirationTtl: 1209600 });
  return ok;
}
// ===== Publisher chain v2 (2026-10-27 17:00 CET, user OK): Buffer -> Zernio -> WoopSocial -> ShapelessAI -> Hermoso -> Make (Make in callers, ALWAYS last).
// Stories: Zernio -> Buffer only (WoopSocial/ShapelessAI/Hermoso have no Facebook story route; Make never). Reels: Buffer -> Zernio -> WoopSocial
// as reels; ShapelessAI/Hermoso publish the video as a normal video post (reel slot released, like Make).
// A provider counts as success ONLY when Facebook publishing is confirmed (or still in flight and no longer cancellable -> assumed, to avoid duplicates).
// ===== Duplicate protection (audit 2026-10-27 19:10): kickoff posted twice (Zernio timed out but published -> WoopSocial posted again) and one goal
// posted twice (two feed messages for the same goal). One claim per EVENT (run) and one per identical publish (bufferPost), atomic in the DO, BEFORE any publisher.
async function sha16(s) { const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))); return [...new Uint8Array(h)].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join(""); }
// KV guard v2 (2026-10-28): fail-SAFE claims. DO (atomic) -> raw KV read+write (errors visible, never fail-open) -> isolate memory.
// When neither the DO nor KV answers, only CRITICAL items (CLAIM_CRIT = TOP match event of run()) go out, marked in memory so this isolate
// never repeats them; everything else is skipped (a missed non-critical card beats a double post).
const CLAIM_MEM = new Map(); let CLAIM_CRIT = false;
async function claimOnce(env, key, ttl = 43200, v = "1") {
  const exp = Date.now() + ttl * 1000;
  try { const r = await quotaDO(env, { op: "kc_claim", k: key, ttl, v: String(v) }); if (r && typeof r.ok === "boolean") return r.ok; } catch {}
  const mem = CLAIM_MEM.get(key); if (mem && mem > Date.now()) return false; // claimed by this isolate while the DO was down
  const raw = (env.STATE && env.STATE.raw) || env.STATE;
  try { if (await raw.get(key)) return false; if (env.KV_BUDGET !== "false" && !kvbAllow("ev:")) throw new Error("kv budget"); await raw.put(key, String(v), { expirationTtl: Math.max(60, ttl) }); CLAIM_MEM.set(key, exp); return true; } catch {}
  if (CLAIM_MEM.size > 5000) CLAIM_MEM.clear();
  if (!CLAIM_CRIT) return false;
  CLAIM_MEM.set(key, exp); return true;
}
async function unclaim(env, key) { try { await quotaDO(env, { op: "kc_del", k: key }); } catch {} try { const raw = (env.STATE && env.STATE.raw) || env.STATE; if (raw) await raw.delete(key); } catch {} CLAIM_MEM.delete(key); try { await env.STATE.delete(key); } catch {} } // release in EVERY store the claim may live in: kc_del always ok:true, so the DO alone never clears a raw-KV claim (DO-down claim -> DO-up unclaim -> DO-down retry)
function evKey(kind, ar, day = new Date().toISOString().slice(0, 10)) { // same match event -> same key, whatever bot/wording ("هدددف" vs "هدف! X يسجل")
  const L = String(ar || "").split("\n"), first = (L[0] || "").replace(/[^\p{L}\p{N}:\s]/gu, "").replace(/\s+/g, " ").trim();
  const sc = L.filter((l) => l.trim().startsWith("🔸")).map((l) => l.replace(/🔸/g, "").replace(/\s+/g, " ").trim()).sort();
  if (kind === "ko") { const m = first.match(/انطلاق المباراة:?\s*(.+?)\s+ضد\s+(.+)$/); return "ko|" + day + "|" + (m ? [m[1].trim(), m[2].trim()].sort().join("|") : first); }
  if (kind === "var" && sc.length >= 2) return "var|" + day + "|" + first + "|" + sc.join("|"); // VAR: scoreline alone collides across interventions; the first line carries the minute ("... في الدقيقة 67")
  if ((kind === "goal" || kind === "ft" || kind === "ht") && sc.length >= 2) return kind + "|" + day + "|" + sc.join("|");
  return kind + "|" + day + "|" + first;
}
let LAST_VIA = ""; // provider that published the last bufferPost() (for /bulletin "via")
let FORCE_LAST = null;
async function bufferPost(env, text, image = "", video = "", fbType = "post", opts = {}) {
  LAST_VIA = ""; FORCE_LAST = null;
  if (fbType === "story" && !(opts && opts.planned)) { await env.STATE.put("spbypass", JSON.stringify({ t: new Date().toISOString(), text: String(text).slice(0, 80) }), { expirationTtl: 604800 }).catch(() => {}); return "plan_block"; } // every story must come through postStory() (story plan)
  { const g = guardText(text), bi = asList(image).flatMap((u) => guardImageUrl(u)); // pre-publish validator: wrong/unresolved names never go out (truthy -> no Make fallback)
    if (g.block || bi.length) { await guardLog(env, "blocked", text, [...g.issues, ...bi.map((x) => "img:" + x)]); return "guard_block"; } }
  const pubK = env.PUB_DEDUPE === "false" ? "" : "pub:" + (await sha16([fbType, TAGS_V2_ON ? tgSplit(text)[0] : text, image, video].join("|"))); // hashtag v2: body only
  if (pubK && !(await claimOnce(env, pubK, 43200))) { await guardLog(env, "dup_publish", text, [fbType]); return "dup_block"; } // truthy: callers never fall back to Make
  const g = await publishGate(env, fbType, text.slice(0, 80)); // daily quota gate (story/reel)
  if (!g.type) { if (pubK) await unclaim(env, pubK); return "quota_skip"; } // story quota full: skip silently (truthy so callers do not fall back) — but release the pub: claim first: nothing went out, a later retry must not read it as a duplicate
  fbType = g.type;
  let chain = fbType === "story"
    ? [["zernio", zernioPost], ["buffer", bufferPost0]]
    : [["buffer", bufferPost0], ["zernio", zernioPost], ["woop", woopPost], ["hermoso", hermosoPost], ["shapeless", shapelessPost]];
  let force = ""; // one-shot real test (user OK 2026-10-27 17:30): KV force_pub = "shapeless,hermoso" -> next photo post via the first, the following via the second
  if (fbType === "post" && image && !Array.isArray(image) && !video && env.FORCE_PUB !== "false") { try { const f = await env.STATE.get("force_pub");
    if (f) { const [h, ...rest] = f.split(",").map((x) => x.trim()).filter(Boolean); if (chain.some(([n]) => n === h)) force = h;
      if (rest.length) await env.STATE.put("force_pub", rest.join(","), { expirationTtl: 3 * 86400 }); else await env.STATE.delete("force_pub");
      if (force) chain = [...chain.filter(([n]) => n === force), ...chain.filter(([n]) => n !== force)]; } } catch {} }
  let ok = false, asType = fbType;
  if (!force) { // adaptive failover (2026-11-06): a publisher cooling after 429/rate-limit (KV cool:<name>) goes to the end of the same chain
    const cool = await Promise.all(chain.map(([n]) => env.STATE.get("cool:" + n).catch(() => null)));
    chain.forEach(([n], i) => { if (cool[i]) COOLING.add(n); });
    chain = [...chain.filter((_, i) => !cool[i]), ...chain.filter((_, i) => cool[i])]; }
  for (const [name, fn] of chain) {
    let r = false;
    try { r = await fn(env, text, image, video, fbType); } catch (e) { r = false; }
    if (r === true || (r && r.ok)) { ok = true; LAST_VIA = name; if (r && r.as) asType = r.as; if (COOLING.has(name)) { COOLING.delete(name); await env.STATE.delete("cool:" + name).catch(() => {}); } break; }
  }
  if (g.ts && (!ok || asType !== fbType)) await quotaRelease(env, fbType, g.ts); // reel published as plain video (or nothing published) -> give the slot back
  if (!ok && pubK) await unclaim(env, pubK); // nothing went out -> the caller's Make fallback / a later retry may post it
  if (force) { FORCE_LAST = { t: new Date().toISOString(), forced: force, ok, via: LAST_VIA, text: text.slice(0, 120), image, provider: JSON.parse((await env.STATE.get(force === "shapeless" ? "sok" : force === "hermoso" ? "hok" : "x")) || "null") };
    await env.STATE.put("force_log:" + force, JSON.stringify(FORCE_LAST), { expirationTtl: 30 * 86400 }); }
  return ok;
}

// Facebook/Graph error classifier used by /health and the watchdog: 190 dead token, 368 page checkpoint/temporarily blocked, 200 "API access blocked".
function classifyFbErr(s) {
  s = String(s || "");
  if (/api access blocked|cannot call api for app|account confirmation needed|unusual activity/i.test(s)) return "api_blocked";
  if (/(code|#|error)[^0-9]{0,12}368\b|\b368\b.*(block|checkpoint|temporar)|temporarily blocked|checkpoint/i.test(s)) return "checkpoint_368";
  if (/(code|#|error)[^0-9]{0,12}190\b|\b190\b|oauthexception|session has expired|access token.*(expired|invalid)|error validating access token|token.*(revoked|expired)/i.test(s)) return "dead_token_190";
  if (/(code|#|error)[^0-9]{0,12}(10|200|2\d\d)\b.*permission|pages_manage_posts|permission/i.test(s)) return "permission_200";
  return s ? "other" : "";
}

// ===== ShapelessAI (4th publisher, free: 10 posts per UTC day, 600 req/h). Facebook Page posts: text, <=10 images or 1 video. No stories/reels.
// Secret SHAPELESS_KEY (key "kahwa-goalbot-worker", scopes read/write/publish), vars SHAPELESS_ON, SHAPELESS_CONN, SHAPELESS_DAILY (10).
// KV: sday:<UTC date> (attempts, a failed post keeps its slot on the free plan), sskip (402 free_daily_cap until resetsAt / 429 / auth), sok, serr.
let RAW_S = null, RAW_H = null;
async function shapelessPost(env, text, image = "", video = "", fbType = "post") {
  RAW_S = null;
  if (env.SHAPELESS_ON !== "true" || !env.SHAPELESS_KEY) return false;
  if (fbType === "story") return false;
  if (fbType === "reel" && !video) return false;
  if (await env.STATE.get("sskip")) return false;
  const dayK = "sday:" + new Date().toISOString().slice(0, 10);
  const rawN = parseInt((await env.STATE.get(dayK)) || "0", 10);
  const n = Number.isFinite(rawN) ? rawN : 0; // corrupt sday: clamps to 0 (self-heals; the counted write below overwrites it with "1", never "NaN") — same NaN family as wg20-F01 / g71 F03
  const rawCap = parseInt(env.SHAPELESS_DAILY || "10", 10);
  const cap = Number.isFinite(rawCap) ? rawCap : 10; // corrupt SHAPELESS_DAILY falls back to the 10 default, never disables the cap
  if (n >= cap) return false;
  const base = "https://shapelessai.com/api", conn = env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8";
  const A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "user-agent": "kahwa-goalbot" };
  let ok = false, why = "", pid = null, counted = false;
  const skip = async (v, ttl, exp) => env.STATE.put("sskip", String(v).slice(0, 120), exp ? { expiration: exp } : { expirationTtl: Math.max(60, ttl) });
  try {
    const body = { connectionId: conn, postText: text };
    const media = video || image;
    if (media) body.mediaKeys = [];
    for (const one of media ? (video ? [video] : asList(image)) : []) { // album = several images (ShapelessAI: <= 10)
      const m = await fetch(one, { signal: AbortSignal.timeout(30000) });
      if (!m.ok) throw new Error("media fetch " + m.status);
      const buf = await m.arrayBuffer();
      if (buf.byteLength > (video ? 30e6 : 10e6)) throw new Error("media too big " + buf.byteLength);
      const ext = video ? "mp4" : (/png/i.test(m.headers.get("content-type") || "") ? "png" : "jpg");
      const fn = `kahwa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const u = await fetch(`${base}/studio/attachments/${fn}`, { method: "PUT", headers: { ...A, "content-type": m.headers.get("content-type") || (video ? "video/mp4" : "image/jpeg") }, body: buf, signal: AbortSignal.timeout(60000) });
      const uj = await u.json().catch(() => ({}));
      const key = uj?.attachment?.mediaKey;
      if (!key) { if (u.status === 401 || u.status === 403) await skip("auth " + u.status, 3600); throw new Error("upload " + u.status + " " + JSON.stringify(uj).slice(0, 150)); }
      body.mediaKeys.push(key);
    }
    counted = true;
    const r = await fetch(`${base}/posts`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const d = await r.json().catch(() => ({}));
    pid = d?.id || null; RAW_S = d;
    if (r.status === 402) { // free_daily_cap (or trial_exhausted): no slot taken -> skip until the UTC day resets
      counted = false; why = "402 " + JSON.stringify(d).slice(0, 200);
      const nx = new Date(); nx.setUTCHours(24, 0, 0, 0);
      const exp = Math.floor((Date.parse(d?.resetsAt || "") || nx.getTime()) / 1000);
      if (exp - Date.now() / 1000 > 70) await skip("402 " + (d?.code || ""), 0, exp); else await skip("402", 70);
    } else if (r.status === 429) { counted = false; await skip("429", parseInt(r.headers.get("retry-after") || "600") || 600); why = "429"; }
    else if (r.status === 401 || r.status === 403) { counted = false; await skip("auth " + r.status, 3600); why = r.status + " " + JSON.stringify(d).slice(0, 200); }
    else if (r.status >= 400 || !pid) { if (r.status === 400 || r.status === 422) counted = false; why = `${r.status} ${JSON.stringify(d).slice(0, 250)}`; }
    else {
      let st = d.status, err = d.error;
      for (let i = 0; i < 4 && !["published", "failed", "handoff", "canceled", "cancelled"].includes(st); i++) {
        await new Promise((res) => setTimeout(res, 5000));
        try { const p0 = await (await fetch(`${base}/posts/${pid}`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); const p = p0?.post || p0; if (p?.status) { st = p.status; err = p.error; RAW_S = p; } } catch {} // GET answers {post:{...}}
      }
      if (st === "published") ok = true;
      else if (st === "failed") why = "failed " + String(err || "").slice(0, 250);
      else if (st === "handoff") { why = "handoff (no API path)"; await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null); }
      else { // still scheduled/publishing: cancel if possible, else it is going out -> assumed published (no duplicate via the next provider)
        const r3 = await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (r3 && r3.status < 300) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
      }
    }
  } catch (e) {
    why = why || String(e).slice(0, 300);
    if (counted && /timeout|abort/i.test(why)) { // the create call itself timed out: look for it before handing over (avoid a duplicate)
      try { const L = await (await fetch(`${base}/posts?limit=5`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); const hit = (L?.posts || []).find((p) => String(p.postText || p.text || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || p.publishedAt || 0) < 600e3); if (hit && hit.status !== "failed") { ok = true; pid = hit.id; why = "found after timeout " + hit.status; } } catch {} // full-text match: a 60-char prefix collides across same-match goal posts
    }
  }
  if (counted) await env.STATE.put(dayK, String(n + 1), { expirationTtl: 172800 });
  if (!ok) await env.STATE.put("serr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, cls: classifyFbErr(why), text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("sok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why, raw: JSON.stringify(RAW_S || null).slice(0, 900) }), { expirationTtl: 1209600 });
  return ok ? { ok: true, as: video && fbType === "reel" ? "post" : fbType } : false;
}

// Day counters (bday:/hday: family): a corrupt KV value must never disable a cap.
// parseInt("CORRUPT") is NaN, NaN >= cap is false (fail-open), and String(NaN + 1)
// is "NaN", so the corruption self-perpetuates all day. Clamp corrupt/negative
// reads to 0 (self-heal), the way coolMark already does with (+... || 0).
// perfile/fix-wg-h (wg22-F01 + wg23-F01): one fix, read side + write side.
const dayCount = async (env, key) => { const v = parseInt((await env.STATE.get(key)) || "0", 10); return Number.isFinite(v) && v >= 0 ? v : 0; };

// ===== Hermoso (5th publisher, free, publishing costs no credits per hermoso.ai/docs/api; 60 writes/min). Facebook Page text/image/video/multi-photo.
// No Facebook story/reel. Media must be Hermoso-hosted: POST /v1/media?url=. Secret HERMOSO_KEY, vars HERMOSO_ON, HERMOSO_PAGE.
// KV: hskip (429 / auth / connector / 402 insufficient_credits), hok, herr, hday:<date> (count only, no cap).
async function hermosoPost(env, text, image = "", video = "", fbType = "post") {
  RAW_H = null; let hSent = false, hResp = false;
  if (env.HERMOSO_ON !== "true" || !env.HERMOSO_KEY) return false;
  if (fbType === "story") return false;
  if (fbType === "reel" && !video) return false;
  if (await env.STATE.get("hskip")) return false;
  const base = "https://app.hermoso.ai/v1", page = env.HERMOSO_PAGE || "1376897938841799";
  const A = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const skip = (v, ttl) => env.STATE.put("hskip", String(v).slice(0, 120), { expirationTtl: Math.max(60, ttl) });
  const fbRes = (p) => (p?.results || []).find((x) => x.channel === "facebook") || null;
  let ok = false, why = "", pid = null;
  const errOf = async (r, d) => {
    const t = d?.error?.type || "", c = d?.error?.code || "";
    if (r.status === 429) await skip("429", parseInt(r.headers.get("retry-after") || "120") || 120);
    else if (r.status === 402 || t === "insufficient_credits") await skip("402 credits", 86400);
    else if (r.status === 401 || t === "connector_error" || t === "authentication_error") await skip("auth " + (d?.error?.connector || c || r.status), 3600);
    return `${r.status} ${t} ${c} ${String(d?.error?.message || JSON.stringify(d)).slice(0, 220)}`;
  };
  try {
    const body = { channels: ["facebook"], caption: text, targets: { pageId: page } };
    const media = video || image;
    if (media) {
      body.media = [];
      for (const one of video ? [video] : asList(image)) { // album = several images
        const u = await fetch(`${base}/media?url=${encodeURIComponent(one)}`, { method: "POST", headers: { ...A, "idempotency-key": crypto.randomUUID() }, signal: AbortSignal.timeout(90000) });
        const uj = await u.json().catch(() => ({}));
        if (!uj?.url) throw new Error("media " + (await errOf(u, uj)));
        body.media.push({ url: uj.url, type: video ? "video" : "image" });
      }
    }
    hSent = true;
    const r = await fetch(`${base}/posts`, { method: "POST", headers: { ...A, "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    hResp = true;
    const d = await r.json().catch(() => ({}));
    pid = d?.id || null;
    if (!r.ok || !pid) why = await errOf(r, d);
    else {
      let p = d, st = d.status;
      for (let i = 0; i < 6 && !["published", "partially_published", "failed", "indeterminate"].includes(st); i++) {
        await new Promise((res) => setTimeout(res, 5000));
        try { const q = await (await fetch(`${base}/posts/${pid}`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); if (q?.status) { p = q; st = q.status; } } catch {}
      }
      const fr = fbRes(p); RAW_H = p;
      if (fr && fr.ok === true) ok = true;
      else if (st === "published" && !fr) ok = true;
      else if (st === "failed" || (fr && fr.ok === false)) why = "failed " + String(fr?.error || p?.status_detail || "").slice(0, 250);
      else if (st === "indeterminate") { ok = true; why = "assumed (indeterminate)"; } // may have gone out: never risk a duplicate
      else { // still processing/scheduled: cancel if still scheduled, else assume it is going out
        const r3 = await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (r3 && r3.ok) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
      }
    }
  } catch (e) { why = why || String(e).slice(0, 300);
    // perfile/fix-wg-h (wg22-hermoso-F01): only a post-send timeout may have published
    // server-side (never risk a duplicate). A fetch throw raised before the request
    // could reach Hermoso (DNS/connect/TLS: TypeError "fetch failed") cannot have
    // published anything, so fail and let the next publisher in the chain try.
    if (hSent && !hResp && e && e.name === "TimeoutError") { ok = true; why = "assumed (POST sent, no answer): " + why; }
  }
  const dk = "hday:" + new Date().toISOString().slice(0, 10);
  // perfile/fix-wg-h (wg22-F01): corrupt hday: reads as 0, never re-written as "NaN".
  // perfile/fix-wg-h (wg22-F02): bookkeeping after a successful publish must never be
  // able to turn the success into a failure (a KV throw here used to escape and the
  // chain published the same post again). Guard each put, file idiom (cf. bufferPost's
  // own STATE.delete guard in the chain catch).
  if (pid) await env.STATE.put(dk, String((await dayCount(env, dk)) + 1), { expirationTtl: 172800 }).catch(() => {});
  if (!ok) await env.STATE.put("herr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, cls: classifyFbErr(why), text: text.slice(0, 80) }), { expirationTtl: 1209600 }).catch(() => {});
  else await env.STATE.put("hok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why, raw: JSON.stringify(RAW_H || null).slice(0, 900) }), { expirationTtl: 1209600 }).catch(() => {});
  return ok ? { ok: true, as: video && fbType === "reel" ? "post" : fbType } : false;
}

// ===== live health of every publisher (read-only; used by GET /health -> kahwa-watchdog) =====
async function pubHealth(env) {
  const T = (ms) => AbortSignal.timeout(ms), out = {};
  const zid = env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a";
  try { if (env.ZERNIO_KEY) { // live Meta token probe (does not disconnect anything)
    const r = await fetch(`https://zernio.com/api/v1/accounts/${zid}/health`, { signal: T(15000), headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } });
    const j = await r.json().catch(() => null);
    out.zernioHealth = { http: r.status, status: j?.status, tokenValid: j?.tokenStatus?.valid, needsRefresh: j?.tokenStatus?.needsRefresh, expiresIn: j?.tokenStatus?.expiresIn, canPost: j?.permissions?.canPost, missing: j?.permissions?.missingRequired, issues: (j?.issues || []).slice(0, 4).map((x) => String(x).slice(0, 200)), cls: classifyFbErr((j?.issues || []).join(" ")) };
  } else out.zernioHealth = { err: "no key" }; } catch (e) { out.zernioHealth = { err: String(e).slice(0, 200) }; }
  try { if (env.SHAPELESS_KEY) {
    const r = await fetch("https://shapelessai.com/api/connections", { signal: T(15000), headers: { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "user-agent": "kahwa-goalbot" } });
    const j = await r.json().catch(() => null);
    const c = (j?.connections || []).find((x) => x.id === (env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8"));
    const rc = (Array.isArray(j?.reconnect) ? j.reconnect : []).some((x) => x?.id === c?.id || x?.platform === "facebook_page");
    const notConn = (j?.connect || []).some((x) => x?.platform === "facebook_page");
    out.shapeless = { http: r.status, conn: c ? { status: c.status, handle: c.handle } : null, reconnect: rc || notConn || (c && c.status !== "active"), err: r.ok ? null : JSON.stringify(j).slice(0, 150) };
  } else out.shapeless = { err: "no key" }; } catch (e) { out.shapeless = { err: String(e).slice(0, 200) }; }
  try { if (env.HERMOSO_KEY) {
    const H = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "user-agent": "kahwa-goalbot" };
    const r = await fetch("https://app.hermoso.ai/v1/channels", { signal: T(15000), headers: H });
    const j = await r.json().catch(() => null);
    const f = (j?.data || []).find((x) => x.id === "facebook");
    out.hermoso = { http: r.status, fb: f ? { connected: f.connected, needs_reconnect: f.needs_reconnect, account: f.account } : null, err: r.ok ? null : JSON.stringify(j).slice(0, 150) };
    if (f?.connected) { // live Meta read through Hermoso's token (read budget, no credits)
      const p = await fetch("https://app.hermoso.ai/v1/tools/list_meta_pages", { method: "POST", signal: T(20000), headers: { ...H, "content-type": "application/json" }, body: "{}" });
      const pj = await p.json().catch(() => null);
      const pages = pj?.data?.pages || [];
      out.hermoso.page = { http: p.status, found: pages.some((x) => x.id === (env.HERMOSO_PAGE || "1376897938841799")), err: p.ok ? null : String(pj?.error?.message || JSON.stringify(pj)).slice(0, 200) };
      out.hermoso.cls = p.ok ? "" : classifyFbErr(out.hermoso.page.err);
    }
  } else out.hermoso = { err: "no key" }; } catch (e) { out.hermoso = { err: String(e).slice(0, 200) }; }
  return out;
}

const COOLING = new Set();
async function coolMark(env, name, why) { // 429 / rate limit -> cool 1 h, doubled per repeat (max 6 h); cleared on the next success
  if (!/\b429\b|rate.?limit|too many requests/i.test(String(why || ""))) return;
  try { const n = Math.min(6, (+(await env.STATE.get("cooln:" + name)) || 0) + 1); COOLING.add(name);
    await env.STATE.put("cool:" + name, String(why).slice(0, 120), { expirationTtl: 3600 * Math.min(6, 2 ** (n - 1)) });
    await env.STATE.put("cooln:" + name, String(n), { expirationTtl: 86400 }); } catch {}
}
async function bufferPost0(env, text, image = "", video = "", fbType = "post") {
  if (env.BUFFER_ON !== "true" || !env.BUFFER_KEY) return false;
  if (await env.STATE.get("bskip")) return false; // Buffer/Facebook daily limit hit today -> straight to Make until 00:00 UTC
  const day = "bday:" + new Date().toISOString().slice(0, 10);
  // perfile/fix-wg-h (wg22-F01 + wg23-F01): corrupt bday: reads as 0, so the cap keeps
  // guarding instead of failing open; a non-numeric BUFFER_DAILY falls back to 230.
  // The write at the tail (String(n + 1)) can no longer write "NaN": n is finite here.
  const n = await dayCount(env, day);
  const _cap = parseInt(env.BUFFER_DAILY || "230", 10);
  if (n >= (Number.isFinite(_cap) && _cap > 0 ? _cap : 230)) return false; // free API: 250 req/24h
  const assets = video ? [{ video: { url: video } }] : asList(image).map((u) => ({ image: { url: u } })); // album = several images
  const query = `mutation P($i: CreatePostInput!) { createPost(input: $i) { ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }`;
  const input = { text, channelId: env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0", schedulingType: "automatic", mode: "shareNow", metadata: { facebook: { type: fbType } }, assets };
  let ok = false, why = "", bResp = false, unknown = false; // unknown: createPost threw with no
  // response AND the lookup also failed — the outcome cannot be confirmed (wg23-F02).
  try {
    const r = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(40000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query, variables: { i: input } }) });
    bResp = true;
    const d = await r.json().catch(() => null);
    const post = d?.data?.createPost?.post;
    ok = !!post && post.status !== "error";
    if (!ok) why = `${r.status} ${JSON.stringify(d?.errors || d?.data?.createPost || d).slice(0, 300)}`;
    if (!ok) await coolMark(env, "buffer", why);
    if (ok && post.id && post.status !== "sent") { // user rule 2026-10-27: any Buffer refusal -> Make. Re-check once: Facebook-side refusals show up as status error a few seconds later
      await new Promise((res) => setTimeout(res, 6000));
      try {
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: `query { post(input:{id:${JSON.stringify(post.id)}}) { status error { message } } }` }) });
        const p2 = (await r2.json().catch(() => null))?.data?.post;
        if (p2 && /error|fail/i.test(p2.status || "")) { ok = false; why = "async " + JSON.stringify(p2.error || p2).slice(0, 300); }
      } catch {}
    }
  } catch (e) { why = String(e).slice(0, 300);
    if (!bResp) { // createPost sent, no answer: look it up (it may be out already)
      try {
        const q = `query { posts(first: 8, input:{organizationId:"6adf23d9fdbdc81be0f3a049", filter:{channelIds:[${JSON.stringify(input.channelId)}]}, sort:[{field: dueAt, direction: desc}]}) { edges { node { id status text createdAt } } } }`;
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(12000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: q }) });
        const E = (await r2.json())?.data?.posts?.edges;
        if (!E) throw new Error("no list");
        const hit = E.map((x) => x.node).find((p) => String(p.text || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || 0) < 900e3);
        if (hit && !/error|fail/i.test(hit.status || "")) { ok = true; why = "found after timeout " + hit.status; }
      } catch { unknown = true; ok = true; why = "unknown (no response, lookup failed): " + why; }
    }
  }
  if (!ok && /maximum number of posts/i.test(why)) { // skip Buffer until next 00:00 UTC
    const nx = new Date(); nx.setUTCHours(24, 0, 0, 0);
    const exp = Math.floor(nx.getTime() / 1000);
    await env.STATE.put("bskip", why.slice(0, 200), exp - Date.now() / 1000 > 70 ? { expiration: exp } : { expirationTtl: 70 });
  }
  // perfile/fix-wg-h (wg23-F02): an unconfirmed outcome is NOT a success — it writes
  // berr (with unknown:true) instead of stamping bok, so /health and the watchdog read
  // Buffer as failed, not healthy. The return still carries ok:true so the chain
  // breaks and no blind duplicate goes out (the post may have published server-side);
  // the unknown flag marks it for any caller that inspects the result. The bday:
  // counter still increments: the post may be out, so counting it protects the quota.
  // Tail puts are guarded like hermosoPost's (wg22-F02 shape): a KV throw after a
  // successful publish must never escape and re-enter the chain as a duplicate.
  await env.STATE.put(day, String(n + 1), { expirationTtl: 172800 }).catch(() => {});
  if (unknown) await env.STATE.put("berr", JSON.stringify({ t: new Date().toISOString(), why, text: text.slice(0, 80), unknown: true }), { expirationTtl: 1209600 }).catch(() => {});
  else if (!ok) await env.STATE.put("berr", JSON.stringify({ t: new Date().toISOString(), why, text: text.slice(0, 80) }), { expirationTtl: 1209600 }).catch(() => {});
  else await env.STATE.put("bok", new Date().toISOString(), { expirationTtl: 1209600 }).catch(() => {});
  return unknown ? { ok: true, unknown: true } : ok;
}
// ===== Extras via ESPN public API + Arabic Wikipedia: fixtures, lineups, standings, top scorers, on this day =====
Object.assign(TEAMS, { "Angers": "أنجيه", "Le Mans": "لومان", "Troyes": "تروا", "Lorient": "لوريان", "Lille": "ليل", "Toulouse": "تولوز", "Strasbourg": "ستراسبورغ", "Lens": "لانس", "Nantes": "نانت", "Brest": "بريست", "Metz": "ميتز", "Nice": "نيس", "Lyon": "ليون", "AS Monaco": "موناكو", "Stade Rennais": "رين", "AJ Auxerre": "أوكسير", "Le Havre AC": "لوهافر", "TSG Hoffenheim": "هوفنهايم", "SC Freiburg": "فرايبورغ", "AFC Bournemouth": "بورنموث", "Internazionale": "إنتر ميلان", "Brighton & Hove Albion": "برايتون" });
const ESPN_LG = [
  { k: "alg", ar: "الرابطة المحترفة الأولى", src: "tsdb", dom: 1 }, { k: "caf.champions", ar: "دوري أبطال إفريقيا" }, { k: "caf.confed", ar: "كأس الكونفدرالية الإفريقية" }, { k: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا" }, // owner 2026-11-14: lineups for the detailed AFCON-qualifier matches (Algeria-Togo etc.)
  { k: "eng.1", ar: "الدوري الإنجليزي", dom: 1 }, { k: "esp.1", ar: "الدوري الإسباني", dom: 1 }, { k: "ita.1", ar: "الدوري الإيطالي", dom: 1 },
  { k: "ger.1", ar: "الدوري الألماني", dom: 1 }, { k: "fra.1", ar: "الدوري الفرنسي", dom: 1 },
  { k: "uefa.champions", ar: "دوري أبطال أوروبا" }, { k: "uefa.europa", ar: "الدوري الأوروبي" },
];
const DAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MON_DZ = ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const MON_WIKI = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const hhmm = (iso, off) => { const d = new Date(Date.parse(iso) + off * 3600000); return d.toISOString().slice(11, 16); };
const times3 = (iso) => `🕘 الجزائر ${hhmm(iso, 1)} | غرينتش ${hhmm(iso, 0)} | السعودية ${hhmm(iso, 3)}`;
const koDtLine = (d = new Date()) => { const al = new Date(d.getTime() + 3600000); return `${DAYS_AR[al.getUTCDay()]} ${al.getUTCDate()} ${MON_DZ[al.getUTCMonth()]} ${al.getUTCFullYear()}`; };
const popular = (n) => bigTeam(n) || isPopTeam(n); // audit 2026-10-28: was substring list ("atletico" -> Atlético Pinatarense/Tordesillas, "roma" -> Romania, "inter" -> Inter Miami, "paris" -> Paris FC)
const goalsAr = (n) => n === 1 ? "هدف" : n === 2 ? "هدفان" : n <= 10 ? `${n} أهداف` : `${n} هدفًا`;
const TAIL = "#كرة_القدم #كورة #Football #Kahwa_sports"; // legacy tail; tagify() rewrites it to the standard set
// Hashtag rule v2 (user approved 2026-10-28) = tgChoose() in the HASHTAG METHOD v2 block below. The STD_TAGS line is the OLD rule
// (2026-10-27), used only when env TAGS_V2=false.
const STD_TAGS = ["#كرة_القدم", "#football", "#رياضة", "#sport"], BRAND_TAG = "#مع_قهوة_سبور";
const GENERIC_TAGS = new Set(["#كرة_القدم", "#كورة", "#football", "#رياضة", "#sport", "#kahwa_sports", "#kahwasports", "#مع_قهوة_سبور", "#قهوة_سبور"]);
// ===== REACH GUARD (reach audit 2026-10-28) =====
// Meta Content Distribution Guidelines: posts that EXPLICITLY ask for comments/reactions/votes/shares/tags are demoted
// (transparency.meta.com/features/approach-to-ranking/content-distribution-guidelines/engagement-bait). User rule 2026-10-28: no engagement bait.
// Meta for Creators 2025-07-14: captions with no links perform best (+ Page link-post limit 2/month, facebook.com/help/1929252614431792).
// reachClean(text): drops bait sentences (genuine questions kept) + bare URLs; idempotent; never throws. Switch: REACH_GUARD=false.
let REACH_ON = true; // set per invocation by wrapState(env) from REACH_GUARD
const RG_BAIT = new RegExp([
  "(?:اكتب|اكتبي|اكتبوا|اكتبوه|اكتبوها|ضع|ضعوا|اترك|اتركوا|شارك|شاركنا|شاركونا|شاركوا|قل|قولوا)\\s*(?:لنا\\s*)?(?:\\S+\\s+){0,3}?(?:في|ب|بـ|ف)\\s*(?:ال)?تعليق(?:ات)?",
  "(?:في|ب|بـ)\\s*التعليقات\\s*(?:👇|[.!؟،]|$)",
  "علّ?قوا\\s*(?:ب|👇)|علّ?ق\\s+(?:بكلمة|بـ|برقم|بإيموجي)",
  "(?:صوّ?ت|صوّ?توا|صوتي)\\s*(?:بتفاعل|بالتفاعل|بال?لايك|بالقلب|بالريأكت)",
  "(?:تفاعل|تفاعلوا)\\s*(?:ب|بـ)\\s*(?:👍|❤️|😮|😂|😢|😡|لايك|قلب)",
  "(?:👍|❤️|❤|😮|😂|😢|😡|🔥)\\s*(?:=|ل|لـ|إذا|اذا)\\s*\\S+(?:\\s+(?:👍|❤️|❤|😮|😂|😢|😡|🔥)\\s*(?:=|ل|لـ)?\\s*\\S+)+",
  "(?:اكتب|اكتبوا|اكتبي)\\s+(?:توقع|رأي|اختيار|تشكيل|إجابت|اجابت)\\S*(?:\\s+\\S+){0,6}?\\s*👇",
  "^\\s*(?:(?:👍|❤️|❤|😮|😂|😢|😡)\\s*[\\u0600-\\u06FF]+\\s*){2,}$",
  "(?:اعمل|اعملوا|ضع|ضعوا|اضغط|اضغطوا|دوس)\\s*(?:على\\s*)?(?:لايك|إعجاب|اعجاب|القلب|like)",
  "(?:شارك|شاركوا|انشر|انشروا)\\s*(?:ال)?(?:منشور|فيديو|بوست|الصورة|هذا)(?:\\s+\\S+){0,3}",
  "(?:منشن|تاق|تاغ|اعمل\\s+تاق|اذكر|اذكروا)\\s*(?:ل|لـ)?\\s*(?:صاحبك|صديقك|أصدقائك|اصدقائك|صحابك|خويك)",
  "\\b(?:tag|mention)\\s+a\\s+friend\\b|\\blike\\s+(?:if|for)\\b|\\bshare\\s+if\\b|\\bcomment\\s+(?:below|yes|with)\\b|\\btype\\s+yes\\b",
].map((p) => `(?:${p})`).join("|"), "iu");
const RG_BAIT_G = new RegExp(RG_BAIT.source, "giu");
const RG_URL = /(?:https?:\/\/|www\.)\S+/giu;
function hasBait(t) { return !!t && RG_BAIT.test(String(t)); }
function rgLine(line) {
  if (!RG_BAIT.test(line)) return line;
  const keep = [];
  for (const s of line.match(/[^.!؟?،\n]*[.!؟?،]?/gu) || []) {
    if (!s.trim()) continue;
    if (!RG_BAIT.test(s)) keep.push(s);
    else if (s.length > 90) keep.push(s.replace(RG_BAIT_G, ""));
  }
  return keep.join("").replace(/^[\s،,\-—|•]+|[\s،,\-—|•]+$/gu, "").replace(/\s{2,}/g, " ").trim();
}
function reachClean(text, env) {
  if (!text || (env && env.REACH_GUARD === "false")) return text;
  try {
    const out = [];
    for (const l of String(text).split("\n")) {
      let n = rgLine(l);
      if (RG_URL.test(n)) { RG_URL.lastIndex = 0; const n2 = n.replace(RG_URL, "").replace(/[\s:—\-–|•(]+$/u, ""); n = /[\u0600-\u06FF\w#]/u.test(n2) ? n2 : ""; if (!n) continue; }
      RG_URL.lastIndex = 0;
      if (n.trim() || !l.trim()) out.push(n);
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  } catch { return text; }
}
// ===== /REACH GUARD =====
// ===== HASHTAG METHOD v2 (user approved 2026-10-28; research work/hashtag-research-2026-10-28/) =====
// JS port of work/hashtag-research-2026-10-28/lib/kahwa_tags.py (parity fixtures: test_tags.mjs). 2-4 specific tags:
// competition/event/label (Arabic) -> official Latin tag (allowlist only, posts only) -> team/player -> #مع_قهوة_سبور last.
// #كرة_القدم/#football only as an alternating filler when < 2 specific tags. #رياضة #sport retired. Reels <= 3, stories 0.
// One spelling per key (tgNorm unifies Arabic orthographic variants). Never the identical set twice in a row (per isolate).
// Dictionary = DATA: KV tags:dict (written only by POST /tags from the GitHub updater, validated here again; tags:lkg kept),
// loaded at most every 10 min per isolate (tagsLoad); invalid/missing -> embedded TAGS_SEED. Switch: TAGS_V2=false -> old rule.
const TG_SCHEMA = "kahwa-tags/1", TG_BRAND = "#مع_قهوة_سبور";
const TG_CAPS = { post: 4, reel: 3, story: 0 };
const TG_GENERIC = ["#كرة_القدم", "#football"];
const TG_LATIN_ALLOW = ["#UCL", "#UWCL", "#CarabaoCup", "#LALIGAEASPORTS", "#TotalEnergiesCAFCL", "#TotalEnergiesCAFCC", "#ballondor", "#football"]; // code change only
const TG_LATIN_L = new Set(TG_LATIN_ALLOW.map((t) => t.toLowerCase()));
const TG_DROP = ["#رياضة", "#sport", "#كورة", "#قهوة_سبور", "#نشرة_قهوة_سبور", "#Kahwa_sports", "#kahwasports", "#التشكيلة_الرسمية", "#Football", "#كرة", "#الكرة"];
const TG_BANNED = /إسرائيل|اسرائيل|اسراييل|إسراييل|الإمارات|الامارات|إماراتي|اماراتي|روشن|السعودي_?للمحترفين|explore|fyp|viral|trending|like4like|likeforlike|followme|tagsforlikes|reels|fbreels|foryou/i;
const TG_EVENT_WORDS = ["قرعة", "نهائي", "نصف_نهائي", "السوبر", "الكلاسيكو", "ديربي", "القمة", "حفل", "الميركاتو"];
const TG_TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const TG_NONWORD = /[^0-9A-Za-z\u0621-\u064A\u0660-\u0669]+/g;
const TG_MAP = { "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي" };
const TAGS_SEED = {"schema":"kahwa-tags/1","version":1,"updated":"2026-10-28T10:30:00Z","source":"seed (research 2026-10-28)","brand":"#مع_قهوة_سبور","caps":{"post":4,"reel":3,"story":0},"generic":["#كرة_القدم","#football"],"drop":["#رياضة","#sport","#كورة","#قهوة_سبور","#نشرة_قهوة_سبور","#Kahwa_sports","#kahwasports","#التشكيلة_الرسمية","#Football","#كرة","#الكرة"],"comps":{"ucl":{"tag":"#دوري_أبطال_أوروبا","names":["دوري أبطال أوروبا"],"official":"#UCL"},"uwcl":{"tag":"#دوري_أبطال_أوروبا_للسيدات","names":["دوري أبطال أوروبا للسيدات"],"official":"#UWCL"},"uel":{"tag":"#الدوري_الأوروبي","names":["الدوري الأوروبي"]},"uecl":{"tag":"#دوري_المؤتمر_الأوروبي","names":["دوري المؤتمر الأوروبي"]},"epl":{"tag":"#الدوري_الإنجليزي_الممتاز","names":["الدوري الإنجليزي الممتاز","الدوري الإنجليزي","البريميرليغ"]},"carabao":{"tag":"#كأس_الرابطة_الإنجليزية","names":["كأس الرابطة الإنجليزية","كأس كاراباو"],"official":"#CarabaoCup"},"fa_cup":{"tag":"#كأس_الاتحاد_الإنجليزي","names":["كأس الاتحاد الإنجليزي"]},"laliga":{"tag":"#الدوري_الإسباني","names":["الدوري الإسباني","الليغا","الليجا"],"official":"#LALIGAEASPORTS"},"copa_del_rey":{"tag":"#كأس_ملك_إسبانيا","names":["كأس ملك إسبانيا"]},"serie_a":{"tag":"#الدوري_الإيطالي","names":["الدوري الإيطالي"]},"coppa":{"tag":"#كأس_إيطاليا","names":["كأس إيطاليا"]},"bundesliga":{"tag":"#الدوري_الألماني","names":["الدوري الألماني","البوندسليغا"]},"dfb":{"tag":"#كأس_ألمانيا","names":["كأس ألمانيا"]},"ligue1":{"tag":"#الدوري_الفرنسي","names":["الدوري الفرنسي"]},"cdf":{"tag":"#كأس_فرنسا","names":["كأس فرنسا"]},"caf_cl":{"tag":"#دوري_أبطال_أفريقيا","names":["دوري أبطال أفريقيا"],"official":"#TotalEnergiesCAFCL"},"caf_cc":{"tag":"#كأس_الكونفدرالية_الأفريقية","names":["كأس الكونفدرالية الأفريقية","كأس الكونفدرالية","الكونفدرالية الأفريقية","كأس الكونفيدرالية"],"official":"#TotalEnergiesCAFCC"},"afcon":{"tag":"#كأس_أمم_أفريقيا","names":["كأس أمم أفريقيا"]},"afcon_q":{"tag":"#تصفيات_كأس_أمم_أفريقيا","names":["تصفيات كأس أمم أفريقيا"]},"wc":{"tag":"#كأس_العالم","names":["كأس العالم"]},"wc_q":{"tag":"#تصفيات_كأس_العالم","names":["تصفيات كأس العالم"]},"club_wc":{"tag":"#كأس_العالم_للأندية","names":["كأس العالم للأندية"]},"asian_cup":{"tag":"#كأس_آسيا","names":["كأس آسيا"]},"acl":{"tag":"#دوري_أبطال_آسيا","names":["دوري أبطال آسيا","دوري أبطال آسيا للنخبة"]},"arab_cup":{"tag":"#كأس_العرب","names":["كأس العرب"]},"nations_league":{"tag":"#دوري_الأمم_الأوروبية","names":["دوري الأمم الأوروبية"]},"algeria_l1":{"tag":"#الرابطة_المحترفة_الأولى","names":["الرابطة المحترفة الأولى","الدوري الجزائري"]},"algeria_cup":{"tag":"#كأس_الجزائر","names":["كأس الجزائر"]},"egypt_league":{"tag":"#الدوري_المصري","names":["الدوري المصري"]},"saudi_league":{"tag":"#الدوري_السعودي","names":["الدوري السعودي"]},"morocco_league":{"tag":"#الدوري_المغربي","names":["الدوري المغربي","البطولة الاحترافية"]},"tunisia_league":{"tag":"#الدوري_التونسي","names":["الدوري التونسي"]},"ballon_dor":{"tag":"#الكرة_الذهبية","names":["الكرة الذهبية","جائزة الكرة الذهبية"],"official":"#ballondor"}},"entities":{"#ريال_مدريد":{"type":"club","names":["ريال مدريد"]},"#برشلونة":{"type":"club","names":["برشلونة"],"detect":true},"#أتلتيكو_مدريد":{"type":"club","names":["أتلتيكو مدريد"]},"#مانشستر_سيتي":{"type":"club","names":["مانشستر سيتي"]},"#مانشستر_يونايتد":{"type":"club","names":["مانشستر يونايتد"]},"#ليفربول":{"type":"club","names":["ليفربول"],"detect":true},"#أرسنال":{"type":"club","names":["أرسنال"],"detect":true},"#تشيلسي":{"type":"club","names":["تشيلسي"],"detect":true},"#توتنهام":{"type":"club","names":["توتنهام"],"detect":true},"#نيوكاسل_يونايتد":{"type":"club","names":["نيوكاسل يونايتد"]},"#أستون_فيلا":{"type":"club","names":["أستون فيلا"]},"#بايرن_ميونخ":{"type":"club","names":["بايرن ميونخ"]},"#بوروسيا_دورتموند":{"type":"club","names":["بوروسيا دورتموند","دورتموند"],"detect":true},"#باير_ليفركوزن":{"type":"club","names":["باير ليفركوزن","ليفركوزن"],"detect":true},"#باريس_سان_جيرمان":{"type":"club","names":["باريس سان جيرمان"]},"#مارسيليا":{"type":"club","names":["مارسيليا"],"detect":true},"#موناكو":{"type":"club","names":["موناكو"],"detect":true},"#ليون":{"type":"club","names":["ليون"],"detect":false},"#يوفنتوس":{"type":"club","names":["يوفنتوس"],"detect":true},"#إنتر_ميلان":{"type":"club","names":["إنتر ميلان"]},"#ميلان":{"type":"club","names":["ميلان"],"detect":true},"#نابولي":{"type":"club","names":["نابولي"],"detect":true},"#روما":{"type":"club","names":["روما"],"detect":false},"#أتالانتا":{"type":"club","names":["أتالانتا"],"detect":true},"#بنفيكا":{"type":"club","names":["بنفيكا"],"detect":true},"#بورتو":{"type":"club","names":["بورتو"],"detect":true},"#سبورتينغ_لشبونة":{"type":"club","names":["سبورتينغ لشبونة"]},"#غلطة_سراي":{"type":"club","names":["غلطة سراي"]},"#فنربخشة":{"type":"club","names":["فنربخشة"],"detect":true},"#الأهلي":{"type":"club","names":["الأهلي","الأهلي المصري"],"detect":false},"#الزمالك":{"type":"club","names":["الزمالك"],"detect":true},"#بيراميدز":{"type":"club","names":["بيراميدز"],"detect":true},"#الترجي":{"type":"club","names":["الترجي","الترجي التونسي"],"detect":true},"#النادي_الصفاقسي":{"type":"club","names":["النادي الصفاقسي"]},"#النادي_الإفريقي":{"type":"club","names":["النادي الإفريقي"]},"#الوداد":{"type":"club","names":["الوداد","الوداد الرياضي"],"detect":false},"#الرجاء":{"type":"club","names":["الرجاء","الرجاء الرياضي"],"detect":false},"#الجيش_الملكي":{"type":"club","names":["الجيش الملكي"]},"#نهضة_بركان":{"type":"club","names":["نهضة بركان"]},"#مولودية_الجزائر":{"type":"club","names":["مولودية الجزائر"]},"#شباب_بلوزداد":{"type":"club","names":["شباب بلوزداد"]},"#اتحاد_العاصمة":{"type":"club","names":["اتحاد العاصمة"]},"#شبيبة_القبائل":{"type":"club","names":["شبيبة القبائل"]},"#وفاق_سطيف":{"type":"club","names":["وفاق سطيف"]},"#ماميلودي_صنداونز":{"type":"club","names":["ماميلودي صنداونز"]},"#الهلال":{"type":"club","names":["الهلال","الهلال السعودي"],"detect":false},"#النصر":{"type":"club","names":["النصر","النصر السعودي"],"detect":false},"#الاتحاد":{"type":"club","names":["الاتحاد","الاتحاد السعودي"],"detect":false},"#المنتخب_الجزائري":{"type":"nat","names":["المنتخب الجزائري","منتخب الجزائر","الخضر"],"detect":true},"#المنتخب_المغربي":{"type":"nat","names":["المنتخب المغربي","منتخب المغرب","أسود الأطلس"]},"#منتخب_مصر":{"type":"nat","names":["منتخب مصر","المنتخب المصري","الفراعنة"],"detect":true},"#المنتخب_التونسي":{"type":"nat","names":["المنتخب التونسي","منتخب تونس","نسور قرطاج"]},"#المنتخب_السعودي":{"type":"nat","names":["المنتخب السعودي","منتخب السعودية","الأخضر السعودي"]},"#منتخب_قطر":{"type":"nat","names":["منتخب قطر","المنتخب القطري"]},"#منتخب_العراق":{"type":"nat","names":["منتخب العراق","المنتخب العراقي"]},"#منتخب_الأردن":{"type":"nat","names":["منتخب الأردن","المنتخب الأردني","النشامى"],"detect":true},"#منتخب_السنغال":{"type":"nat","names":["منتخب السنغال"]},"#منتخب_فرنسا":{"type":"nat","names":["منتخب فرنسا"]},"#منتخب_إسبانيا":{"type":"nat","names":["منتخب إسبانيا"]},"#منتخب_الأرجنتين":{"type":"nat","names":["منتخب الأرجنتين"]},"#منتخب_البرازيل":{"type":"nat","names":["منتخب البرازيل"]},"#منتخب_البرتغال":{"type":"nat","names":["منتخب البرتغال"]},"#منتخب_ألمانيا":{"type":"nat","names":["منتخب ألمانيا"]},"#منتخب_إنجلترا":{"type":"nat","names":["منتخب إنجلترا"]},"#محمد_صلاح":{"type":"player","names":["محمد صلاح"]},"#مبابي":{"type":"player","names":["كيليان مبابي","مبابي"]},"#هاري_كين":{"type":"player","names":["هاري كين"]},"#لامين_يامال":{"type":"player","names":["لامين يامال"]},"#ميسي":{"type":"player","names":["ليونيل ميسي","ميسي"]},"#كريستيانو_رونالدو":{"type":"player","names":["كريستيانو رونالدو","رونالدو"]},"#رياض_محرز":{"type":"player","names":["رياض محرز","محرز"]},"#ديمبيلي":{"type":"player","names":["عثمان ديمبيلي","ديمبيلي"]},"#هالاند":{"type":"player","names":["إيرلينغ هالاند","هالاند"]},"#فينيسيوس":{"type":"player","names":["فينيسيوس جونيور","فينيسيوس"]},"#أشرف_حكيمي":{"type":"player","names":["أشرف حكيمي","حكيمي"]},"#بنزيما":{"type":"player","names":["كريم بنزيما","بنزيما"]},"#جود_بيلينغهام":{"type":"player","names":["جود بيلينغهام","بيلينغهام"]},"#رافينيا":{"type":"player","names":["رافينيا"]},"#عمر_مرموش":{"type":"player","names":["عمر مرموش","مرموش"]},"#ياسين_بونو":{"type":"player","names":["ياسين بونو","بونو"]},"#الكلاسيكو":{"type":"event","names":["الكلاسيكو"],"detect":true},"#ديربي_مدريد":{"type":"event","names":["ديربي مدريد"],"detect":true},"#ديربي_مانشستر":{"type":"event","names":["ديربي مانشستر"],"detect":true},"#القمة":{"type":"event","names":["قمة الأهلي والزمالك"],"detect":false},"#ديربي_العاصمة":{"type":"event","names":["ديربي العاصمة"],"detect":true},"#الميركاتو":{"type":"event","names":["الميركاتو"],"detect":true},"#في_مثل_هذا_اليوم":{"type":"label","names":["في مثل هذا اليوم"]},"#مباريات_اليوم":{"type":"label","names":["مباريات اليوم"]},"#نتائج_الأمس":{"type":"label","names":["نتائج الأمس"]},"#نتائج_الليلة":{"type":"label","names":["نتائج الليلة"]},"#أخبار_الكرة":{"type":"label","names":["أخبار الكرة"]},"#ترتيب_الدوري":{"type":"label","names":["ترتيب الدوري"]},"#ترتيب_الهدافين":{"type":"label","names":["ترتيب الهدافين"]},"#قرعة":{"type":"label","names":["قرعة"]},"#أبطال_الأسبوع":{"type":"label","names":["أبطال الأسبوع"]}},"events":[],"hot":{}};
let TAGS_DIC = TAGS_SEED, TAGS_AT = 0, TAGS_SRC = "seed", TAGS_LAST = null, TAGS_LAST_BODY = "", TAGS_V2_ON = true;
function tgNorm(s) {
  s = String(s == null ? "" : s).replace(/#/g, " ").replace(TG_TASHKEEL, "").replace(/[أإآٱةىؤئ]/g, (c) => TG_MAP[c]);
  return s.replace(TG_NONWORD, "_").replace(/^_+|_+$/g, "").toLowerCase();
}
const tgIsLatin = (t) => /[A-Za-z]/.test(t || "");
const tgLatinOk = (t) => TG_LATIN_L.has(String(t || "").toLowerCase());
function tgH2(s) { let n = 0; for (const ch of String(s)) n += ch.codePointAt(0); return n % 2; }
function tgIso(ms) { return new Date(ms == null ? Date.now() : ms).toISOString().replace(/\.\d{3}Z$/, "Z"); }
function tgIndex(dic, nowMs) {
  const now = tgIso(nowMs), idx = new Map(), official = {}, names = [], hot = dic.hot || {};
  const add = (tag, cls, nms, det) => { const k = tgNorm(tag); if (!idx.has(k)) idx.set(k, [tag, cls]); for (const n of nms || []) { const kn = tgNorm(n); if (!idx.has(kn)) idx.set(kn, [tag, cls]); if (det(n)) names.push([kn, tag, cls]); } };
  for (const c of Object.values(dic.comps && typeof dic.comps === "object" ? dic.comps : {})) { if (!c || typeof c !== "object") continue; add(c.tag, "comp", Array.isArray(c.names) ? c.names : [], () => true); if (c.official && tgLatinOk(c.official)) official[c.tag] = c.official; }
  for (const [tag, e] of Object.entries(dic.entities && typeof dic.entities === "object" ? dic.entities : {})) {
    if (!e || typeof e !== "object") continue;
    const typ = e.type || "club", cls = typ === "label" ? "label" : typ === "event" ? "event" : typ;
    add(tag, cls, Array.isArray(e.names) ? e.names : [], (n) => { if (e.detect === false) return false; if (typ === "player" || typ === "auto") return ((hot[tag] || {}).until || "") > now; if (typ === "label") return false; return !!e.detect || tgNorm(n).split("_").length >= 2; });
  }
  for (const ev of Array.isArray(dic.events) ? dic.events : []) { if (!ev || typeof ev !== "object") continue; if ((ev.until || "") > now) add(ev.tag, "event", Array.isArray(ev.names) ? ev.names : [], () => true); }
  names.sort((a, b) => b[0].length - a[0].length);
  return { idx, official, names };
}
function tgEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function tgDetect(body, names) {
  const nb = "_" + tgNorm(body) + "_", taken = [], hits = [];
  for (const [key, tag, cls] of names) {
    const alts = [key]; if (key.startsWith("ال")) alts.push("لل" + key.slice(2)); else alts.push("ال" + key);
    for (const k of alts) for (const m of nb.matchAll(new RegExp("(?<=_)(?:[وف]?[بلك]?)" + tgEsc(k) + "(?=_)", "g"))) {
      const a = m.index, b = m.index + m[0].length;
      if (taken.some(([x, y]) => a < y && x < b)) continue;
      taken.push([a, b]); hits.push([a, tag, cls]);
    }
  }
  hits.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0));
  const out = []; for (const [, tag, cls] of hits) if (!out.some((o) => o[0] === tag)) out.push([tag, cls]);
  return out;
}
function tgSplit(message) {
  const lines = String(message || "").replace(/\s+$/, "").split("\n"), tags = [];
  while (lines.length) { const l = lines[lines.length - 1].trim(); if (l === "") { lines.pop(); continue; } if (/^(?:#[^\s#]+\s*)+$/u.test(l)) { tags.unshift(...l.split(/\s+/)); lines.pop(); continue; } break; }
  return [lines.join("\n").replace(/\s+$/, ""), tags];
}
const TG_A = ["label", "event", "comp"], TG_C = ["club", "nat", "player", "auto"];
function tgChoose(body, tags, kind = "post", dic = TAGS_DIC || tgMinimal(), last = null, nowMs) {
  const caps = { ...TG_CAPS }; for (const [k, v] of Object.entries(dic.caps || {})) if (k in TG_CAPS) caps[k] = Math.min(v, TG_CAPS[k]);
  const cap = kind in caps ? caps[kind] : caps.post; if (cap <= 0) return [];
  const { idx, official, names } = tgIndex(dic, nowMs);
  const drop = new Set([...TG_DROP, ...(Array.isArray(dic.drop) ? dic.drop : [])].map(tgNorm)); drop.add(tgNorm(TG_BRAND));
  let generic = (Array.isArray(dic.generic) ? dic.generic : TG_GENERIC).filter((g) => TG_GENERIC.includes(g)); if (!generic.length) generic = [...TG_GENERIC];
  const genKeys = new Set(TG_GENERIC.map(tgNorm)), spec = [], seen = new Set();
  for (let t of tags || []) {
    t = String(t).trim().replace(/_+$/, ""); if (t.length < 2 || !t.startsWith("#")) continue;
    const k = tgNorm(t); if (!k || drop.has(k) || genKeys.has(k) || TG_BANNED.test(tgNorm(t)) || tgIsLatin(t)) continue;
    if (!tgTagOk(t)) continue; // malformed explicit tag (e.g. embedded "#") never reaches published output (wg26-F05)
    const [tag, cls] = idx.get(k) || [t, "other"]; if (seen.has(tgNorm(tag))) continue;
    seen.add(tgNorm(tag)); spec.push([tag, cls]);
  }
  if (spec.length < 2) for (const [tag, cls] of tgDetect(body, names)) if (!seen.has(tgNorm(tag))) { seen.add(tgNorm(tag)); spec.push([tag, cls]); }
  const compKeys = [...new Set([...idx.entries()].filter(([, v]) => v[1] === "comp").map(([k]) => k))].sort((a, b) => b.length - a.length);
  for (let i = spec.length - 1; i >= 0; i--) { // an event that embeds a competition brings that competition
    const [tag, cls] = spec[i]; if (cls !== "event") continue;
    const ne = "_" + tgNorm(tag) + "_", k = compKeys.find((k) => ne.includes("_" + k + "_") && k !== tgNorm(tag));
    if (k && !seen.has(tgNorm(idx.get(k)[0]))) { seen.add(tgNorm(idx.get(k)[0])); spec.splice(i + 1, 0, [idx.get(k)[0], "comp"]); }
  }
  const A = spec.filter((x) => TG_A.includes(x[1])), C = spec.filter((x) => TG_C.includes(x[1])), O = spec.filter((x) => !TG_A.includes(x[1]) && !TG_C.includes(x[1]));
  const firstComp = (A.find((x) => x[1] === "comp") || [])[0];
  const B = firstComp && kind === "post" ? official[firstComp] : null, Bx = B ? [[B, "official"]] : [];
  const lab2 = A.length && A[0][1] === "label" ? A.slice(1, 2) : [], room = cap - 1;
  const prio = [...A.slice(0, 1), ...Bx, ...lab2, ...C.slice(0, 1), ...A.slice(1).filter((x) => !lab2.includes(x)), ...C.slice(1), ...O];
  const pick = prio.slice(0, room);
  const fc = A.findIndex((x) => x[1] === "comp"), seq = fc >= 0 ? [...A.slice(0, fc + 1), ...Bx, ...A.slice(fc + 1)] : A;
  let out = [...seq, ...C, ...O].filter((x) => pick.includes(x)).map((x) => x[0]);
  const nspec = out.filter((t) => t !== B).length;
  if (nspec < 2 && out.length < room) out.push(generic[tgH2(body) % generic.length]);
  if (last && JSON.stringify(out) === JSON.stringify(last.filter((t) => t !== TG_BRAND))) {
    if (B && out.includes(B)) out = out.filter((t) => t !== B);
    else if (generic.some((g) => out.includes(g))) { const g = generic.find((x) => out.includes(x)); out[out.indexOf(g)] = generic[(generic.indexOf(g) + 1) % generic.length]; }
    else if (out.length > 1) out.pop();
    else if (out.length < room) out.push(generic[tgH2(body) % generic.length]);
    else if (room > 0) out = [generic[tgH2(body) % generic.length]]; // cap 1 (room 0): brand only, never grow past the cap
  }
  return [...out, TG_BRAND];
}
function tgRetag(message, kind = "post", extra = [], dic, last = null, nowMs) {
  if (!message) return message;
  const [body, tags] = tgSplit(message);
  if (kind === "story") return body ? body.replace(/#[^\s#]+/g, "").trim() : body;
  const out = tgChoose(body, [...tags, ...extra], kind, dic || TAGS_DIC || tgMinimal(), last, nowMs);
  return body ? `${body}\n\n${out.join(" ")}` : out.join(" ");
}
function tgMinimal() { return { schema: TG_SCHEMA, version: 0, caps: { ...TG_CAPS }, generic: [...TG_GENERIC], drop: [...TG_DROP], comps: {}, entities: {}, events: [], hot: {} }; }
function tgTagOk(t) {
  if (typeof t !== "string" || !t.startsWith("#") || t.length < 3 || t.length > 45 || /\s/.test(t)) return false;
  if (tgIsLatin(t)) return tgLatinOk(t);
  if (!/[\u0600-\u06FF]/.test(t) || /[^\u0621-\u064A\u0660-\u0669\u0670_0-9]/.test(t.slice(1))) return false; // no "#" past position 0
  return !TG_BANNED.test(tgNorm(t));
}
function tgAllTags(d) { const comps = d.comps && typeof d.comps === "object" ? Object.values(d.comps) : []; const evs = Array.isArray(d.events) ? d.events : []; return [...comps.map((c) => c && c.tag), ...Object.keys(d.entities && typeof d.entities === "object" ? d.entities : {}), ...evs.map((e) => e && e.tag)].filter((t) => t != null); }
function tagsValidate(d, prev, nowMs, maxChanges = 25) {
  const e = [];
  if (!d || typeof d !== "object" || d.schema !== TG_SCHEMA) return ["schema"];
  if (JSON.stringify(d).length > 120000) e.push("too big");
  for (const [k, v] of Object.entries(d.caps || {})) if (!(k in TG_CAPS) || !Number.isInteger(v) || v > TG_CAPS[k] || v < 0) e.push("caps " + k);
  if (d.generic != null && !Array.isArray(d.generic)) e.push("generic");
  else for (const g of d.generic || []) if (!TG_GENERIC.includes(g)) e.push("generic " + g);
  // nameOk: only letters tgNorm can represent (Arabic \u0621-\u064A, Arabic-Indic digits, \u0670, ٱ via TG_MAP);
  // Persian/Urdu letters (e.g. ک U+06A9) would be mangled to "_" by tgNorm and can never match body text.
  // The ban is tested on the normalized form so orthographic variants cannot evade it (wg24-F01).
  const nameOk = (n) => typeof n === "string" && tgNorm(n) !== "" && /[\u0621-\u064A\u0660-\u0669\u0670]/.test(n) && !/[A-Za-z]/.test(n) && !/[\u0600-\u06FF]/.test(String(n).replace(/[\u0621-\u064A\u0660-\u0669\u0670\u0671]/g, "")) && !TG_BANNED.test(tgNorm(n));
  const namesOf = (v, what) => { if (v == null) return []; if (Array.isArray(v)) return v; e.push(what); return []; };
  const nameOwner = new Map(), sharedNames = [];
  const ownName = (n, tag) => { const k = tgNorm(n); if (!k) return; if (nameOwner.has(k) && nameOwner.get(k) !== tag) sharedNames.push(k); else nameOwner.set(k, tag); };
  for (const [cid, c] of Object.entries(d.comps && typeof d.comps === "object" ? d.comps : {})) { if (!c || typeof c !== "object") { e.push("comp " + cid); continue; } if (c.official && !tgLatinOk(c.official)) e.push("official " + c.official); for (const n of namesOf(c.names, "names " + cid)) { if (!nameOk(n)) e.push(`name ${cid}`); if (typeof n === "string") ownName(n, c.tag); } }
  for (const [t, x] of Object.entries(d.entities && typeof d.entities === "object" ? d.entities : {})) { if (!x || typeof x !== "object") { e.push("entity " + t); continue; } if (!["club", "nat", "player", "auto", "event", "label"].includes(x.type)) e.push("type " + t); for (const n of namesOf(x.names, "names " + t)) { if (!nameOk(n)) e.push("name " + t); if (typeof n === "string") ownName(n, t); } }
  const lim = tgIso((nowMs || Date.now()) + 8 * 86400e3);
  for (const ev of namesOf(d.events, "events")) { if (!ev || typeof ev !== "object") { e.push("event"); continue; } if (typeof ev.until !== "string" || ev.until > lim) e.push("event until " + ev.tag); if (!TG_EVENT_WORDS.some((w) => tgNorm(ev.tag || "").includes(tgNorm(w)))) e.push("event word " + ev.tag); if (Array.isArray(ev.names)) for (const n of ev.names) if (typeof n === "string") ownName(n, ev.tag); }
  if (sharedNames.length) e.push("two names " + [...new Set(sharedNames)].slice(0, 5).join(","));
  const all = tgAllTags(d);
  for (const t of all) if (!tgTagOk(t) || tgIsLatin(t)) e.push("bad tag " + t);
  const keys = all.filter((t) => typeof t === "string").map(tgNorm), dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  if (dup.length) e.push("two spellings " + dup.slice(0, 5).join(","));
  if (prev && prev.schema === TG_SCHEMA) {
    const a = new Map(tgAllTags(prev).map((t) => [tgNorm(t), t])), b = new Map(all.map((t) => [tgNorm(t), t]));
    let ch = 0; for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) ch++;
    if (ch > maxChanges) e.push(`too many changes ${ch}`);
    if (b.size < 0.8 * a.size) e.push("dictionary shrank > 20%");
  }
  return e;
}
function tagsSelftest(dic) {
  const errs = [], S = [["⚽ هدف لريال مدريد!\n\n#دوري_ابطال_اوروبا #ريال_مدريد #UCL #football #sport #رياضة", "post"], ["قرعة دوري أبطال إفريقيا\n\n#دوري_أبطال_أفريقيا #قرعة", "post"],
    ["نتائج الليلة\n\n#كرة_القدم #football #رياضة #sport #نتائج_الليلة #مع_قهوة_سبور", "reel"], ["ستوري\n#قرعة #مع_قهوة_سبور", "story"], ["نص بلا وسوم", "post"]];
  let last = null;
  for (const [m, kind] of S) {
    const out = tgRetag(m, kind, [], dic, last), tl = tgSplit(out)[1];
    if (kind === "story") { if (out.includes("#")) errs.push("story has tags"); continue; }
    if (!tl.length || tl[tl.length - 1] !== TG_BRAND) errs.push("brand not last");
    if (tl.length > TG_CAPS[kind]) errs.push("too many tags " + kind);
    if (tl.some((t) => ["رياضه", "sport"].includes(tgNorm(t)))) errs.push("retired tag");
    if (tl.some((t) => tgIsLatin(t) && !tgLatinOk(t))) errs.push("latin");
    if (new Set(tl.map(tgNorm)).size !== tl.length) errs.push("duplicate spelling");
    if (last && JSON.stringify(tl) === JSON.stringify(last)) errs.push("identical consecutive");
    last = tl;
  }
  return errs;
}
async function tagsLoad(env, force = false) { // runtime dictionary (KV tags:dict) -> TAGS_DIC; never throws
  TAGS_V2_ON = !(env && env.TAGS_V2 === "false");
  if (!force && Date.now() - TAGS_AT < 600e3) return TAGS_DIC;
  TAGS_AT = Date.now();
  try {
    const raw = env && env.STATE ? await env.STATE.get("tags:dict") : null;
    if (raw) { const d = JSON.parse(raw); if (!tagsValidate(d).length && !tagsSelftest(d).length) { TAGS_DIC = d; TAGS_SRC = "kv"; return d; } }
  } catch {}
  TAGS_DIC = TAGS_SEED; TAGS_SRC = "seed"; return TAGS_DIC;
}
async function tagsRoute(req, env) { // GET /tags (public read-only) | ?selftest=1 | ?lkg=1 | ?log=1 ; POST /tags {dict} | ?op=rollback (x-kahwa-key = TAGS_KEY)
  const u = new URL(req.url), q = u.searchParams;
  if (req.method === "GET") {
    await tagsLoad(env, true);
    if (q.get("log") === "1") { let log = []; try { log = JSON.parse((await env.STATE.get("tags:log")) || "[]"); } catch {} return Response.json({ ok: true, log }); } // corrupt tags:log must not 500 the diagnostic read
    if (q.get("lkg") === "1") { let lkg = null; try { lkg = JSON.parse((await env.STATE.get("tags:lkg")) || "null"); } catch {} return Response.json({ ok: true, dict: lkg }); } // corrupt tags:lkg must not 500 the diagnostic read
    const out = { ok: true, src: TAGS_SRC, version: (TAGS_DIC || {}).version, dict: TAGS_DIC };
    if (q.get("selftest") === "1") { const e = [...tagsValidate(TAGS_DIC), ...tagsSelftest(TAGS_DIC)]; out.ok = !e.length; out.errs = e; }
    return Response.json(out, { headers: { "cache-control": "max-age=300" } });
  }
  if (!env.TAGS_KEY || req.headers.get("x-kahwa-key") !== env.TAGS_KEY.trim()) return new Response("no", { status: 403 });
  const log = async (o) => { try { const L = JSON.parse((await env.STATE.get("tags:log")) || "[]"); L.unshift({ t: tgIso(), ...o }); await env.STATE.put("tags:log", JSON.stringify(L.slice(0, 40))); } catch {} };
  if (q.get("op") === "rollback") {
    const lkg = await env.STATE.get("tags:lkg");
    if (lkg) { await env.STATE.put("tags:dict", lkg); } else { await env.STATE.delete("tags:dict"); }
    TAGS_AT = 0; await log({ op: "rollback", to: lkg ? (JSON.parse(lkg).version || "?") : "seed" });
    return Response.json({ ok: true, rolled_back: true });
  }
  const b = await req.json().catch(() => ({})), d = b.dict;
  const curRaw = await env.STATE.get("tags:dict");
  let cur = TAGS_SEED; // corrupt tags:dict must not 500 the admin publish path: fall back to the seed, like tagsLoad (the prev-based guards then compare against the seed, fail-closed)
  try { if (curRaw) cur = JSON.parse(curRaw); } catch {}
  const errs = [...tagsValidate(d, cur), ...tagsSelftest(d)];
  if (errs.length) { await log({ op: "rejected", v: d && d.version, errs: errs.slice(0, 8) }); return Response.json({ ok: false, errs }, { status: 422 }); }
  if (curRaw) await env.STATE.put("tags:lkg", curRaw);
  await env.STATE.put("tags:dict", JSON.stringify(d)); TAGS_DIC = d; TAGS_SRC = "kv"; TAGS_AT = Date.now();
  await log({ op: "published", v: d.version, by: d.source || "" });
  return Response.json({ ok: true, version: d.version });
}
const tagsState = () => ({ src: TAGS_SRC, version: (TAGS_DIC || {}).version, last: TAGS_LAST, on: TAGS_V2_ON });
const tagsReset = () => { TAGS_DIC = TAGS_SEED; TAGS_AT = 0; TAGS_SRC = "seed"; TAGS_LAST = null; TAGS_LAST_BODY = ""; TAGS_V2_ON = true; };
const tagsSet = (d) => { TAGS_DIC = d; TAGS_AT = Date.now(); };
// ===== /HASHTAG METHOD v2 =====
function tagify(msg, extra = [], kind = "post") {
  if (!msg) return msg;
  msg = String(msg).replace(/[\u{1F4C5}\u{1F4C6}\u{1F5D3}]\uFE0F?[ \t]?/gu, "");
  msg = String(msg).replace(/#\[\[(.+?)\]\]/g, (_, x) => "#" + x.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, ""));
  const lines = msg.replace(/\s+$/, "").split("\n");
  const tags = [];
  while (lines.length) {
    const l = lines[lines.length - 1].trim();
    if (l === "") { lines.pop(); continue; }
    if (/^(?:#[^\s#]+\s*)+$/u.test(l)) { tags.unshift(...l.split(/\s+/)); lines.pop(); continue; }
    break;
  }
  let body = lines.join("\n").replace(/[ \t]*#Kahwa_?sports\b/gi, "").replace(/\s+$/, "");
  if (REACH_ON) body = reachClean(body); // reach audit 2026-10-28
  if (TAGS_V2_ON) { // hashtag method v2 (2026-10-28)
    if (kind === "story") return guardText(body.replace(/#[^\s#]+/g, "").trim()).text;
    const again = TAGS_LAST && body === TAGS_LAST_BODY; // same caption again (re-tagify / retry / duplicate): same set, so dedupe still matches
    const out = tgChoose(body, [...tags, ...extra], kind, TAGS_DIC || tgMinimal(), again ? null : TAGS_LAST);
    TAGS_LAST = out; TAGS_LAST_BODY = body;
    return guardText(`${body}\n\n${out.join(" ")}`).text;
  }
  const topic = [];
  for (const t of [...tags, ...extra]) {
    const k = t.replace(/[_\s]+$/, "");
    if (!k || k === "#" || GENERIC_TAGS.has(k.toLowerCase()) || topic.includes(k) || TG_BANNED.test(tgNorm(k))) continue; // banned terms never survive into published tags: same ban the v2 path applies (tgChoose)
    if (topic.length < 3) topic.push(k);
  }
  return guardText(`${body}\n\n${[...STD_TAGS, ...topic, BRAND_TAG].join(" ")}`).text;
}
const EH = { headers: { "user-agent": "Mozilla/5.0" } };

async function tsdbEvents(env, dates, ttl = 3600) { // Algerian Ligue 1 via TheSportsDB free key (league 4753); dates "YYYYMMDD" or "A-B"
  const [a, b] = dates.split("-"), out = [];
  const d0 = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)), d1 = b ? Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)) : d0;
  for (let t = d0; t <= d1 && out.length < 40; t += 86400000) {
    const ds = new Date(t).toISOString().slice(0, 10), key = "tsdb:" + ds;
    let ev = await env.STATE.get(key, "json");
    if (!ev) {
      try {
        const j = await (await fetch(`https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=${ds}&l=4753`, EH)).json();
        ev = (j.events || []).map((e) => ({ id: "t" + e.idEvent, date: `${e.dateEvent}T${(e.strTime || "00:00:00").slice(0, 8)}Z`, st: e.intHomeScore != null && e.intHomeScore !== "" ? "post" : "pre", home: e.strHomeTeam, away: e.strAwayTeam, pop: 1 }));
        await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ttl });
      } catch { ev = []; }
    }
    out.push(...ev);
  }
  return out;
}
async function espnEvents(env, lg, dates, ttl = 3600) {
  if (lg === "alg") return tsdbEvents(env, dates, ttl);
  const key = `sb:${lg}:${dates}`;
  const c = await env.STATE.get(key, "json"); if (c) return c;
  let ev = null;
  const fb = await fotmobEvents(env, lg, dates); if (fb) ev = fb; // owner 2026-11-16: FotMob FIRST (proven accurate vs CAF; ESPN wrong 1h on Eritrea) — ESPN is the fallback now
  if (!ev || !ev.length) {
    try {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${dates}`, EH)).json();
      ev = (j.events || []).map((e) => { const cs = e.competitions?.[0]?.competitors || []; const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
        return { id: e.id, date: e.date, st: e.status?.type?.state, home: h?.team?.displayName, away: a?.team?.displayName }; });
    } catch { ev = null; }
    if (ev && ev.length) { const ck = await fmKoCheck(env, lg, dates, ev); ev = ck.evs; } // ESPN fallback still FotMob-verified (same guard, reversed direction)
    if (ev && ev.length && !fb) { const tk = await tsdbKoCheck(env, ev); ev = tk.evs; } // FotMob DEAD (null = unreachable): ESPN is the sole source — verify KO vs TheSportsDB (§5, free key 123, fail-closed)
  }
  if (!ev) return [];
  await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ttl });
  return ev;
}
// Resolve an ESPN event id for a FotMob event (lineup leg needs the ESPN summary for rosters).
// Fetches the ESPN scoreboard once per (league, day, teams) and caches the id 6h (KV espnid:).
// Returns "" when ESPN is unreachable or the match is not in its scoreboard (fail-closed: the lineup is skipped, retried next tick).
async function espnIdFor(env, lg, day, home, away) {
  const hk = teamKey(home || "").k, ak = teamKey(away || "").k; if (!hk || !ak) return "";
  const key = "espnid:" + lg + ":" + day + ":" + hk + "|" + ak;
  try { const c = await env.STATE.get(key); if (c) return c === "miss" ? "" : c; } catch {}
  let id = "", ok = false; // ok: ESPN answered (fetch + JSON parsed) — only then is the result cacheable
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    ok = true;
    for (const e of (j.events || [])) {
      const cs = e.competitions?.[0]?.competitors || [];
      const h = cs.find((x) => x.homeAway === "home")?.team?.displayName || "", a = cs.find((x) => x.homeAway === "away")?.team?.displayName || "";
      if ((teamKey(h).k === hk && teamKey(a).k === ak) || (teamKey(h).k === ak && teamKey(a).k === hk)) { id = String(e.id); break; }
    }
  } catch {}
  if (ok) { try { await env.STATE.put(key, id || "miss", { expirationTtl: 21600 }); } catch {} } // a transient failure caches nothing, so the lineup is retried next tick (was: failure cached as "miss" 6h)
  return id;
}

// ===== ESPN direct kickoff detector (owner promise ~2026-11-14 20:13 CET; built 2026-11-15) =====
// The Bluesky feed posts KICKOFF only when a goalbot actor happens to post it; a
// missed/slow actor means a match starts with no kickoff post at all. This detector
// polls the ESPN scoreboard for today's popular matches on the per-minute cron tick
// and fires ONE kickoff post per match on the pre -> in flip of
// events[].status.type.state ("pre" | "in" | "post" — the same field espnEvents and
// lineupRun already read; status.type.name carries the finer phase, e.g.
// STATUS_POSTPONED). It does NOT replace the feed path: a feed KICKOFF that arrives
// first still posts through run__0, and the two paths dedupe against each other
// (bufferPost's pub: claim + the ev: claim on the same caption via evKey("ko", ...)).
// State: one key per match-day in the DO/KV STATE store, ko:<YYYYMMDD>:<espnId> =
// "pre" | "in" | "post" | "dead" (TTL 2 days). The flip fires only from a stored
// "pre": a match first seen already "in" never fires (no proof it just started), a
// "post"/"dead" match never fires again, and postponed/cancelled/abandoned/suspended
// matches are parked as "dead" (a reschedule gets a new date key, so it can still
// fire on its real day). A merely DELAYED match stays "pre" and fires when it
// actually starts. Kill-switch: KO_DETECT=false disables the detector; no new toml
// var is needed (absent = on). Subrequest budget: one scoreboard fetch per league
// per minute worst case, usually zero — the kosb: cache TTL is 60 s, and it uses its
// OWN key on purpose (espnEvents' sb: cache lives 1 h and would hide the flip).
// The detector runs on the per-minute path only (not the :00/:05 5-min slots), so a
// flip is seen at most ~2 min late — inside the 30-min MAX_AGE freshness window.
// It polls yesterday + today (UTC) so the 00:00-00:59 Algiers hour (23:00-23:59 UTC
// the day before) is covered too.
const KO_STATE_TTL = 2 * 86400;
const KO_DEAD_RE = /postpon|cancel|abandon|suspend/i;
const koKey = (e) => `ko:${ymd(new Date(e.date))}:${e.id}`;
async function koFetchDay(env, lg, day) { // today's scoreboard for one league, 60 s cache under its OWN kosb: key; never throws
  const key = `kosb:${lg}:${day}`;
  try { const c = await env.STATE.get(key, "json"); if (c) return c; } catch {}
  let ev = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    const lgName = j.leagues?.[0]?.name || "";
    ev = (j.events || []).map((e) => { const cs = e.competitions?.[0]?.competitors || []; const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
      return { id: e.id, date: e.date, st: e.status?.type?.state, stName: e.status?.type?.name || "", stDetail: e.status?.type?.detail || "", home: h?.team?.displayName, away: a?.team?.displayName, lgName }; });
    try { await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: 60 }); } catch {}
  } catch {}
  return ev;
}
// Pure transition decision (harness-testable): prev = stored state or null.
function koDecide(prev, ev, now = Date.now()) {
  if (!ev || !ev.home || !ev.away) return { fire: false, next: prev, why: "no_teams" };
  if (prev === "post" || prev === "dead") return { fire: false, next: prev, why: "terminal" }; // terminal states never leave
  const dead = KO_DEAD_RE.test(`${ev.stName || ""} ${ev.stDetail || ""}`);
  if (ev.st === "post" || dead) return { fire: false, next: dead ? "dead" : "post", why: dead ? "dead" : "post" };
  if (ev.st === "pre") return { fire: false, next: "pre", why: "pre" };
  if (ev.st !== "in") return { fire: false, next: prev, why: "unknown_state" };
  if (prev !== "pre") return { fire: false, next: "in", why: prev ? "already_in" : "first_seen_in" };
  return { fire: true, next: "in", why: "flip" };
}
// Same gate OUTCOMES as toArabic, for a structured ESPN match (no feed text):
// banned -> 2nd division (categorical, whatever the teams) -> CONCACAF with no big
// team -> small match (no big team, no Arab NT). Returns "" (pass) or the reason.
// (toArabic's separate cup-small check is subsumed by "small": a small cup tie is
// a small match, and a big/Arab cup tie passes here exactly as it posts there.)
function koGatePass(ev, leagueName) {
  const home = ev.home || "", away = ev.away || "", lg = leagueName || ev.lgName || "";
  if (isBanned(`${home} ${away} ${lg}`)) return "banned";
  if (DIV2_RE.test(lg)) return "div2";
  const big = bigTeam(home) || bigTeam(away);
  if (CONCACAF_RE.test(lg) && !big) return "concacaf";
  const arab = CX_ARAB_NT.test(home) || CX_ARAB_NT.test(away);
  if (!big && !arab) return "small";
  return "";
}
// Kickoff caption in toArabic's exact KO style (same line, same tags); the caller
// resolves + tagifies it exactly like run__0 does.
function koCaption(ev, lgAr) {
  const ht = (x) => `#[[${x}]]`;
  const lg = lgAr || "";
  const tag = `${lg ? `\n\n🏆 ${lg}` : ""}\n\n${[ht(tr(ev.home)), ht(tr(ev.away)), ...(lg ? [ht(lg)] : []), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ")}`;
  return `🔔 انطلاق المباراة: ${flagOf(ev.home)}${tr(ev.home)} ضد ${flagOf(ev.away)}${tr(ev.away)}${tag}`;
}
async function koPublish(env, ar, image, top, ev) { // run__0's publish tail for a ko event: chain, then Make (AP overflow when the Make month is spent); returns {via} — guard_block / dup_block / quota_skip / make_cap mean nothing went out
  const okb = await bufferPost(env, ar, image);
  if (okb === true) { if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} } return { via: "chain:" + (LAST_VIA || "?") }; }
  if (okb) return { via: String(okb) }; // guard_block / dup_block / quota_skip: nothing went out, no Make fallback
  const mon = "count:" + new Date().toISOString().slice(0, 7);
  const monRaw = (await env.STATE.get(mon)) || "0", nRaw = parseInt(monRaw), capRaw = parseInt(env.MONTHLY_CAP || "480");
  const n = Number.isFinite(nRaw) ? nRaw : 0, cap = Number.isFinite(capRaw) ? capRaw : 480;
  const apk = "apcount:" + new Date().toISOString().slice(0, 7);
  const apRaw0 = (await env.STATE.get(apk)) || "0", apRaw = parseInt(apRaw0), ap = Number.isFinite(apRaw) ? apRaw : 0;
  if (n !== nRaw || cap !== capRaw || ap !== apRaw) { await guardLog(env, "monthly_cap_nan", `count=${monRaw} cap=${env.MONTHLY_CAP} apcount=${apRaw0}`, ["ko"]); if (!Number.isFinite(nRaw)) await env.STATE.put(mon, "0", { expirationTtl: 3456000 }); if (!Number.isFinite(apRaw)) await env.STATE.put(apk, "0", { expirationTtl: 3456000 }); } // corrupt counter/cap: repair to 0/480 instead of silently bypassing the monthly cap — a NaN comparison never fires, and String(NaN+1) self-perpetuates "NaN" (same pattern as send2's monthly_cap_nan)
  const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && n >= cap && ap < 900));
  if (useAP) {
    await env.STATE.delete("aptest");
    const r = await fetch(env.AP_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: ar, image }) });
    if (!r.ok) throw new Error("ap_http_" + r.status); // a dead webhook is a publish failure, not a post: the caller records publish_fail and refunds the day cap (returning {via} here would be recorded as posted)
    await env.STATE.put(apk, String(parseInt((await env.STATE.get(apk)) || "0") + 1), { expirationTtl: 3456000 });
    await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: ar.slice(0, 120) }), { expirationTtl: 604800 });
    return { via: "activepieces" };
  }
  if (n >= cap) return { via: "make_cap" }; // Make free = 1000 ops/month, 2 ops per post
  const r = await fetch(env.MAKE_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: ar, image, source: "espn:" + ev.id }) });
  if (!r.ok) throw new Error("make_http_" + r.status); // non-2xx: nothing went out — throw so the caller takes the publish_fail path, and the monthly count below is not consumed
  await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
  if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} }
  return { via: "make" };
}
async function kickoffTick(env, dry = false) { // poll today's popular matches, fire ONE kickoff post per match on the pre -> in flip; returns [{lg, id, home, away, ko, prev, state, why, ...}]
  const out = [];
  if (env.KO_DETECT === "false") return out;
  const now = Date.now();
  const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const seen = new Set();
  for (const L of ESPN_LG.filter((x) => !x.src)) {
    let evs = [];
    for (const d of days) evs.push(...(await koFetchDay(env, L.k, d)));
    for (const e of evs) {
      const key = koKey(e); if (seen.has(key)) continue; seen.add(key);
      let prev = null; try { prev = await env.STATE.get(key); } catch {}
      const d = koDecide(prev, e, now);
      if (!dry && d.next !== prev) { try { await env.STATE.put(key, d.next, { expirationTtl: KO_STATE_TTL }); } catch {} } // claim the new state first: exactly-once across ticks (a capped/refused KO is dropped, like a late feed event — never queued)
      const base = { lg: L.k, id: e.id, home: e.home, away: e.away, ko: e.date, prev: prev || null, state: e.st, why: d.why };
      if (!d.fire) { out.push({ ...base, skip: d.why }); continue; }
      const koMs = Date.parse(e.date); // the flip: pre -> in. Freshness first (MAX_AGE, like run__0's feed events).
      if (Number.isNaN(koMs) || now - koMs > MAX_AGE_MS) { out.push({ ...base, skip: "stale" }); continue; }
      if (koMs - now > 5 * 60000) { out.push({ ...base, skip: "future" }); continue; }
      const gate = koGatePass(e, e.lgName);
      if (gate) { out.push({ ...base, skip: gate }); continue; }
      if (!dry && (env.ENABLED !== "true" || !env.MAKE_WEBHOOK)) { out.push({ ...base, skip: "disabled" }); continue; } // state already claimed "in": no stale KO when publishing is re-enabled
      const top = isTopMatch(e.home, e.away); // (dead `arab` CX_ARAB_NT check removed: computed but never read in this function)
      CAP_TIER = top ? "B" : "C"; // TOP kickoff = tier B, like run__0 (FB_CAP-2); others tier C (DAILY_CAP)
      try { if (!dry && !(await dayCap(env, top))) { out.push({ ...base, skip: "cap" }); continue; } } finally { CAP_TIER = ""; }
      let ar = koCaption(e, L.ar);
      try { ar = tagify(await resolve(ar, env)); } catch { await capUndo(env); out.push({ ...base, skip: "resolve_fail" }); continue; }
      if (isBanned(ar)) { await capUndo(env); out.push({ ...base, skip: "banned" }); continue; }
      let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/ko.jpg`;
      const card = { home: tr(e.home), away: tr(e.away), hs: "0", as: "0", sub: L.ar, lg: L.ar, dt: koDtLine(), homeEn: e.home, awayEn: e.away, lgEn: e.lgName || L.k, caf: CAF_NAME_KEY[String(e.lgName || "").trim()] || false };
      try {
        for (const k of ["home", "away", "sub"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, "");
        if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, "espn");
        image = cardUrl("ko", card);
        if (card.hcr && !dry) image = await warmCard(image, () => { delete card.hcr; delete card.acr; delete card.stats; return cardUrl("ko", card); });
      } catch {} // card build failure keeps the /img/ko.jpg fallback
      if (dry) { out.push({ ...base, dry: true, message: ar, image }); continue; }
      const prevCrit = CLAIM_CRIT; CLAIM_CRIT = !!top; // KV guard v2: TOP events still go out if every dedupe store is down
      let claimed = false;
      try { claimed = await claimOnce(env, "ko:fire:" + ymd(new Date(e.date)) + ":" + e.id, 6 * 3600, "espn"); } catch { claimed = false; }
      CLAIM_CRIT = prevCrit;
      if (!claimed) { await capUndo(env); out.push({ ...base, skip: "dup" }); continue; } // two isolates racing the same flip: the atomic DO claim lets exactly one through
      let res = null;
      try { res = await koPublish(env, ar, image, top, e); } catch { res = null; }
      if (!res || res.via === "guard_block" || res.via === "dup_block" || res.via === "quota_skip" || res.via === "make_cap") { await capUndo(env); out.push({ ...base, skip: res ? res.via : "publish_fail" }); continue; }
      if (!dry) await foRecord(env, { uri: "espn:" + e.id, actor: "espn", kind: "ko", eventTime: e.date, message: ar.split("\n")[0], full: ar, image, seenAt: new Date().toISOString() }); // failover: same record run__0 keeps for feed KOs
      out.push({ ...base, posted: true, via: res.via, message: ar, image });
    }
  }
  return out;
}
// every {{T:..}} / {{P:name@@team}} placeholder -> verified Arabic (resolveNames), then the pre-publish guard fixes
async function resolveCheap(txt, env) {
  const names = [...new Set([...txt.matchAll(/\{\{([TP]):(.+?)\}\}/g)].map((m) => m[1] + m[2]))];
  if (names.length) { const { got } = await resolveNames(names, env); for (const tn of names) txt = txt.split(`{{${tn[0]}:${tn.slice(1)}}}`).join(got[tn]); }
  txt = txt.replace(/لـال/g, "لل").replace(/لـ(?=\S)/g, "ل");
  txt = txt.replace(/#\[\[(.+?)\]\]/g, (_, x) => "#" + guardText(x).text.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, ""));
  return guardText(txt).text;
}
const xl = (L, txt, size, col, g, x, y, fo = "", tr2 = "") => txt && L.push(`l_text:CairoBold.ttf_${size}${fo}:${cenc(guardText(txt, true).text)},co_rgb:${col}${tr2}/fl_layer_apply,g_${g},x_${x},y_${y}`);
// Cloudinary rejects URLs over ~6.1K chars: chain long layer lists by uploading intermediate images (unsigned preset kahwa_br, folder kahwa_br)
async function xurlBig(type, L, env = null) {
  const one = xurl(type, L); if (one.length < 5800) return one;
  let h = 0; for (const c of L.join("/")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  let base = `kahwa_${type}`, i = 0, part = 0;
  while (i < L.length) {
    const chunk = []; let len = 120;
    while (i < L.length && len + L[i].length < 5600) { len += L[i].length + 1; chunk.push(L[i++]); }
    if (!chunk.length) { if (env) await guardLog(env, "xurl_layer_oversized", `layer ${L[i].length} chars exceeds the 5600 chunk budget, dropped`, [type]); i++; if (i >= L.length) return `https://res.cloudinary.com/rilfrzt6/image/upload/q_86/${base}.jpg`; continue; } // one layer alone exceeds the budget: drop it so the loop always advances (was: infinite loop, tick hangs)
    const url = `https://res.cloudinary.com/rilfrzt6/image/upload/${chunk.join("/")}/q_86/${base}.jpg`;
    if (i >= L.length) return url;
    const id = `${type}_${h.toString(36)}_${++part}`, fd = new FormData();
    fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    let upOk = false;
    try { const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); upOk = r.ok; if (!upOk && env) await guardLog(env, "xurl_upload_" + r.status, id, [type]); } catch { if (env) await guardLog(env, "xurl_upload_fail", id, [type]); }
    if (!upOk) return url; // intermediate upload failed: chaining onto `kahwa_br/${id}` would point at an image that was never created — return this chunk's URL instead (all layers so far, on the last good base)
    base = `kahwa_br/${id}`;
  }
}
const xurl = (type, L) => `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_86/kahwa_${type}.jpg`;
async function send2(env, kind, message, dry, out, image = "", allowUaeNt = false) {
  message = tagify(message);
  if (isBanned(message, allowUaeNt)) return;
  if (!threeClockOk(message)) { if (!dry) await guardLog(env, "three_clock_missing", message, [kind]); if (!dry) return; } // user rule: every time = الجزائر | غرينتش | السعودية; dry runs are read-only, so the guard-log write is skipped when dry
  if (!dry && !(await dayCap(env, CAP_EXEMPT))) return;
  const rec = { kind, message, image }; out.push(rec);
  const unclaimRec = () => { if (out[out.length - 1] === rec) out.pop(); }; // a refused post must not be recorded as posted (cxPublish detects refusal via out.length)
  if (dry || env.ENABLED2 !== "true" || !env.MAKE_WEBHOOK2) return;
  { const bp = await bufferPost(env, message, image); if (bp) { if (bp !== true) await capUndo(env); else if (fpIsNU(kind)) fpNote(kind, message.split("\n")[0], { sub: FP_SUB, lg: FP_SUB.split(":")[1] || "" }); return; } }
  const mon = "count2:" + new Date().toISOString().slice(0, 7), rawMon = (await env.STATE.get(mon)) || "0", cRaw = parseInt(rawMon), capRaw = parseInt(env.MONTHLY_CAP2 || "450");
  const c = Number.isFinite(cRaw) ? cRaw : 0, cap = Number.isFinite(capRaw) ? capRaw : 450;
  if (c !== cRaw || cap !== capRaw) await guardLog(env, "monthly_cap_nan", `count2=${rawMon} cap2=${env.MONTHLY_CAP2}`, [kind]); // corrupt counter/cap: repair to 0/450 instead of silently bypassing the monthly cap
  if (c >= cap) { await capUndo(env); unclaimRec(); return; }
  await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
  if (fpIsNU(kind)) fpNote(kind, message.split("\n")[0], { sub: FP_SUB, lg: FP_SUB.split(":")[1] || "", via: "make" });
  let res = null;
  try { res = await fetch(image && env.MAKE_WEBHOOK3 ? env.MAKE_WEBHOOK3 : env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, link: "", image }) }); } catch { await guardLog(env, "make_fetch_fail", message, [kind]); }
  if (!res || !res.ok) { if (res) await guardLog(env, "make_http_" + res.status, message, [kind]); await capUndo(env); unclaimRec(); return; } // Make 500 / down: nothing went out — refund the daily-cap slot, do not record the post, do not throw into the caller's loop
}


// ---- Cups: who qualified, next opponent, and a "cup map" of the day's ties ----
const CUPS = [
  { k: "caf.champions", ar: "دوري أبطال إفريقيا" }, { k: "caf.confed", ar: "كأس الكونفدرالية الإفريقية" },
  { k: "uefa.champions", ar: "دوري أبطال أوروبا" }, { k: "uefa.europa", ar: "الدوري الأوروبي" }, { k: "uefa.europa.conf", ar: "دوري المؤتمر الأوروبي" },
  { k: "eng.fa", ar: "كأس الاتحاد الإنجليزي" }, { k: "eng.league_cup", ar: "كأس الرابطة الإنجليزية" }, { k: "esp.copa_del_rey", ar: "كأس ملك إسبانيا" },
  { k: "ita.coppa_italia", ar: "كأس إيطاليا" }, { k: "ger.dfb_pokal", ar: "كأس ألمانيا" }, { k: "fra.coupe_de_france", ar: "كأس فرنسا" },
  { k: "caf.nations", ar: "كأس أمم إفريقيا" }, { k: "fifa.world", ar: "كأس العالم" },
];
const ROUND_AR = { "preliminary-round": "الدور التمهيدي", "first-preliminary-round": "الدور التمهيدي الأول", "second-preliminary-round": "الدور التمهيدي الثاني",
  "first-round": "الدور الأول", "second-round": "الدور الثاني", "third-round": "الدور الثالث", "fourth-round": "الدور الرابع", "fifth-round": "الدور الخامس",
  "round-of-64": "دور الـ64", "round-of-32": "دور الـ32", "round-of-16": "ثمن النهائي", "knockout-round-playoffs": "الملحق المؤهل لثمن النهائي",
  "playoff-round": "الملحق", "quarterfinals": "ربع النهائي", "semifinals": "نصف النهائي", "final": "النهائي",
  "finals": "النهائي", "round-of-128": "دور الـ128", "qualifying-round": "الدور التأهيلي", "first-qualifying-round": "الدور التأهيلي الأول",
  "second-qualifying-round": "الدور التأهيلي الثاني", "third-qualifying-round": "الدور التأهيلي الثالث", "play-off-round": "الملحق" };
// 2026-10-27 cup winner fix: one-match super cups use season slugs like "2026-french-super-cup" / "2026-uefa-super-cup" / "2026-english-fa-community-shield"
const CUP_FINAL_RE = /^(?:finals?|\d{4}-[a-z0-9-]*(?:super-?cup|supercoppa|supercopa|community-shield|charity-shield|trophee-des-champions))$/;
const roundAr = (slug) => ROUND_AR[slug] || (CUP_FINAL_RE.test(slug || "") ? "النهائي" : "");
const cupNorm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// ESPN notes: "2nd Leg - Tied on aggregate - USMA win 8-7 on penalties", "Arsenal advance 8-7 on penalties", "2nd Leg - Arsenal advance 4-2 on aggregate", "WIL win on away goals"
function cupNote(note) {
  for (const seg of (note || "").split(/\s+-\s+/)) {
    const m = seg.trim().match(/^(.+?)\s+(?:wins?|advances?)\b\s*(.*)$/i); if (!m) continue;
    const sc = m[2].match(/(\d+)\s*-\s*(\d+)\s+on\s+(aggregate|penalties|pens)/i);
    return { team: m[1].trim(), pens: sc && /pen/i.test(sc[3]) ? `${sc[1]}-${sc[2]}` : "", agg: sc && /agg/i.test(sc[3]) ? `${sc[1]}-${sc[2]}` : "", away: /away goals/i.test(m[2]) };
  }
  return null;
}
// which competitor the note names: full/short name, nickname, city or ESPN abbreviation ("USMA", "EST", "TVA"); null when unclear (never guess)
function cupSide(n, h, a) {
  n = cupNorm(n); if (!n) return null;
  const keys = (c) => [c.team?.displayName, c.team?.shortDisplayName, c.team?.name, c.team?.location, c.team?.abbreviation].map(cupNorm).filter(Boolean);
  const hit = (c) => keys(c).some((k) => k === n || (n.length >= 4 && k.length >= 4 && (` ${k} `.includes(` ${n} `) || ` ${n} `.includes(` ${k} `))));
  const hh = hit(h), aa = hit(a); return hh && !aa ? "h" : aa && !hh ? "a" : null;
}
async function cupDay(env, lg, day) {
  const key = `cup:${lg}:${day}`; const c = await env.STATE.get(key, "json"); if (c) return c;
  let ev = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    ev = (j.events || []).map((e) => { const co = e.competitions?.[0] || {}, cs = co.competitors || [];
      const h = cs.find((x) => x.homeAway === "home") || {}, a = cs.find((x) => x.homeAway === "away") || {};
      const sr = co.series, slug = e.season?.slug || "";
      const note = (co.notes || []).map((n) => n.headline || n.text || "").join(" - ");
      const stx = `${e.status?.type?.name || ""} ${e.status?.type?.description || ""} ${e.status?.type?.detail || ""}`;
      const ko = e.status?.type?.state === "post" && !/league|group|regular/.test(slug) && !/postpon|cancel|abandon|suspend|delay/i.test(stx);
      let win = null, agg = "", pens = "", away = false;
      if (ko) {
        if (sr && sr.totalCompetitions > 1) { if (sr.completed) { const w = (sr.competitors || []).find((x) => x.winner); if (w) { win = w.id === h.id ? "h" : w.id === a.id ? "a" : null;
          const l = (sr.competitors || []).find((x) => !x.winner); agg = w && l ? `${w.aggregateScore}-${l.aggregateScore}` : ""; } } }
        else win = h.winner ? "h" : a.winner ? "a" : null;
        const N = cupNote(note), ns = N ? cupSide(N.team, h, a) : null; // note wording: win|wins|advance|advances (ESPN changed it in 2025-26)
        if (N && (ns || win)) { if (ns) win = ns; if (N.pens) pens = N.pens; else if (N.agg) agg = N.agg; else if (N.away) away = true; }
        const hso = h.shootoutScore != null && h.shootoutScore !== "" ? +h.shootoutScore : NaN, aso = a.shootoutScore != null && a.shootoutScore !== "" ? +a.shootoutScore : NaN;
        if (Number.isFinite(hso) && Number.isFinite(aso) && hso !== aso) { // shootout scores are the most reliable winner signal (ESPN series/competitor winner flags were wrong e.g. Al-Merrikh v Horoya 24 Oct 2026)
          const so = hso > aso ? "h" : "a";
          if (ns && ns !== so) win = null; // note and shootout disagree -> never post a possibly wrong winner
          else { win = so; pens = `${Math.max(hso, aso)}-${Math.min(hso, aso)}`; }
        }
      }
      return { id: e.id, date: e.date, st: e.status?.type?.state, slug, home: h.team?.displayName, away: a.team?.displayName, hid: h.id, aid: a.id,
        hs: h.score, as: a.score, hl: h.team?.logo || "", al: a.team?.logo || "", hso: h.shootoutScore ?? "", aso: a.shootoutScore ?? "", win, agg: agg.replace(/\.0/g, ""), pens, ag: away }; });
  } catch {}
  if (!ev.length) { const fb = await fotmobCupDay(env, lg, day); if (fb) ev = fb; else ev.fmDead = true; } // ESPN dead/empty -> FotMob (2026-11-16); both dead -> [] + fmDead flag, never null (4 callers iterate it)
  if (!ev.fmDead) await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ev.some((e) => e.st !== "post") || ev.legUnknown ? 600 : 86400 });
  return ev;
}
async function nextMatch(env, lg, tid, after) {
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/teams/${tid}/schedule?fixture=true`, EH)).json();
    const e = (j.events || []).find((x) => Date.parse(x.date) > Date.parse(after) + 3600000); if (!e) return null;
    const cs = e.competitions?.[0]?.competitors || [], o = cs.find((x) => x.id !== String(tid) && x.team?.id !== String(tid));
    return { date: e.date, opp: o?.team?.displayName || "", home: cs.find((x) => x.homeAway === "home")?.id === String(tid) };
  } catch { return null; }
}
async function cupRun__0(env, dry = false, only = null) {
  const out = [], now = Date.now(), days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const dz = cxDZ(now), POOL = [...CUPS, ...CUPS_WIN.filter((c) => !cxOff(env, c.k) && cxFlag(env, c.flag) && dz >= c.from && dz <= c.to)];
  const slot = Math.floor(now / 300000), list = only ? [...CUPS, ...CUPS_WIN].filter((c) => c.k === only) : [POOL[(2 * slot) % POOL.length], POOL[(2 * slot + 1) % POOL.length]];
  let posted = false;
  for (const C of list) for (const day of days) { const allowUae = uaeOk(env, C.k); // per-competition local: never module state
    const ev = await cupDay(env, C.k, day); if (ev.fmDead) out.push({ lg: C.k, day, skip: "cupday null" }); if (!ev.length) continue;
    const ko = ev.filter((e) => e.win);
    // 1) one post per decided tie with a popular team
    for (const e of ko) {
      const W = e.win === "h" ? e.home : e.away, L = e.win === "h" ? e.away : e.home, wid = e.win === "h" ? e.hid : e.aid;
      const qk = "q:" + e.id, qk2 = "q2:" + C.k + "|" + cupNorm(e.home) + "|" + cupNorm(e.away) + "|" + day; // source-agnostic dedupe: the same tie must not post twice if the source flips ESPN<->FotMob
      if (!C.all && !(popular(W) || popular(L))) continue;
      if (C.slugRe && !C.slugRe.test(e.slug || "")) continue;
      if (isBanned(`${e.home} ${e.away}`, allowUae)) { if (!dry) { await env.STATE.put(qk, "rule", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "rule", { expirationTtl: 2592000 }); } continue; } // never anything with UAE/Israel
      if (posted) break; // one post per run (50-subrequest limit; the next run takes the next tie)
      if (!dry && ((await env.STATE.get(qk)) || (await env.STATE.get(qk2)))) continue;
      if (!dry && now - Date.parse(e.date) > 4.5 * 3600000) { await env.STATE.put(qk, "old", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "old", { expirationTtl: 2592000 }); continue; } // user rule 2026-10-26: never post stale results (kickoff must be < 4.5h ago)
      if (/third-place|3rd-place/.test(e.slug || "")) { if (!dry) { await env.STATE.put(qk, "3rd", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "3rd", { expirationTtl: 2592000 }); } continue; } // a 3rd-place winner did not "qualify"
      const rAr = (C.rmap && C.rmap[e.slug]) || roundAr(e.slug), fin = rAr === "النهائي", rnd = rAr ? ` (${rAr})` : "";
      let nx = fin || String(wid).startsWith("fm") ? null : await nextMatch(env, C.k, wid, e.date); // FotMob ids have no ESPN schedule (and could collide with another team's ESPN id)
      if (nx && nx.opp && isBanned(nx.opp, allowUae)) nx = { banned: 1 }; // next opponent banned: no next-match line (never mention it)
      const mq = (x) => String(x || "").replace(/^(\d+)-(\d+)$/, "$1 مقابل $2"); // "8 مقابل 7": a bare "8-7" is drawn reversed (7-8) by Cloudinary's RTL text layer
      const how = e.pens ? `بركلات الترجيح ${mq(e.pens)} بعد التعادل ${e.agg ? `${e.agg} في مجموع المباراتين` : `${e.hs}-${e.as}`}` : e.ag ? `بقاعدة الهدف خارج الديار (${e.agg})` : e.agg ? `بمجموع المباراتين ${e.agg}` : "";
      const howC = e.agg && !e.pens && !e.ag ? `بمجموع المباراتين ${mq(e.agg)}` : how; // card text
      const so = (v) => (v !== "" && v != null ? ` (${v})` : "");
      const nxt = nx && nx.opp ? `🔜 المباراة القادمة في ${C.ar}:\n⚽ ${nx.home ? `${tr(W)} × ${tr(nx.opp)}` : `${tr(nx.opp)} × ${tr(W)}`}\n${DAYS_AR[new Date(Date.parse(nx.date) + 3600000).getUTCDay()]} ${new Date(Date.parse(nx.date) + 3600000).getUTCDate()} ${MON_DZ[new Date(Date.parse(nx.date) + 3600000).getUTCMonth()]}\n${times3(nx.date)}`
        : fin || (nx && nx.banned) ? "" : C.nx ? `🔜 ${C.nx}.` : "🔜 المنافس القادم يتحدد بالقرعة.";
      const head = fin ? `🏆 ${tr(W)} يتوج بلقب ${C.ar} على حساب ${tr(L)}` : `✅ ${tr(W)} يتأهل في ${C.ar}${rnd} على حساب ${tr(L)}`;
      const msg = await resolveCheap(`${head}${how ? " " + how : ""}\n\n${tr(e.home)} ${e.hs}${so(e.hso)}\n${tr(e.away)} ${e.as}${so(e.aso)}${e.pens ? "\n(ركلات الترجيح بين القوسين)" : ""}\n\n${nxt ? nxt + "\n\n" : ""}#[[${C.ar}]] #[[${tr(W)}]] ${TAIL}`, env);
      const job = { C: { k: C.k, ar: C.ar, logo: C.logo || CX_LOGO[C.k] || "cup", nx: C.nx || "" }, e, W, L, wid, rAr, fin, rnd, howC, nx, msg, t: Date.now() };
      if (dry || env.CUPS_X === "false") await cxCupJob(env, job, dry, out); // previews (and CUPS_X=false) render inline
      else { // live: queue the card; the cups slot (fresh invocation, own 50-subrequest budget) renders and publishes it within 15 min
        let Q = []; try { const qv = JSON.parse((await env.STATE.get("cxq")) || "[]"); if (Array.isArray(qv)) Q = qv; else await guardLog(env, "cxq_not_array", "cxq reset to []", ["cup"]); } catch { await guardLog(env, "cxq_corrupt", "cxq reset to []", ["cup"]); } // corrupt cxq must not abort the whole cup run (dedupe mark below must still be reached)
        Q.push(job); await env.STATE.put("cxq", JSON.stringify(Q.slice(-20)), { expirationTtl: 86400 });
        out.push({ kind: "queued", lg: C.k, id: e.id });
      }
      posted = true;
      if (!dry) { await env.STATE.put(qk, "1", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "1", { expirationTtl: 2592000 }); }
    }
  }
  return out;
}


// ---- Visual cup bracket (R16 -> final) from Wikipedia "NTeamBracket" templates; base kahwa_bracket (card-space/bracket_base.py) ----
// Posted ONCE per completed round (user rule 2026-10-26): when a round has every tie decided and that round wasn't posted yet.
const BR_SLOTS = {"r16_L0a": [63, 262, 114, 135], "r16_L0b": [63, 298, 114, 135], "r16_L1a": [63, 440, 114, 135], "r16_L1b": [63, 476, 114, 135], "r16_L2a": [63, 618, 114, 135], "r16_L2b": [63, 654, 114, 135], "r16_L3a": [63, 796, 114, 135], "r16_L3b": [63, 832, 114, 135], "qf_L0a": [220, 351, 100, 285], "qf_L0b": [220, 387, 100, 285], "qf_L1a": [220, 707, 100, 285], "qf_L1b": [220, 743, 100, 285], "sf_La": [367, 529, 94, 429], "sf_Lb": [367, 565, 94, 429], "r16_R0a": [1017, 262, 114, 945], "r16_R0b": [1017, 298, 114, 945], "r16_R1a": [1017, 440, 114, 945], "r16_R1b": [1017, 476, 114, 945], "r16_R2a": [1017, 618, 114, 945], "r16_R2b": [1017, 654, 114, 945], "r16_R3a": [1017, 796, 114, 945], "r16_R3b": [1017, 832, 114, 945], "qf_R0a": [860, 351, 100, 795], "qf_R0b": [860, 387, 100, 795], "qf_R1a": [860, 707, 100, 795], "qf_R1b": [860, 743, 100, 795], "sf_Ra": [713, 529, 94, 651], "sf_Rb": [713, 565, 94, 651], "f_a": [525, 529, 140, 610], "f_b": [525, 565, 140, 610], "champ": [540, 338, 214, 0]}; // key -> [name_cx, top_y, name_w, score_cx]
const BR_W = { r16: 185, qf: 165, sf: 125, f: 210, champ: 210 };
const BR_PAGES = { "uefa.champions": "UEFA Champions League knockout phase", "uefa.europa": "UEFA Europa League knockout phase",
  "uefa.europa.conf": "UEFA Conference League knockout phase", "caf.champions": "CAF Champions League knockout stage", "caf.confed": "CAF Confederation Cup knockout stage", "ita.coppa_italia": "Coppa Italia" };
// FIFA trigram ({{fb|XXX}}) -> English name, CAF + AFC national teams. RoundN brackets use codes, not names; unknown codes fall back to the code itself.
const FB3 = { ALG: "Algeria", ANG: "Angola", BEN: "Benin", BFA: "Burkina Faso", BDI: "Burundi", CMR: "Cameroon", CPV: "Cape Verde", CTA: "Central African Republic", COM: "Comoros", CGO: "Congo", COD: "DR Congo", DRC: "DR Congo", DJI: "Djibouti", EGY: "Egypt", EQG: "Equatorial Guinea", ERI: "Eritrea", SWZ: "Eswatini", ETH: "Ethiopia", GAB: "Gabon", GAM: "Gambia", GHA: "Ghana", GUI: "Guinea", GNB: "Guinea-Bissau", CIV: "Ivory Coast", KEN: "Kenya", LBR: "Liberia", LBY: "Libya", MAD: "Madagascar", MWI: "Malawi", MLI: "Mali", MTN: "Mauritania", MRI: "Mauritius", MAR: "Morocco", MOZ: "Mozambique", NAM: "Namibia", NIG: "Niger", NER: "Niger", NGA: "Nigeria", RWA: "Rwanda", STP: "Sao Tome and Principe", SEN: "Senegal", SEY: "Seychelles", SLE: "Sierra Leone", SOM: "Somalia", RSA: "South Africa", SSD: "South Sudan", SDN: "Sudan", TAN: "Tanzania", TOG: "Togo", TUN: "Tunisia", UGA: "Uganda", ZAM: "Zambia", ZIM: "Zimbabwe", CHA: "Chad", LES: "Lesotho", BOT: "Botswana",
  AFG: "Afghanistan", AUS: "Australia", BHR: "Bahrain", BAN: "Bangladesh", BHU: "Bhutan", BRU: "Brunei", CAM: "Cambodia", CHN: "China", TPE: "Chinese Taipei", GUM: "Guam", HKG: "Hong Kong", IND: "India", IDN: "Indonesia", INA: "Indonesia", IRN: "Iran", IRQ: "Iraq", JPN: "Japan", JOR: "Jordan", KOR: "South Korea", PRK: "North Korea", KUW: "Kuwait", KGZ: "Kyrgyzstan", LAO: "Laos", LBN: "Lebanon", MAC: "Macau", MAS: "Malaysia", MDV: "Maldives", MNG: "Mongolia", MYA: "Myanmar", NEP: "Nepal", OMA: "Oman", PAK: "Pakistan", PLE: "Palestine", PHI: "Philippines", QAT: "Qatar", KSA: "Saudi Arabia", SIN: "Singapore", SRI: "Sri Lanka", SYR: "Syria", TJK: "Tajikistan", THA: "Thailand", TLS: "Timor-Leste", TKM: "Turkmenistan", UAE: "United Arab Emirates", UZB: "Uzbekistan", VIE: "Vietnam", YEM: "Yemen" };
// RoundN brackets ({{#invoke:RoundN|N16 ...}}): positional rows "|date – stadium |{{fb|XXX}}|score|{{fb|YYY}}|score", R16 (8) + QF (4) + SF (2) + F (1) [+ 3rd-place row]. Returns the same [side, side] rows as parseBracket; the 3rd-place row is dropped (no bracket slot, never posted). Winners are derived from the scores (shootout in parens decides); unplayed/unknown teams stay as empty names so round alignment never shifts.
function parseRoundN(w) {
  const m = w.match(/\{\{#invoke:RoundN\|N(\d+)/i); if (!m) return null;
  const i = m.index; let depth = 0, j = i;
  for (; j < w.length; j++) { if (w.startsWith("{{", j)) { depth++; j++; } else if (w.startsWith("}}", j)) { depth--; j++; if (!depth) break; } }
  if (depth) return null;
  const t = w.slice(i, j + 1).replace(/<!--[\s\S]*?-->/g, "");
  const rows = [];
  for (const line of t.split("\n")) {
    if ((line.match(/\{\{\s*fb(?:-rt)?\s*\|/gi) || []).length < 2) continue;
    // protect the "|" inside {{fb|XXX}} (and strip [[..|..]] links) so the field split below does not break the template
    const f = line.replace(/\[\[[^\]]*\]\]/g, "").replace(/\{\{\s*(?:pso|aet)\s*\}\}/gi, "").replace(/\{\{\s*fb(?:-rt)?\s*\|\s*([A-Za-z]{3})\s*[^}]*\}\}/gi, (_, c) => `@@FB${c.toUpperCase()}@@`).split("|").map((x) => x.trim());
    const code = (cell) => { const c = (cell || "").match(/@@FB([A-Z]{3})@@/); return c ? c[1] : ""; };
    const c1 = code(f[2]), c2 = code(f[4]);
    const sc = (s) => { const mm = (s || "").trim().match(/^(\d+)\s*(?:\(\s*(\d+)\s*\))?\s*$/); return mm ? { g: +mm[1], p: mm[2] == null ? null : +mm[2], s: (s || "").trim().replace(/\s+/g, " ") } : { g: null, p: null, s: (s || "").trim() }; };
    const s1 = sc(f[3]), s2 = sc(f[5]);
    const win = (a, b) => (a.p != null && b.p != null ? a.p > b.p : a.g != null && b.g != null ? a.g > b.g : false);
    rows.push([{ t: c1 ? (FB3[c1] || c1) : "", w: win(s1, s2), s: s1.s }, { t: c2 ? (FB3[c2] || c2) : "", w: win(s2, s1), s: s2.s }]);
  }
  if (!rows.length) return null;
  if (/3rdplace\s*=\s*yes/i.test(t) && rows.length % 2 === 0) rows.pop();
  return rows;
}
function parseBracket(w) {
  const i = w.search(/\{\{\s*\d+TeamBracket/); if (i < 0) return parseRoundN(w); // no NTeamBracket: AFCON / Asian Cup use {{#invoke:RoundN|N16 ...}}
  let depth = 0, j = i; for (; j < w.length; j++) { if (w.startsWith("{{", j)) { depth++; j++; } else if (w.startsWith("}}", j)) { depth--; j++; if (!depth) break; } }
  const t = w.slice(i, j + 1).replace(/<!--[\s\S]*?-->/g, "");
  if (/\|\s*RD\d+-team\d+\s*=/.test(t)) { // named-parameter style (e.g. 8TeamBracket-2Leg)
    const clean = (v) => { v = v || ""; for (let k = 0; k < 4; k++) v = v.replace(/\{\{\s*nowrap\s*\|((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/gi, "$1"); return v.replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "").trim(); };
    const P = {}; for (const m of t.matchAll(/^[ \t]*\|[ \t]*(RD\d+-(?:team|score)[\w-]*)[ \t]*=[ \t]*(.*)$/gm)) P[m[1]] = m[2]; // [ \t] (not \s): \s swallows the newline, so an empty value captured the whole next line as the score/team
    const out = [];
    for (let r = 1; P[`RD${r}-team1`] !== undefined || P[`RD${r}-team01`] !== undefined; r++)
      for (let k = 1; ; k += 2) {
        const key = (n) => (P[`RD${r}-team${n}`] !== undefined ? n : String(n).padStart(2, "0"));
        if (P[`RD${r}-team${key(k)}`] === undefined) break;
        const side = (n) => { const raw = P[`RD${r}-team${key(n)}`] || "", sc = P[`RD${r}-score${key(n)}-agg`] ?? P[`RD${r}-score${key(n)}`] ?? "";
          return { t: clean(raw).replace(/'''/g, "").replace(/\s*\(.*?\)\s*/g, "").trim(), w: raw.includes("'''"), s: clean(sc).replace(/'''/g, "").trim() }; };
        out.push([side(k), side(k + 1)]);
      }
    return out;
  }
  const seeds = /\|\s*seeds\s*=\s*(y|yes)/i.test(t), above = /\|\s*above\s*=\s*(y|yes)/i.test(t);
  const rows = [];
  for (let line of t.split("\n")) {
    if (!/^\s*\|/.test(line) || /^\s*\|[^|]*=/.test(line.replace(/\[\[[^\]]*\]\]|\{\{[^}]*\}\}/g, ""))) continue;
    line = line.replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "");
    const f = line.trim().replace(/^\|/, "").split("|").map((x) => x.trim()); if (above) f.shift(); else if (f[0] === "") f.shift();
    const per = f.length / 2; if (per < 2 || per !== Math.floor(per)) continue;
    const side = (k) => { const a = f.slice(k * per, (k + 1) * per), nm = a[seeds ? 1 : 0] || "", sc = a.slice(seeds ? 2 : 1);
      return { t: nm.replace(/'''/g, "").replace(/\s*\(.*?\)\s*/g, "").trim(), w: nm.includes("'''"), s: (sc[sc.length - 1] || "").replace(/'''/g, "").replace(/\s+/g, " ").trim() }; };
    rows.push([side(0), side(1)]);
  }
  return rows;
}
async function bracketRun__0(env, dry = false, only = null, y0f = null) {
  const out = [], d = new Date(), y0 = y0f || (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);
  const dzb = cxDZ(Date.now()), brOn = (c) => { const F = BR_FIXED[c.k]; return F ? cxFlag(env, F.flag) && (only || (dzb >= F.from && dzb <= F.to)) : !!BR_PAGES[c.k]; };
  for (const C of [...CUPS, ...CUPS_WIN.filter((c) => BR_FIXED[c.k])].filter((c) => brOn(c) && (!only || c.k === only))) { const allowUae = uaeOk(env, C.k); // per-competition local: never module state
    let w = "";
    try { const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(BR_FIXED[C.k] ? BR_FIXED[C.k].title : `${y0}–${String(y0 + 1).slice(2)} ${BR_PAGES[C.k]}`)}&prop=wikitext&format=json&redirects=1&formatversion=2`, EH)).json(); w = j.parse?.wikitext || ""; } catch { continue; }
    const rows = parseBracket(w); if (!rows || rows.length < 7) continue;
    if (rows.some((m) => m.some((x) => isBanned(x.t || "", allowUae)))) { out.push({ lg: C.k, skip: "banned team in bracket" }); continue; } // UAE/Israel: whole bracket skipped
    const last = rows.slice(-15), n = last.length;
    const R = n >= 15 ? { r16: last.slice(0, 8), qf: last.slice(8, 12), sf: last.slice(12, 14), f: last[14] } : { r16: [], qf: last.slice(-7, -3), sf: last.slice(-3, -1), f: last[last.length - 1] };
    const done = (list) => list.length > 0 && list.every((m) => m[0].t && m[1].t && (m[0].w || m[1].w));
    const rounds = [["r16", R.r16], ["qf", R.qf], ["sf", R.sf], ["f", [R.f]]].filter(([, l]) => done(l)).map(([k]) => k);
    if (!rounds.length) continue;
    const sig = rounds.join(","), sk = `br:${C.k}:${y0}`;
    if (!dry && (await env.STATE.get(sk)) === sig) continue; // already posted after this round
    const put = [];
    const place = (round, list, per) => list.forEach((m, i) => { const sd = i < per ? "R" : "L", k = i % per;
      m.forEach((x, ab) => x.t && put.push({ key: round === "sf" ? `sf_${sd}${ab ? "b" : "a"}` : `${round}_${sd}${k}${ab ? "b" : "a"}`, w: BR_W[round], x })); });
    place("r16", R.r16, 4); place("qf", R.qf, 2); place("sf", R.sf, 1);
    R.f.forEach((x, ab) => x.t && put.push({ key: ab ? "f_b" : "f_a", w: BR_W.f, x }));
    const champ = R.f.find((x) => x.w && x.t); if (champ) put.push({ key: "champ", w: BR_W.champ, x: { ...champ, s: "" }, c: true });
    const names = (await resolveCheap(put.map((p) => tr(p.x.t)).join("\n"), env)).split("\n");
    const IL = []; xl(IL, C.ar, 32, "FFFFFF", "north", 0, 150);
    if (CAF_LG.has(C.k) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[C.k], 170, "north", 0, 700));
    const vy = (ty, sz) => ty + Math.max(0, Math.round((36 - sz * 1.55) / 2));
    const BR_SHORT = { "باريس سان جيرمان": "باريس س.ج", "ماميلودي صنداونز": "صنداونز", "أتلتيكو مدريد": "أتلتيكو", "بايرن ميونخ": "بايرن", "الترجي الرياضي التونسي": "الترجي", "الأهلي المصري": "الأهلي", "الزمالك المصري": "الزمالك", "النهضة البركانية": "نهضة بركان", "الوداد الرياضي": "الوداد", "الرجاء الرياضي": "الرجاء", "توتنهام هوتسبير": "توتنهام", "سبورتينغ لشبونة": "سبورتينغ", "نيوكاسل يونايتد": "نيوكاسل", "مانشستر يونايتد": "مان يونايتد", "مانشستر سيتي": "مان سيتي", "باير ليفركوزن": "ليفركوزن", "بوروسيا دورتموند": "دورتموند", "مولودية الجزائر": "المولودية", "اتحاد العاصمة": "اتحاد العاصمة", "شباب بلوزداد": "بلوزداد", "شبيبة القبائل": "الشبيبة" };
    const shortNm = (n) => { n = BR_SHORT[n] || n; if ([...n].length > 15) { const w = n.split(" "); n = w.length > 2 ? w.slice(0, 2).join(" ") : n; } return n; };
    put.forEach((p, i) => { const [cx, ty, nw, scx] = BR_SLOTS[p.key], nm = p.c ? names[i] : shortNm(names[i]);
      if (p.c) { const sz = Math.max(16, Math.min(26, Math.floor((nw - 8) / (0.52 * Math.max(1, [...nm].length))))); xl(IL, nm, sz, "0A0A14", "north", cx - 540, ty + Math.max(0, Math.round((36 - sz * 1.55) / 2))); return; }
      const sz = Math.max(10, Math.min(17, Math.floor((nw - 10) / (0.56 * Math.max(1, [...nm].length)))));
      xl(IL, nm, sz, p.x.w ? "FFFFFF" : p.x.s ? "8A93A6" : "FFFFFF", "north", cx - 540, vy(ty, sz));
      if (p.x.s) { const sv = p.x.s.replace(/\s*\(.*$/, ""), ss = sv.length > 2 ? 13 : 18; xl(IL, sv, ss, p.x.w ? "FFD400" : "8A93A6", "north", scx - 540, vy(ty, ss)); } });
    { const pa = (R.f[0].s.match(/\((\d+)\)/) || [])[1], pb = (R.f[1].s.match(/\((\d+)\)/) || [])[1];
      if (pa && pb) xl(IL, `ركلات الترجيح ${Math.max(+pa, +pb)} مقابل ${Math.min(+pa, +pb)}`, 20, "FFD400", "north", 0, BR_SLOTS.f_b[1] + 48); }
    const RN = { r16: "ثمن النهائي", qf: "ربع النهائي", sf: "نصف النهائي", f: "النهائي" }, lastR = rounds[rounds.length - 1];
    const block = (title, list) => list.filter((m) => m[0].t && m[1].t).length ? `${title}:\n` + list.filter((m) => m[0].t && m[1].t).map((m) => `${m[0].w ? "✅ " : ""}${tr(m[0].t)} ${m[0].s} - ${m[1].s} ${tr(m[1].t)}${m[1].w ? " ✅" : ""}`.replace(/ {2,}/g, " ")).join("\n") : "";
    const txt = [block("ثمن النهائي", R.r16), block("ربع النهائي", R.qf), block("نصف النهائي", R.sf), block("النهائي", [R.f])].filter(Boolean).join("\n\n");
    const head = champ ? `🏆 ${tr(champ.t)} بطل ${C.ar}` : `🗺️ خريطة ${C.ar} بعد نهاية ${RN[lastR]}`;
    const msg = await resolveCheap(`${head}\n\n${txt}\n\n#[[${C.ar}]] ${TAIL}`, env);
    const bimg = await xurlBig(n >= 15 ? "bracket" : "bracket8", IL, env);
    const pubOk = await cxPublish(env, "bracket", msg, bimg, dry ? "" : "@card", dry, out, { lg: C.k }, false, allowUae); // 9:16 made only if the story plan accepts it
    if (!dry && pubOk) await env.STATE.put(sk, sig, { expirationTtl: 31536000 }); // record the round only if it actually went out (a cap-refused round retries next tick; the champion map must not be lost)
  }
  return out;
}

async function fixturesRun(env, dry = false) {
  const out = [], now = new Date(), day = ymd(now), fk = "fx:" + day;
  if (!dry && env.FIXTURES_CARD !== "true") { try { out.push({ fpDaily: await fpDaily(env) }); } catch {} return out; } // audit 2026-10-28: big-match day (story cap 15) + feed-plan mega windows still need the 07:00 fixture fetch // user 2026-10-26/27: no fixtures photo card (replaced by the fixtures reel)
  if (!dry && (await env.STATE.get(fk))) return out;
  const blocks = [], all = []; let total = 0;
  for (const L of ESPN_LG) {
    let ev = (await espnEvents(env, L.k, day, 1800)).filter((e) => ymd(new Date(e.date)) === day && e.home && e.away);
    ev.sort((a, b) => (b.pop || popular(b.home) || popular(b.away)) - (a.pop || popular(a.home) || popular(a.away)) || a.date.localeCompare(b.date));
    ev = ev.slice(0, Math.max(0, 22 - total)); if (!ev.length) continue; total += ev.length;
    ev.sort((a, b) => a.date.localeCompare(b.date)); all.push(...ev);
    blocks.push(`🏆 ${L.ar}\n` + ev.map((e) => `⚽ ${tr(e.home)} × ${tr(e.away)}\n${times3(e.date)}`).join("\n"));
  }
  if (!blocks.length) return out;
  const head = `📅 أبرز مباريات اليوم ${DAYS_AR[now.getUTCDay()]} ${now.getUTCDate()} ${MON_DZ[now.getUTCMonth()]} ${now.getUTCFullYear()}`;
  const msg = await resolveCheap(`${head}\n\n${blocks.join("\n\n")}\n\n#أبرز_مباريات_اليوم ${TAIL}`, env);
  const pk = (e) => (popular(e.home) || popular(e.away) ? 2 : 0) + (e.pop ? 1 : 0);
  const pick = all.slice().sort((a, b) => pk(b) - pk(a)).slice(0, 6).sort((a, b) => a.date.localeCompare(b.date));
  const nm = (await resolveCheap(pick.map((e) => `${tr(e.home)} × ${tr(e.away)}`).join("\n"), env)).split("\n");
  const IL = []; xl(IL, `${DAYS_AR[now.getUTCDay()]} ${now.getUTCDate()} ${MON_DZ[now.getUTCMonth()]} ${now.getUTCFullYear()}`, 40, "FFFFFF", "north", 0, 212);
  const step = pick.length ? Math.min(118, Math.floor(650 / pick.length)) : 0;
  pick.forEach((e, i) => {
    xl(IL, nm[i], csz(nm[i], 900, 40), "FFFFFF", "north", 0, 300 + i * step);
    xl(IL, `غرينتش ${hhmm(e.date, 0)}`, 34, "FFD400", "north", 0, 300 + i * step + 50); xl(IL, `الجزائر ${hhmm(e.date, 1)}`, 24, "DDE2F0", "north", 290, 300 + i * step + 56); xl(IL, `السعودية ${hhmm(e.date, 3)}`, 24, "DDE2F0", "north", -290, 300 + i * step + 56);
  });
  if (!dry && all.some((e) => isTopMatch(e.home, e.away))) await spBig(env); // big-match day -> 15 stories
  await send2(env, "fixtures", msg, dry, out, await xurlBig("fixtures", IL));
  if (!dry) await env.STATE.put(fk, "1", { expirationTtl: 172800 });
  return out;
}

async function coachOf(env, team) {
  const k = "coach2:" + team; const c = await env.STATE.get(k); if (c !== null) return c;
  let name = "";
  try {
    const H = { headers: { "user-agent": "KahwaBot/1.0 (monobb558@gmail.com)" } };
    // national teams: the "<team> football club" search returns "List of football clubs in ..." (no manager) — try the national-team page first
    const isNT = (() => { try { return !!NAT_ISO[teamKey(team).k]; } catch { return false; } })();
    const queries = isNT ? [team + " national football team", team + " football club"] : [team + " football club"];
    for (const q of queries) {
      if (name) break;
      const s = await (await fetch(`https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=3&srsearch=${encodeURIComponent(q)}`, H)).json();
      const hit = (s.query?.search || []).find((x) => !/^List of/i.test(x.title));
      const title = hit?.title;
      if (!title) continue;
      const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&format=json&prop=wikitext&section=0&redirects=1&page=${encodeURIComponent(title)}`, H)).json();
      const m = (j.parse?.wikitext?.["*"] || "").match(/\|\s*(?:manager|head ?coach|coach)\s*=\s*([^\n]*)/i);
      if (m) { const l = m[1].match(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/); name = (l ? l[1] : m[1].replace(/<[^>]*>|\{\{[^}]*\}\}/g, "")).replace(/\s*\(.*?\)\s*/g, "").trim(); }
    }
  } catch {}
  if (name.length > 40 || /[{}|=]/.test(name)) name = "";
  await env.STATE.put(k, name, { expirationTtl: name ? 259200 : 21600 });
  return name;
}
const POSRANK = { G: 0, D: 1, M: 2, F: 3 };
const POSGRP_AR = ["حراسة", "دفاع", "وسط", "هجوم"];
const groupedLines = (lines, xi) => { const out = []; let g = -1; lines.forEach((ln, i) => { const gi = POSRANK[xi[i].pos] ?? 3; if (gi !== g) { g = gi; out.push(`— ${POSGRP_AR[gi]} —`); } out.push(ln); }); return out.join("\n"); };
const FMUA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));
async function fotmobReferee(env, home, away, dateYmd) { // -> {name, country, cc} | null; FotMob (free, no key); cached per match in KV 48h; fail-closed null
  const hk = teamKey(home).k, ak = teamKey(away).k;
  if (!hk || !ak) return null;
  const key = `ref:${hk}::${ak}:${dateYmd}`;
  try { const c = await env.STATE.get(key); if (c) { const j = JSON.parse(c); return j && j.name ? j : null; } } catch {}
  let ref = null, refErr = false; // wg32-F02: a transient FotMob failure must not abort the other dates nor be cached as a 48h miss
  for (const d of [dateYmd, ymdShift(dateYmd, 1), ymdShift(dateYmd, -1)]) {
    try {
      const j = await (await fetch(`https://www.fotmob.com/api/data/matches?date=${d}`, FMUA)).json();
      let mid = null;
      for (const lg of (j?.leagues || [])) { for (const m of (lg.matches || [])) { const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k; if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) { mid = m.id; break; } } if (mid) break; } // either orientation (a source may list home/away swapped)
      if (!mid) continue;
      const det = await (await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA)).json();
      const r = det?.content?.matchFacts?.infoBox?.Referee;
      if (r?.text) ref = { name: r.text, country: r.country || "", cc: r.countryCode || "" };
      break;
    } catch { refErr = true; }
  }
  if (ref || !refErr) { try { await env.STATE.put(key, JSON.stringify(ref || { miss: 1 }), { expirationTtl: 172800 }); } catch {} }
  return ref;
}
async function refereeLine(env, home, away, dateYmd) { // -> "⚽ الحكم: سيموني سوزا (إيطاليا)" | ""; fail-closed: omitted when the name cannot be rendered in Arabic
  const ref = await fotmobReferee(env, home, away, dateYmd);
  if (!ref || !ref.name) return "";
  const raw = `⚽ الحكم: ${pl(ref.name, ref.country || "")}${ref.country ? ` (${tr(ref.country)})` : ""}`;
  const line = await resolve(raw, env);
  if (!line || /\{\{/.test(line) || /[A-Za-z]/.test(line)) return "";
  return line;
}
async function lineupRun(env, dry = false) {
  const out = [], day = ymd(new Date());
  for (const L of ESPN_LG.filter((x) => !x.src)) {
    const ev = await espnEvents(env, L.k, day);
    for (const e of ev) {
      const mins = (Date.parse(e.date) - Date.now()) / 60000;
      if (e.st !== "pre" || mins > 75 || mins < -5 || !(popular(e.home || "") || popular(e.away || ""))) continue;
      if (!dry && (await env.STATE.get("lu:" + e.id))) continue;
      const eid = String(e.id).startsWith("fm") ? await espnIdFor(env, L.k, day, e.home, e.away) : e.id; // FotMob-first (2026-11-16): lineups still come from the ESPN summary, so resolve the ESPN event id on demand
      if (!eid) continue;
      let j; try { j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/summary?event=${eid}`, EH)).json(); } catch { continue; }
      const ro = (j.rosters || []).map((r) => ({ team: r.team?.displayName, home: r.homeAway === "home", f: r.formation, xi: (r.roster || []).filter((p) => p.starter).map((p) => ({ n: p.athlete?.displayName, j: p.jersey, pos: (p.athlete?.position || {}).abbreviation || "" })) }));
      if (ro.length !== 2 || ro.some((r) => r.xi.length !== 11)) continue;
      ro.sort((a, b) => b.home - a.home);
      for (const r of ro) { r.xi.sort((a, b) => (POSRANK[a.pos] ?? 9) - (POSRANK[b.pos] ?? 9) || (a.j || 99) - (b.j || 99)); r.coach = await coachOf(env, r.team); }
      const side = (r, ic) => `${ic} ${tr(r.team)}${r.f ? ` (${r.f})` : ""}:\n${r.xi.map((p) => `${p.j}. ${pl(p.n, r.team)}`).join("، ")}${r.coach ? `\n🎽 المدرب: ${pl(r.coach, r.team)}` : ""}`;
      const refLine = await refereeLine(env, ro[0].team, ro[1].team, ymd(new Date(e.date))); // owner 2026-11-15: referee on the lineup caption (FotMob)
      const msg = await resolveCheap(`📋 التشكيلة الرسمية | ${tr(ro[0].team)} × ${tr(ro[1].team)}\n🏆 ${L.ar}\n\n${side(ro[0], "🔵")}\n\n${side(ro[1], "⚪")}${refLine ? `\n\n${refLine}` : ""}\n\n${times3(e.date)}\n\n#[[${tr(ro[0].team)}]] #[[${tr(ro[1].team)}]] #[[${L.ar}]] #التشكيلة_الرسمية ${TAIL}`, env);
      const im = (await resolveCheap([tr(ro[0].team), tr(ro[1].team), ro[0].xi.map((p) => `${p.j}. ${pl(p.n, ro[0].team)}`).join("\n"), ro[1].xi.map((p) => `${p.j}. ${pl(p.n, ro[1].team)}`).join("\n"), ro[0].coach ? pl(ro[0].coach, ro[0].team) : "-", ro[1].coach ? pl(ro[1].coach, ro[1].team) : "-"].join("\n@@\n"), env)).split("\n@@\n");
      const IL = []; const LR = (f) => (f ? " \u202A" + f + "\u202C" : "");
      xl(IL, L.ar, 32, "FFD400", "north", 0, 152); // competition name (owner 2026-11-14: world-class cards carry it)
      const flagL = async (team, gx, y) => { const cr = await crestFor(env, team); if (!cr) return; IL.push(cr.flag ? `l_fetch:${b64u(cr.u)},w_84,h_56,c_fit,r_6/fl_layer_apply,g_north,x_${gx},y_${y}` : `l_fetch:${b64u(cr.u)},w_84,h_84,c_pad,b_rgb:00000000/fl_layer_apply,g_north,x_${gx},y_${y}`); };
      await flagL(ro[0].team, 270, 176); await flagL(ro[1].team, -270, 176);
      xl(IL, `${im[0]}${LR(ro[0].f)}`, csz(im[0], 380, 40), "FFD400", "north_east", 80, 240); xl(IL, `${im[1]}${LR(ro[1].f)}`, csz(im[1], 380, 40), "FFD400", "north_west", 80, 240);
      xl(IL, groupedLines(im[2].split("\n"), ro[0].xi), 24, "FFFFFF", "north_east", 80, 295, "_left_line_spacing_-8"); xl(IL, groupedLines(im[3].split("\n"), ro[1].xi), 24, "FFFFFF", "north_west", 80, 295, "_right_line_spacing_-8");
      if (ro[0].coach) xl(IL, `المدرب: ${im[4]}`, csz(im[4] + "xxxxxxx", 420, 32), "FFD400", "north_east", 80, 908);
      if (ro[1].coach) xl(IL, `المدرب: ${im[5]}`, csz(im[5] + "xxxxxxx", 420, 32), "FFD400", "north_west", 80, 908);
      xl(IL, `الجزائر ${hhmm(e.date, 1)} | غرينتش ${hhmm(e.date, 0)} | السعودية ${hhmm(e.date, 3)}`, 24, "FFFFFF", "north", 0, 958);
      if (CAF_LG.has(L.k) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[L.k], 88, "north_west", 378, 46)); // official competition logo between the KAHWA badge and the title
      CAP_EXEMPT = isTopMatch(e.home, e.away); const topLu = CAP_EXEMPT, n0 = out.length;
      CAP_TIER = topLu ? "B" : "D"; // second-tier lineups are the first thing dropped near the daily cap
      let luPosted = false; // true only when send2 actually posted (out grew AND it returned normally)
      try { await send2(env, "lineup", msg, dry, out, await xurlBig("lineup", IL)); luPosted = out.length > n0; } catch { if (out.length > n0) out.pop(); try { await guardLog(env, "lineup_send2_throw", msg, ["lineup"]); } catch {} } finally { CAP_EXEMPT = false; CAP_TIER = ""; } // wg32-F01: a throwing send2 must not leak CAP_EXEMPT/CAP_TIER into the next tick, nor kill the rest of the tick
      if (!dry && topLu && luPosted) await env.STATE.put(luKey(ro[0].team, ro[1].team), "1", { expirationTtl: 6 * 3600 }); // -> its kickoff card is skipped
      if (!dry && topLu && luPosted && env.ENABLED2 === "true") { try { await postStory(env, { kind: "lineup", big: true, until: Date.parse(e.date) + 10 * 60000 }, msg.split("\n")[0], out[out.length - 1].image); } catch {} }
      if (!dry && luPosted) await env.STATE.put("lu:" + e.id, "1", { expirationTtl: 172800 }); // wg32-F03 + wg33-F02 (same defect): mark done only when the lineup actually posted, so a cap-dropped lineup is retried on later ticks
      if (dry) return out;
    }
  }
  return out;
}

// TV-style top scorers card (v2, approved 2026-10-26): one card per big league, posted right after its round ends (with the table)
const LG_LOGO = { "eng.1": 23, "esp.1": 15, "ita.1": 12, "ger.1": 10, "fra.1": 9, "uefa.champions": 2 };
const b64u = (u) => btoa(u).replace(/\+/g, "-").replace(/\//g, "_");
async function scorersCard(env, L, dry, out) {
  if (!LG_LOGO[L.k]) return;
  let top = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/statistics`, EH)).json();
    top = ((j.stats || []).find((c) => c.name === "goalsLeaders")?.leaders || []).filter((l) => l.athlete?.displayName && l.athlete.team?.id).slice(0, 5);
  } catch {}
  if (top.length < 5) return;
  const rk = []; top.forEach((l, i) => rk.push(i && Math.round(l.value) === Math.round(top[i - 1].value) ? rk[i - 1] : i + 1));
  const names = (await resolveCheap(top.map((l) => `${pl(l.athlete.displayName, l.athlete.team.displayName)}|${tr(l.athlete.team.displayName)}`).join("\n"), env)).split("\n").map((x) => x.split("|"));
  if (names.length !== 5 || names.some((n) => n.length !== 2 || /[A-Za-z]/.test(n.join("")))) return; // clean Arabic only
  const d = new Date(), sub = `${L.ar} · حتى ${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const fitS = (s, w, max) => Math.max(28, Math.min(max, Math.floor(w / (0.5 * Math.max(1, [...s].length)))));
  const IL = [], img = (u, w, g, x, y) => IL.push(`l_fetch:${b64u(u)},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const num = (n, size, col, cx, y) => xl(IL, String(n), size, col, "north_west", Math.round(cx - 0.29 * size * String(n).length), y);
  const crest = (l) => `https://a.espncdn.com/i/teamlogos/soccer/500/${l.athlete.team.id}.png`;
  img(`https://a.espncdn.com/i/leaguelogos/soccer/500-dark/${LG_LOGO[L.k]}.png`, 150, "north_east", 60, 150);
  xl(IL, sub, fitS(sub, 620, 38), "FFD400", "north_east", 230, 232);
  const g0 = Math.round(top[0].value);
  img(crest(top[0]), 210, "north_east", 90, 385);
  xl(IL, names[0][0], fitS(names[0][0], 460, 70), "140A28", "north_east", 360, 405);
  xl(IL, names[0][1], 40, "3C1E46", "north_east", 360, 500);
  num(g0, 170, "140A28", 205, 360);
  const lab = g0 === 1 ? "هدف" : g0 === 2 ? "هدفان" : g0 <= 10 ? "أهداف" : "هدفًا";
  xl(IL, lab, 40, "140A28", "north_west", Math.round(205 - 0.27 * 40 * lab.length), 565);
  for (let i = 1; i < 5; i++) { const y = 670 + (i - 1) * 150, l = top[i];
    num(rk[i], 48, "140A28", 980, y + 36);
    img(crest(l), 96, "north_east", 164, y + 17);
    xl(IL, names[i][0], fitS(names[i][0], 430, 50), "FFFFFF", "north_east", 290, y + 5);
    xl(IL, names[i][1], 32, "BEC3E1", "north_east", 290, y + 72);
    num(Math.round(l.value), 70, "FFFFFF", 200, y + 22); }
  const lines = top.map((l, i) => `${["🥇", "🥈", "🥉"][rk[i] - 1] || rk[i] + "."} ${names[i][0]} (${names[i][1]}) - ${goalsAr(Math.round(l.value))}`);
  const msg = `⚽ ترتيب هدافي ${L.ar}\n\n${lines.join("\n")}\n\n#[[${L.ar}]] #ترتيب_الهدافين ${TAIL}`;
  if (SC_CAPTURE) { const im = await xurlBig("br/scorers2_base", IL); SC_CAPTURE.res = { image: im, lead: `⚽ هداف المسابقة: ${names[0][0]} (${names[0][1]}) - ${goalsAr(g0)}`, msg }; return; } // album capture (no post)
  await send2(env, "scorers", (await resolveCheap(msg, env)), dry, out, await xurlBig("br/scorers2_base", IL));
}
async function standingsRun(env, dry = false, force = false) {
  const out = [], now = Date.now(), yest = ymd(new Date(now - 86400000)), today = ymd(new Date(now)), tom = ymd(new Date(now + 86400000));
  for (const L of ESPN_LG.filter((x) => x.dom || x.k === "uefa.champions")) {
    if (env.TABLE_V2 === "true" && T2_COMPS.some((c) => c.lg === L.k)) continue; // table card v2 owns this competition
    const ev = await espnEvents(env, L.k, `${yest}-${tom}`, 3000);
    const playedY = ev.some((e) => ymd(new Date(e.date)) === yest && e.st === "post");
    const upcoming = ev.some((e) => [today, tom].includes(ymd(new Date(e.date))));
    if (!force && (!playedY || upcoming)) continue;
    const sk = `st:${L.k}:${yest}`; if (!dry && (await env.STATE.get(sk))) continue;
    let rows = [];
    if (L.src === "tsdb") { // full Algerian table from English Wikipedia's season article (Sports table module)
      const y0 = new Date(now).getUTCMonth() >= 6 ? new Date(now).getUTCFullYear() : new Date(now).getUTCFullYear() - 1;
      try {
        const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(`${y0}–${String(y0 + 1).slice(2)} Algerian Ligue Professionnelle 1`)}&prop=wikitext&format=json&redirects=1&formatversion=2`, EH)).json();
        const w = j.parse?.wikitext || "", i = w.indexOf("Sports table"); if (i < 0) continue;
        const t = w.slice(i, i + 9000);
        const upd = Date.parse((t.match(/\|update\s*=\s*([^\n|<]+)/) || [])[1] || "");
        if (!force && !(upd >= Date.parse(yest.slice(0, 4) + "-" + yest.slice(4, 6) + "-" + yest.slice(6, 8)))) continue; // wiki not updated yet, retry later
        const order = ((t.match(/\|team_order\s*=\s*([^\n]+)/) || [])[1] || "").split(",").map((x) => x.trim()).filter(Boolean);
        const num = (k, c) => +((t.match(new RegExp(`\\|${k}_${c}\\s*=\\s*(\\d+)`)) || [])[1] || 0);
        rows = order.map((c, r) => { const wn = num("win", c), dr = num("draw", c), ls = num("loss", c);
          const nm = ((t.match(new RegExp(`\\|name_${c}\\s*=\\s*\\[\\[([^\\]|]+)`)) || [])[1] || c).trim();
          return { t: nm, p: 3 * wn + dr, g: wn + dr + ls, d: num("gf", c) - num("ga", c), r: r + 1 }; });
      } catch { continue; }
    } else {
      let j; try { j = await (await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${L.k}/standings`, EH)).json(); } catch { continue; }
      const en = j.children?.[0]?.standings?.entries || [];
      const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
      rows = en.map((e) => ({ t: e.team?.displayName, p: st(e, "points"), g: st(e, "gamesPlayed"), d: st(e, "pointDifferential"), r: st(e, "rank") }))
        .sort((a, b) => (a.r || 99) - (b.r || 99) || b.p - a.p || b.d - a.d);
    }
    if (!rows.length) continue;
    const medal = (i) => ["🥇", "🥈", "🥉"][i] || `${i + 1}.`;
    const pts = (n) => (n === 2 ? "نقطتان" : n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`); // wg33-F03: dual for 2, as t2pts (L3158) and goalsAr already do
    const lines = rows.map((r, i) => `${medal(i)} ${tr(r.t)} - ${pts(r.p)}`);
    const rnd = Math.max(...rows.map((r) => r.g));
    const note = "";
    const msg = await resolveCheap(`📊 ترتيب ${L.ar} بعد الجولة ${rnd}${note}\n\n${lines.join("\n")}\n\n#[[${L.ar}]] #ترتيب_الدوري ${TAIL}`, env);
    const it = (await resolveCheap(rows.map((r, i) => `${i + 1}. ${tr(r.t)} - ${pts(r.p)}`).join("\n"), env)).split("\n");
    const IL = []; xl(IL, `${L.ar} - الجولة ${rnd}`, 44, "FFFFFF", "north", 0, 208);
    const cols = it.length > 24 ? 3 : it.length > 10 ? 2 : 1, per = Math.ceil(it.length / cols), fs = Math.min(36, Math.floor(600 / per / 1.32));
    for (let c = 0; c < cols; c++) { const part = it.slice(c * per, (c + 1) * per).join("\n");
      xl(IL, part, cols === 3 ? 22 : cols > 1 ? Math.min(fs, 30) : fs, "FFFFFF", "north_east", cols === 3 ? 55 + c * 335 : cols > 1 ? 70 + c * 500 : 110, 290, `_left_line_spacing_${cols === 3 ? 4 : cols > 1 ? Math.round(fs * 0.25) : -2}`); }
    const n0 = out.length;
    await send2(env, "standings", msg, dry, out, await xurlBig("table", IL));
    if (!dry && out.length > n0) await env.STATE.put(sk, "1", { expirationTtl: 604800 }); // wg33-F01: the st: marker means "posted", not "attempted" — a cap-dropped table must stay retryable
    try { await scorersCard(env, L, dry, out); } catch {}
    if (dry && force) return out;
  }
  return out;
}

async function scorersRun(env, dry = false) {
  const out = [], d = new Date(), season = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, wk = "sc:" + ymd(d);
  if (!dry && (await env.STATE.get(wk))) return out;
  const blocks = [], lead = [];
  for (const L of ESPN_LG.filter((x) => x.dom && !x.src)) {
    try {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/statistics`, EH)).json();
      const cat = (j.stats || []).find((c) => c.name === "goalsLeaders");
      const top = (cat?.leaders || []).slice(0, 5); if (!top.length) continue;
      const rows = top.filter((l) => l.athlete?.displayName).map((l, i) => `${i + 1}. ${pl(l.athlete.displayName, l.athlete.team?.displayName || "")}: ${goalsAr(Math.round(l.value))}`);
      if (rows.length) { blocks.push(`🏆 ${L.ar}\n${rows.join("\n")}`); lead.push(`${L.ar.replace("الدوري ", "")}: ${rows[0].replace(/^1\.\s*/, "")}`); }
    } catch {}
  }
  if (!blocks.length) return out;
  const msg = await resolveCheap(`⚽ ترتيب الهدافين هذا الأسبوع\n\n${blocks.join("\n\n")}\n\n#ترتيب_الهدافين ${TAIL}`, env);
  const IL = []; xl(IL, "متصدرو الهدافين في الدوريات الكبرى", 42, "FFFFFF", "north", 0, 215); xl(IL, await resolveCheap(lead.join("\n"), env), 42, "FFFFFF", "north_east", 100, 330, "_left_line_spacing_40");
  await send2(env, "scorers", msg, dry, out, await xurlBig("scorers", IL));
  if (!dry) await env.STATE.put(wk, "1", { expirationTtl: 604800 });
  return out;
}

const wclean = (s) => s.replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, "").replace(/<nowiki\s*\/>/gi, "").replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1").replace(/'''?/g, "").replace(/\s+/g, " ").trim(); // wg34-F02: strip literal <nowiki/> tags (the <ref>-only strip let them through into captions)
async function onThisDayRun(env, dry = false) {
  const out = [], d = new Date(), dk = "otd:" + ymd(d);
  if (!dry && env.OTD_CARD !== "true") return out; // user 2026-10-27 19:04: on-this-day only as a video with the event's photo (built elsewhere)
  if (!dry && (await env.STATE.get(dk))) return out;
  const day = d.getUTCDate(), mon = d.getUTCMonth(), title = `${day}_${MON_WIKI[mon]}`;
  let wt = ""; try { wt = (await (await fetch(`https://ar.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=wikitext&format=json&formatversion=2`, EH)).json()).parse?.wikitext || ""; } catch {}
  if (!wt) return out;
  const cands = []; let sec = "", year = "";
  for (const line of wt.split("\n")) {
    const h = line.match(/^==\s*([^=]+?)\s*==\s*$/); if (h) { sec = h[1]; continue; }
    if (!/^(أحداث|مواليد)$/.test(sec) || !line.startsWith("*")) continue;
    const y = line.match(/^\*\s*\[\[(\d{3,4})\]\]/); if (y) year = y[1]; else if (!line.startsWith("**")) continue;
    if (!/كرة القدم|كرة قدم|كأس العالم|فيفا|كأس الأمم|دوري أبطال|كأس العرب/.test(line)) continue; // wg34-F01: the Arab Cup is a FIFA tournament of the same class as كأس العالم / كأس الأمم — its 2021 kick-off was the only football event on 30 Nov and was filtered out
    const link = (line.replace(/^\*+\s*(\[\[\d{3,4}\]\])?\s*[-–ـ]?\s*/, "").match(/\[\[([^|\]]+)/) || [])[1]; // wg34-F02: tatweel ـ (U+0640) is also used as the year separator on day pages
    const text = wclean(line.replace(/^\*+\s*(\[\[\d{3,4}\]\])?\s*[-–ـ]?\s*/, "")); // wg34-F02: tatweel ـ (U+0640) is also used as the year separator on day pages
    if (link && year) cands.push({ sec, year, link, text });
  }
  if (!cands.length) return out;
  let views = {};
  try {
    const j = await (await fetch(`https://ar.wikipedia.org/w/api.php?action=query&prop=pageviews&pvipdays=30&format=json&formatversion=2&redirects=1&titles=${encodeURIComponent(cands.slice(0, 50).map((c) => c.link).join("|"))}`, EH)).json();
    const red = {}; (j.query?.redirects || []).forEach((r) => (red[r.from] = r.to)); (j.query?.normalized || []).forEach((r) => (red[r.from] = r.to));
    const pv = {}; (j.query?.pages || []).forEach((p) => (pv[p.title] = Object.values(p.pageviews || {}).reduce((a, b) => a + (b || 0), 0)));
    cands.forEach((c) => { const t = red[red[c.link] || c.link] || red[c.link] || c.link; views[c.link] = pv[t] || 0; });
  } catch {}
  const best = cands.sort((a, b) => (views[b.link] || 0) + (b.sec === "أحداث" ? 3000 : 0) - (views[a.link] || 0) - (a.sec === "أحداث" ? 3000 : 0))[0];
  if ((views[best.link] || 0) < 1500 && best.sec !== "أحداث") return out;
  const date = `${day} ${MON_DZ[mon]} ${best.year}`;
  const msg = best.sec === "أحداث"
    ? `📅 في مثل هذا اليوم ${date}\n\n${best.text}\n\n#في_مثل_هذا_اليوم ${TAIL}`
    : `🎂 في مثل هذا اليوم ${date} وُلد ${best.text.replace(/^([^،,]+)[،,]\s*/, "$1، ")}\n\n#في_مثل_هذا_اليوم ${TAIL}`;
  const IL = []; xl(IL, date, 72, "FFD400", "north", 0, 300);
  const body = best.sec === "أحداث" ? best.text : `وُلد ${best.text}`;
  xl(IL, body.length > 160 ? body.slice(0, 157) + "..." : body, 54, "FFFFFF", "north", 0, 470, "_center", ",w_860,c_fit");
  await send2(env, "otd", msg, dry, out, await xurlBig("otd", IL));
  if (!dry) await env.STATE.put(dk, "1", { expirationTtl: 172800 });
  return out;
}

function f_isRepost(f) { return !!(f && f.reason && f.reason.$type === "app.bsky.feed.defs#reasonRepost"); } // wg14-F02: repost = the feed item carries a reasonRepost (pins are the actor's own posts and stay)

// ===== Table card v2 (2026-10-27, DRY-RUN build, OFF unless env TABLE_V2 === "true") =====
// TV-style standings card: Pillow-made static bases (work/table-v2/make_bases.py -> Cloudinary kahwa_br/t2_<key>) + per-cell Cloudinary
// overlays (rank, crest, Arabic name, P W D L GF GA GD, points on the baked yellow pill, zone bars/labels/separators, round number, date).
// Long layer lists are chained through PNG intermediates (unsigned preset kahwa_br) so text never degrades; the final card is uploaded
// once more so the story (1080x1920) can reuse it as an overlay.
// Timing rules (see work/table-v2/REPORT.md): round end = last match day of the round finished (no match of the competition on the next
// Algiers day) -> post ~10-20 min after the final whistle once ESPN standings reflect the day's games; leagues may add ONE provisional table
// after a heavy match day (>=4 games) when the round continues (TABLE_MIDROUND); rearranged match / deduction / data correction -> one
// "updated" card (cooldown 12 h, signature must differ from every card already posted, change must be seen on 2 checks);
// a correction within 8 h of our post is captioned as a correction (published posts cannot be deleted by our publishers).
const T2_COMPS = [
  { lg: "uefa.champions", key: "ucl", ar: "دوري أبطال أوروبا", uefa: 1, logo: 2 },
  { lg: "eng.1", key: "eng", ar: "الدوري الإنجليزي الممتاز", logo: 23 }, { lg: "esp.1", key: "esp", ar: "الدوري الإسباني", logo: 15 },
  { lg: "ita.1", key: "ita", ar: "الدوري الإيطالي", logo: 12 }, { lg: "ger.1", key: "ger", ar: "الدوري الألماني", logo: 10 },
  { lg: "fra.1", key: "fra", ar: "الدوري الفرنسي", logo: 9 },
  { lg: "uefa.europa", key: "uel", ar: "الدوري الأوروبي", uefa: 1, logo: 2310 }, { lg: "uefa.europa.conf", key: "uecl", ar: "دوري المؤتمر الأوروبي", uefa: 1, logo: 20296 },
];
// layout (must match work/table-v2/table_layout.py + the uploaded bases)
const T2_LAY = {
  d: { num: 22, name: 22, rank: 20, crest: 25, cols: { P: 600, W: 546, D: 492, L: 438, GF: 376, GA: 322, GD: 262, PTS: 150 }, rank_x: 1006, crest_x: 964, name_r: 940, name_l: 640, lab: 16 },
  r: { num: 29, name: 29, rank: 27, crest: 37, cols: { P: 614, W: 552, D: 490, L: 428, GF: 360, GA: 298, GD: 230, PTS: 144 }, rank_x: 1000, crest_x: 950, name_r: 914, name_l: 654, lab: 18 },
  rf: { num: 27, name: 28, rank: 27, crest: 36, cols: { P: 682, W: 626, D: 570, L: 514, GF: 452, GA: 398, GD: 340, PTS: 262 }, rank_x: 1004, crest_x: 958, name_r: 930, name_l: 710, lab: 18, form_x: 152, dot: 22, dot_gap: 5 },
  rows_y0: 264, rows_y1: 1280, strip_x: 58, strip: [42, 74], zbar: [1032, 1038], num_r: { ucl: 375, uel: 375, uecl: 375, eng: 375, esp: 375, ita: 375, ger: 375, fra: 375 },
};
// zones: ESPN standings note.description -> Arabic label + colour (the competition's real rules come from ESPN's notes each season)
const T2_ZONES = [
  [/^qualifies for round of 16/i, "r16", "تأهل مباشر لثمن النهائي", "22D39B"], [/knockout phase playoffs/i, "po", "الملحق", "4FB3FF"],
  [/^eliminated/i, "out", "الإقصاء", "FF5A6E"], [/^champions league qualifying/i, "uclq", "تصفيات دوري الأبطال", "8BE8C6"],
  [/^champions league/i, "ucl", "دوري أبطال أوروبا", "22D39B"], [/^europa league qualifying/i, "uelq", "تصفيات الدوري الأوروبي", "FFC27A"],
  [/^europa league/i, "uel", "الدوري الأوروبي", "FF9F43"], [/conference league qualifying/i, "ueclq", "تصفيات دوري المؤتمر", "8FD0FF"],
  [/conference league/i, "uecl", "دوري المؤتمر", "4FB3FF"], [/relegation play/i, "rpo", "ملحق الهبوط", "FF8A9A"], [/^relegat/i, "rel", "الهبوط", "FF4D5E"], // ESPN writes "Relegation" or "Relegated"
];
// verified Arabic names for clubs outside the main dictionary (ESPN team id -> name). Source: work/table-v2/names_table.json (checked 2026-10-27)
const T2_NAMES = { "4411": "لاسك لينتس", "21922": "صباح", "142": "فاينورد", "887": "أيك أثينا", "510": "فايكنغ", "521": "سلوفان براتيسلافا", "622": "فرينتسفاروش", "617": "أومونيا نيقوسيا", "433": "سبارتا براغ", "490": "ليفسكي صوفيا", "3746": "شتورم غراتس", "147": "نيميخن", "2790": "ريد بول سالزبورغ", "441": "أندرلخت", "1010": "أوفي كريت", "11505": "ياغيلونيا بياليستوك", "21615": "توريينسي", "3362": "تسيليه", "987": "ليليستروم", "2990": "ليخ بوزنان", "11706": "فيكتوريا بلزن", "20024": "أرارات أرمينيا", "443": "باناثينايكوس", "7672": "لوغانو", "620": "بران", "997": "طرابزون سبور", "152": "تفينتي", "936": "سانت ترويدن", "489": "هايدوك سبليت", "909": "كوبنهاغن", "8089": "يونيفرسيتاتيا كرايوفا", "20301": "ميالبي", "139": "أياكس", "20710": "بوراتس بانيا لوكا", "2994": "براغا", "3611": "خنت", "3101": "نوردشيلاند", "21943": "إغناتيا", "19246": "ريغا", "2290": "النجم الأحمر", "10834": "سسكا صوفيا", "7922": "يابلونيتس", "572": "ميتيلاند", "7853": "أرهوس", "262": "هارتس", "20025": "إيبيريا", "2528": "كايرات ألماتي", "3024": "تون", "17856": "لينكولن ريد إمبس", "8169": "كوبس كوبيو", "20703": "إنتر إسكالديس", "20028": "جالغيريس كاوناس", "90": "ديبورتيفو لا كورونيا", "99": "ملقة", "10388": "إلفرسبيرغ", "127": "هامبورغ", "3307": "بادربورن", "133": "شالكه" };
// ESPN ids whose 500-dark crest exists and differs (white/dark-bg versions: Juventus, Tottenham, Forest...), checked 2026-10-27. Others keep the default crest (500-dark 404s for some ids).
const T2_DARK = new Set(["103", "104", "105", "107", "110", "111", "112", "113", "11420", "118", "122", "124", "125", "126", "127", "131", "133", "137", "1538", "167", "169", "172", "2250", "2502", "268", "273", "2994", "3024", "3101", "331", "357", "361", "364", "367", "368", "3841", "393", "3997", "443", "489", "493", "510", "521", "572", "6997", "7911", "7922", "85", "87", "887", "89", "94", "97", "997"]);
const T2_CLD = "https://res.cloudinary.com/rilfrzt6/image/upload";
const t2b64 = (u) => btoa(u).replace(/\+/g, "-").replace(/\//g, "_");
const t2ymdDZ = (ms) => new Date(ms + 3600000).toISOString().slice(0, 10).replace(/-/g, ""); // Algiers calendar day (UTC+1, no DST)
const t2pts = (n) => (n === 1 ? "نقطة واحدة" : n === 2 ? "نقطتان" : n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`);
const t2hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(36); };

// ---- FotMob fallback for the dead ESPN scoreboard (2026-11-16) ----
// Live-proven 2026-11-16 ~00:58 CET: site.api.espn.com/.../scoreboard returns nothing usable from the
// Worker (?job=fixtures -> [] while ESPN lists matches), while standings + statistics endpoints work.
// FotMob /api/data/matches?date=YYYYMMDD is free + keyless, already proven live via fotmobReferee.
// The day bundle is fetched ONCE per date and shared by all leagues (fmday:<ymd>, 15 min) so the
// fallback costs ~2 fetches per tick, not one per league (50-subrequest budget).
// League names VERIFIED live from FotMob 2026-11-15/16/21/25/26/27, except caf.champions, caf.nations,
// afc.asian.cup, fifa.worldq.caf (no matches in the sampled windows — fail-closed if a name is wrong).
// FotMob splits group comps per group ("... Grp. E") and same-named leagues per country, so match by
// prefix + ccode; "caf.nations" must NOT match the "... Qualification" leagues (exclude, 3rd element).
const FM_LG = {
  "eng.1": ["Premier League", "ENG"], "esp.1": ["LaLiga", "ESP"], "ita.1": ["Serie A", "ITA"],
  "ger.1": ["Bundesliga", "GER"], "fra.1": ["Ligue 1", "FRA"],
  "uefa.champions": ["Champions League", "INT"], "uefa.europa": ["Europa League", "INT"],
  "uefa.europa.conf": ["Conference League", "INT"],
  "uefa.nations": ["UEFA Nations League", "INT"],
  "caf.nations_qual": ["Africa Cup of Nations Qualification", "INT"],
  "caf.nations": ["Africa Cup of Nations", "INT", "Africa Cup of Nations Qualification"],
  "caf.champions": ["CAF Champions League", "INT"], "caf.confed": ["CAF Confed Cup", "INT"],
  "afc.asian.cup": ["AFC Asian Cup", "INT"], "fifa.worldq.caf": ["World Cup Qualification CAF", "INT"],
  "eng.fa": ["FA Cup", "ENG"], "eng.league_cup": ["EFL Cup", "ENG"], "esp.copa_del_rey": ["Copa del Rey", "ESP"],
  "ita.coppa_italia": ["Coppa Italia", "ITA"], "ger.dfb_pokal": ["DFB Pokal", "GER"],
  "fra.coupe_de_france": ["Coupe de France", "FRA"], "fifa.world": ["World Cup", "INT"], // Coupe de France + World Cup names unverified live (no matches in sampled windows); fail-closed if wrong
};
function fmNameOk(n, p) { // strict: exact, " Grp. X", " - ..." qualifier, or " A/B/C/D Grp. N" — NOT "Premier League U18" / "Serie A Femminile"
  if (n === p) return true;
  if (!n.startsWith(p)) return false;
  const r = n.slice(p.length);
  return r.startsWith(" Grp") || r.startsWith(" -") || /^ [A-D] Grp\./.test(r);
}
function fmMatchLeagues(j, lg) { // FotMob leagues of one day bundle that belong to ESPN lg
  const m = FM_LG[lg]; if (!m) return [];
  return (j?.leagues || []).filter((L) => L.ccode === m[1] && fmNameOk(L.name || "", m[0]) && !(m[2] && (L.name || "").startsWith(m[2]))).flatMap((L) => L.matches || []);
}
async function fmDayBundle(env, ymd) { // FotMob day bundle, cached 15 min under fmday:<ymd> (shared by all leagues)
  const key = "fmday:" + ymd;
  try { const c = await env.STATE.get(key, "json"); if (c) return c; } catch {}
  let j = null;
  try { const r = await fetch(`https://www.fotmob.com/api/data/matches?date=${ymd}`, FMUA); if (r.ok) j = await r.json(); } catch {}
  if (j?.leagues) { try { await env.STATE.put(key, JSON.stringify(j), { expirationTtl: 900 }); } catch {} }
  return j;
}
const fmDays = (dates) => { if (!dates.includes("-")) return [dates]; const [a, b] = dates.split("-"), out = [];
  for (let t = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)); t <= Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10).replace(/-/g, "")); return out; };
async function fotmobDay(env, lg, ymd) { // -> t2Day-shaped events; [] when the league has none that day; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = [];
  for (const d of [ymd, ymdShift(ymd, -1)]) { // previous day too: a 23:00Z kickoff is the NEXT Algiers day
    const j = await fmDayBundle(env, d); if (!j) continue; loaded = true;
    for (const mt of fmMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || t2ymdDZ(ko) !== ymd || seen.has(mt.id)) continue; seen.add(mt.id);
      const done = !!st.finished;
      out.push({ id: "fm" + mt.id, ko, st: done ? "post" : st.started ? "in" : "pre", done, name: st.reason?.long || "", teams: [], home: mt.home?.name || "", away: mt.away?.name || "" }); // home/away names: table2Tick stale check resolves them to ESPN ids (FotMob has no ESPN ids)
    }
  }
  return loaded ? out : null;
}
async function fotmobEvents(env, lg, dates) { // -> espnEvents-shaped events; [] when none; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = [];
  for (const d of fmDays(dates)) {
    const j = await fmDayBundle(env, d); if (!j) continue; loaded = true;
    for (const mt of fmMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || seen.has(mt.id)) continue; seen.add(mt.id);
      out.push({ id: "fm" + mt.id, date: new Date(ko).toISOString(), st: st.finished ? "post" : st.started ? "in" : "pre", home: mt.home?.name || "", away: mt.away?.name || "" });
    }
  }
  return loaded ? out : null;
}


// ---- TheSportsDB KO verifier (§5, 2026-11-16; runs ONLY on the FotMob-dead path) ----
// When FotMob is unreachable, ESPN is the sole source for the scoreboard — and ESPN has
// proven wrong KO times (Eritrea x Guinea: ESPN 17:00Z, true 16:00Z per CAF + FotMob).
// TheSportsDB v1, free public key 123, is the verifier: searchevents.php answered the
// exact case live from the VM (strTimestamp "2026-11-16T16:00:00", correct).
// Rules: crowdsourced -> verifier only, NEVER sole source; fail-closed (down / 429 /
// empty / no name match -> ESPN kept + koUnverified: true, never blocks a post).
// NEVER eventsday (free cap = 3 rows). 30 req/min free; verifier-only volume is a
// handful of calls/day. Key 123 is PUBLIC — hardcoded in the URL path, never in any
// secret store. strTimestamp has no TZ suffix — it is UTC (parse with an explicit "Z").
// NOTE: searchevents returns {"event": [...]} (singular key), eventsround returns
// {"events": [...]} — both shapes are accepted. A reverse-order query returns the
// OTHER leg (Guinea_vs_Eritrea -> the Nov 12 match), so dateEvent MUST equal the
// fixture date. The round bundle (eventsround.php?id=5520&r=4&s=2027, AFCON Qual) is
// the documented backup if searchevents proves flaky — NOT implemented here.
const TSDB_ALIAS = { // teamKey-normalised variant -> canonical key (both directions match)
  "ivory coast": "cote d ivoire", "cote divoire": "cote d ivoire",
  "dr congo": "congo dr", "democratic republic of congo": "congo dr", "congo democratic republic": "congo dr",
  "south korea": "korea republic", "korea": "korea republic", "republic of korea": "korea republic",
  "cabo verde": "cape verde", "united states of america": "united states", "usa": "united states",
};
const TSDB_QUERY = { // canonical key -> the spelling TheSportsDB itself uses in search (verified live:
  "cote d ivoire": "Ivory Coast", // "Cote_d_Ivoire_vs_Gambia" returns 0 rows; "Ivory_Coast_vs_Gambia" returns the match
  "congo dr": "DR Congo", "korea republic": "South Korea", "cape verde": "Cape Verde",
};
const tsdbKey = (s) => { const k = teamKey(s).k; return TSDB_ALIAS[k] || k; }; // espnIdFor-style: teamKey first, alias layer on top
const tsdbQueryName = (s) => TSDB_QUERY[tsdbKey(s)] || s;
function tsdbParseKo(e) { // -> KO ms (UTC) or 0; strTimestamp "2026-11-16T16:00:00" has no suffix — it IS UTC
  const ts = String(e.strTimestamp || "").trim();
  if (ts) { const ms = Date.parse(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(ts) ? ts : ts + "Z"); if (ms) return ms; }
  const d = String(e.dateEvent || "").trim(), t = String(e.strTime || "00:00:00").slice(0, 8);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { const ms = Date.parse(`${d}T${t}Z`); if (ms) return ms; }
  return 0;
}
function tsdbMatchEvent(list, home, away, date) { // the entry whose dateEvent == fixture date and both names match (either order)
  const hk = tsdbKey(home), ak = tsdbKey(away);
  for (const e of list || []) {
    if (String(e.dateEvent || "") !== date) continue;
    const eh = tsdbKey(e.strHomeTeam || ""), ea = tsdbKey(e.strAwayTeam || "");
    if ((eh === hk && ea === ak) || (eh === ak && ea === hk)) return e;
  }
  return null;
}
async function tsdbSearch(env, home, away, date) { // -> {ko, cached} or null; null = unverified, never throws
  const slug = `${tsdbKey(home).replace(/ /g, "_")}_vs_${tsdbKey(away).replace(/ /g, "_")}`;
  const ck = `tsdb:ev:${slug}:${date}`;
  try { const c = await env.STATE.get(ck, "json"); if (c && c.ko) return { ko: Date.parse(c.ko), cached: true }; } catch {}
  try { if (await env.STATE.get("tsdb:cool")) return null; } catch {} // 429 cooldown: stop calling TSDB for 60 s
  const q = (a, b) => `${tsdbQueryName(a).replace(/ /g, "_")}_vs_${tsdbQueryName(b).replace(/ /g, "_")}`;
  for (const e of [q(home, away), q(away, home)]) { // either team order (a source may list home/away swapped)
    let j = null;
    try {
      const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=${encodeURIComponent(e)}`, EH);
      if (r.status === 429) { try { await env.STATE.put("tsdb:cool", "1", { expirationTtl: 60 }); } catch {} return null; }
      if (!r.ok) return null;
      j = await r.json();
    } catch { return null; }
    const m = tsdbMatchEvent(j.event || j.events, home, away, date);
    if (m) { const ko = tsdbParseKo(m); if (!ko) return null;
      try { await env.STATE.put(ck, JSON.stringify({ ko: new Date(ko).toISOString(), src: "tsdb", at: Date.now() }), { expirationTtl: 86400 }); } catch {}
      return { ko, cached: false }; }
  }
  return null;
}
async function tsdbKoCheck(env, evs) { // evs: espnEvents-shaped [{home, away, date}]; returns {evs, disputed, unverified}
  let disputed = 0, unverified = 0;
  for (const e of evs) {
    if (!e || !e.home || !e.away || !e.date) continue;
    const hk = teamKey(e.home), ak = teamKey(e.away);
    if (hk.women || ak.women || hk.youth || ak.youth) continue; // TSDB search cannot tell women's/youth fixtures apart — skip, ESPN stands unflagged
    const date = String(e.date).slice(0, 10);
    const r = await tsdbSearch(env, e.home, e.away, date);
    if (!r || !r.ko) { e.koUnverified = true; unverified++; continue; }
    const ek = Date.parse(e.date), tk = r.ko;
    if (!ek || !tk || Math.abs(ek - tk) <= 5 * 60000) continue; // agrees (5-min tolerance, same as fmKoCheck)
    e.date = new Date(tk).toISOString(); e.koDisputed = true; disputed++; // TSDB wins, but flagged — a human can see the disagreement
  }
  return { evs, disputed, unverified };
}
// KO cross-check (owner 2026-11-16; Eritrea x Guinea: ESPN said 17:00Z, CAF + FotMob 16:00Z):
// ESPN is trusted for the MATCH LIST, but its KO time is verified against FotMob's status.utcTime
// (the absolute field; FotMob's display `time` is utcTime+1h). When they disagree by >5 min the
// FotMob time wins — in the 16-match Nov 16 cross-check FotMob matched CAF exactly and ESPN was
// the only dissenter. Fail-closed: FotMob unreachable/empty, or a team unresolvable -> ESPN kept.
// Runs BEFORE the sb: cache put, so corrected times are what gets cached. Cost: one shared
// fmday: bundle read per date (cached 15 min), zero extra HTTP when the bundle is warm.
async function fmKoCheck(env, lg, dates, evs) { // evs: espnEvents-shaped [{home, away, date}]; returns {evs, fixed}
  let fb = null;
  try { fb = await fotmobEvents(env, lg, dates); } catch {}
  if (!fb || !fb.length) return { evs, fixed: 0 };
  const byKey = new Map();
  for (const f of fb) {
    const hk = teamKey(f.home || "").k, ak = teamKey(f.away || "").k;
    if (!hk || !ak) continue;
    byKey.set(hk + "|" + ak, f); byKey.set(ak + "|" + hk, f); // either orientation (a source may list home/away swapped)
  }
  let fixed = 0;
  for (const e of evs) {
    const hk = teamKey(e.home || "").k, ak = teamKey(e.away || "").k;
    if (!hk || !ak) continue;
    const f = byKey.get(hk + "|" + ak); if (!f || !f.date) continue;
    const ek = Date.parse(e.date), fk = Date.parse(f.date);
    if (!ek || !fk || Math.abs(ek - fk) <= 5 * 60000) continue;
    e.date = f.date; fixed++;
  }
  return { evs, fixed };
}

// ---- cupDay FotMob fallback (2026-11-16): ESPN scoreboard is dead from the Worker; FotMob day bundles carry the cup ties ----
const fmCupLogo = (id) => (id ? `https://images.fotmob.com/image_resources/logo/teamlogo/${id}.png` : ""); // verified 200 for 9823 (plain .png and _small.png)
function fmCupNameOk(n, p) { // fmNameOk + " Final Stage" (UCL/CAF knockout phase is a separate FotMob league name)
  if (fmNameOk(n, p)) return true;
  return n.startsWith(p) && n.slice(p.length).startsWith(" Final Stage");
}
function fmCupMatchLeagues(j, lg) { // FotMob leagues of one day bundle that belong to ESPN lg (cup version: Final Stage names)
  const m = FM_LG[lg]; if (!m) return [];
  return (j?.leagues || []).filter((L) => L.ccode === m[1] && fmCupNameOk(L.name || "", m[0]) && !(m[2] && (L.name || "").startsWith(m[2]))).flatMap((L) => L.matches || []);
}
const FM_CUP_SLUGS = { "final": "final", "finals": "final", "1/2": "semifinals", "1/4": "quarterfinals", "1/8": "round-of-16", "1/16": "round-of-32",
  "1/32": "round-of-64", "1/64": "round-of-128", "semi-finals": "semifinals", "semi-final": "semifinals", "semifinals": "semifinals",
  "quarter-finals": "quarterfinals", "quarter-final": "quarterfinals", "quarterfinals": "quarterfinals",
  "bronze": "third-place", "3rd place": "third-place", "third place": "third-place",
  "16th finals": "round-of-32", "8th finals": "round-of-16", "4th finals": "quarterfinals", "2nd finals": "semifinals",
  "1st round": "first-round", "2nd round": "second-round", "3rd round": "third-round", "4th round": "fourth-round", "5th round": "fifth-round",
  "1st preliminary round": "first-preliminary-round", "2nd preliminary round": "second-preliminary-round",
  "preliminary round": "preliminary-round", "1st qualifying round": "first-qualifying-round",
  "2nd qualifying round": "second-qualifying-round", "3rd qualifying round": "third-qualifying-round", "qualifying round": "qualifying-round",
  "1": "first-round", "2": "second-round", "3": "third-round", "4": "fourth-round", "5": "fifth-round",
  "play-offs": "knockout-round-playoffs", "playoffs": "knockout-round-playoffs", "play-off round": "playoff-round", "playoff round": "playoff-round" };
function fmCupSlug(stage) { // FotMob tournamentStage -> ESPN season slug ("" when unknown: the tie still posts, just without a round label)
  const s = String(stage || "").trim().toLowerCase();
  if (/group/i.test(s)) return "group-stage"; if (/regular/i.test(s)) return "regular-season"; if (/league/i.test(s)) return "league-phase";
  if (FM_CUP_SLUGS[s]) return FM_CUP_SLUGS[s];
  const m = s.match(/^(\d+)(?:st|nd|rd|th)\s+round$/); if (m) return { 1: "first-round", 2: "second-round", 3: "third-round", 4: "fourth-round", 5: "fifth-round" }[m[1]] || "";
  return "";
}
async function fmCupLeg(env, lg, stage, mid, cache) { // single-leg tie? true = single, false = two-legged, null = unknown (fetch failed; fail closed, retry next tick)
  const k = lg + "|" + stage; if (cache.has(k)) return cache.get(k);
  let v = null; try { v = await env.STATE.get("fmleg:" + k); } catch {}
  if (v === "1" || v === "2") { cache.set(k, v === "1"); return v === "1"; }
  try { const r = await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA);
    if (r.ok) { const d = await r.json(); const ib = d?.content?.matchFacts?.infoBox;
      if (ib && "legInfo" in ib) { const li = ib.legInfo; v = li == null || li.bestOf === 1 ? "1" : typeof li.bestOfNum === "number" ? "2" : null; } }
  } catch {}
  if (v) { try { await env.STATE.put("fmleg:" + k, v, { expirationTtl: 30 * 86400 }); } catch {} cache.set(k, v === "1"); return v === "1"; }
  cache.set(k, null); return null; // failure is cached per-call only (one details fetch per (lg, stage) per call), never in KV
}
async function fotmobCupDay(env, lg, day) { // -> cupDay-shaped events; [] when the league has none that day; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = []; const legCache = new Map(); let legUnknown = false;
  for (const d of [day, ymdShift(day, -1)]) { // previous day too: a 00:xxZ KO may sit in either bundle (FotMob buckets by UTC date)
    const j = await fmDayBundle(env, d); if (!j) continue; loaded = true;
    for (const mt of fmCupMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || ymd(new Date(ko)) !== day || seen.has(mt.id)) continue; seen.add(mt.id); // cupDay days are UTC (ESPN scoreboard semantics)
      const done = !!st.finished, reason = st.reason?.long || "", slug = fmCupSlug(mt.tournamentStage || "");
      const koGate = done && !/group|regular|league/i.test(slug) && !/postpon|cancel|abandon|suspend|delay/i.test(reason);
      const hs = mt.home?.score, as = mt.away?.score, hPen = mt.home?.penScore, aPen = mt.away?.penScore, elim = mt.eliminatedTeamId ?? null;
      const aggRaw = st.aggregatedStr || ""; // "H - A" in current-match home-away order
      let win = null, agg = "", pens = "", ag = false;
      if (koGate) {
        if (hPen != null && aPen != null && hPen !== aPen) { win = hPen > aPen ? "h" : "a"; pens = `${Math.max(hPen, aPen)}-${Math.min(hPen, aPen)}`; } // shootout: most reliable
        else if (elim != null) { win = elim === mt.home?.id ? "a" : elim === mt.away?.id ? "h" : null; // eliminated team is the loser
          if (win) { const m = aggRaw.match(/(\d+)\s*-\s*(\d+)/); if (m) { agg = win === "h" ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1]}`; if (m[1] === m[2] && hPen == null && aPen == null) ag = true; } } } // level agg + no pens = away goals (UEFA abolished 2021; CAF still uses them)
        else if (aggRaw) { const m = aggRaw.match(/(\d+)\s*-\s*(\d+)/); if (m && m[1] !== m[2]) { win = +m[1] > +m[2] ? "h" : "a"; agg = win === "h" ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1]}`; } } // 2nd leg with agg but no elim flag (defensive)
        else if (hs != null && as != null && hs !== as) { const single = await fmCupLeg(env, lg, mt.tournamentStage || "", mt.id, legCache); // finished, no elim/agg/pens, unequal score: 1st leg or single-leg tie?
          if (single === true) win = hs > as ? "h" : "a"; else if (single === null) legUnknown = true; } // 2nd leg without agg/elim: win stays null (the score alone cannot decide the tie)
      }
      out.push({ id: "fm" + mt.id, date: st.utcTime, st: done ? "post" : st.started ? "in" : "pre", slug,
        home: mt.home?.name || "", away: mt.away?.name || "", hid: "fm" + (mt.home?.id ?? ""), aid: "fm" + (mt.away?.id ?? ""),
        hs: hs ?? "", as: as ?? "", hl: fmCupLogo(mt.home?.id), al: fmCupLogo(mt.away?.id),
        hso: hPen ?? "", aso: aPen ?? "", win, agg: agg.replace(/\.0/g, ""), pens, ag });
    }
  }
  if (!loaded) return null;
  out.legUnknown = legUnknown; // array property (same tick only; dropped by the JSON cache round-trip, the TTL was already decided)
  return out;
}

async function t2Day(env, lg, ymd, ttl) { // events of one day (ESPN single-date scoreboard; date ranges return 400)
  const key = `t2sb:${lg}:${ymd}`;
  if (ttl) { const c = await env.STATE.get(key, "json"); if (c) return c; }
  let ev = null;
  const fb = await fotmobDay(env, lg, ymd); if (fb) ev = fb; // owner 2026-11-16: FotMob FIRST, ESPN fallback — same flip as espnEvents
  if (!ev || !ev.length) {
    try {
      const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${ymd}`, EH); if (r.ok) { const j = await r.json();
        ev = (j.events || []).map((e) => { const t = e.status?.type || {}; const cs = e.competitions?.[0]?.competitors || [];
          return { id: e.id, ko: Date.parse(e.date), st: t.state, done: !!t.completed, name: t.name, teams: cs.map((c) => c.team?.id) }; })
          .filter((e) => t2ymdDZ(e.ko) === ymd); }
    } catch {}
  }
  if (!ev) return null;
  await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: Math.max(60, ttl || 240) });
  return ev;
}
const t2Terminal = (e) => e.done || /POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED/i.test(e.name || "");

// Standings-staleness check (was inline in table2Tick): true when ESPN's table has not yet
// reflected today's finished games. Works with ESPN team ids (e.teams) OR, for FotMob-first
// events (teams: []), with team names resolved through the table rows (T.rows carry r.en).
function t2Stale(doneT, T, snap) {
  if (!snap) return false;
  const byId = Object.fromEntries(T.rows.map((r) => [r.id, r.P]));
  const byName = Object.fromEntries(T.rows.map((r) => [teamKey(r.en || "").k, r.id]));
  const idsOf = (e) => (e.teams && e.teams.length ? e.teams : [byName[teamKey(e.home || "").k], byName[teamKey(e.away || "").k]].filter(Boolean));
  return doneT.some((e) => idsOf(e).some((id) => id && snap[id] != null && !(byId[id] > snap[id])));
}

async function t2Standings(env, C) { // -> {rows, sig, psig, n} with clean Arabic names, or {err}
  let j; try { j = await (await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${C.lg}/standings`, EH)).json(); } catch { return { err: "standings fetch" }; }
  const en = j.children?.[0]?.standings?.entries || []; if (en.length < 10) return { err: "no table" };
  const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
  if (en.some((e) => isBanned(e.team?.displayName || "") || isBanned(e.team?.name || ""))) return { err: "banned team in table" };
  let rows = en.map((e) => ({ id: String(e.team?.id || ""), en: e.team?.displayName || "", logo: e.team?.logos?.[0]?.href || "", rank: st(e, "rank"),
    P: st(e, "gamesPlayed"), W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"),
    PTS: st(e, "points"), note: e.note?.description || "" }))
    .sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.PTS - a.PTS || b.GD - a.GD || b.GF - a.GF);
  rows.forEach((r, i) => { if (!r.rank) r.rank = i + 1; });
  const need = [];
  for (const r of rows) { r.ar = T2_NAMES[r.id] || tr(r.en); if (/\{\{|[A-Za-z]/.test(r.ar)) need.push(r); }
  if (need.length) { // network chain (wiki/wikidata/Gemini) but never a bare transliteration on a table
    const { got, how } = await resolveNames(need.map((r) => "T" + r.en), env);
    for (const r of need) { const a = got["T" + r.en]; if (!a || /[A-Za-z]/.test(a) || /translit/i.test(how?.["T" + r.en] || "")) return { err: "unverified name " + r.en }; r.ar = a; }
  }
  for (const r of rows) { const g = guardText(r.ar, true); if (g.block) return { err: "guard " + r.en }; r.ar = g.text; }
  const cnt = {}; rows.forEach((r) => (cnt[r.P] = (cnt[r.P] || 0) + 1));
  const n = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || b - a)[0];
  const sig = rows.map((r) => [r.id, r.P, r.W, r.D, r.L, r.GF, r.GA, r.PTS].join(",")).join(";");
  const psig = rows.map((r) => [r.id, r.PTS].join(",")).join(";"); // order + points only (used for data-only corrections)
  return { rows, sig, psig, n };
}

// last-5 league form (domestic leagues only): ESPN team schedule (league games only, one request per team), cached in KV t2form:<lg>
// {teamId: {n: completed games, f: "WDLWW" newest first, t}}. A cached entry is valid only while n === the team's games played in the table.
async function t2Form(env, C, T, o = {}) {
  if (C.uefa) return { fetched: 0, bad: [] };
  const key = `t2form:${C.lg}`, cache = JSON.parse((await env.STATE.get(key)) || "{}"), max = o.max ?? 20;
  const need = T.rows.filter((r) => o.all || !cache[r.id] || cache[r.id].n !== r.P).slice(0, max);
  let fetched = 0;
  for (let i = 0; i < need.length; i += 6) await Promise.all(need.slice(i, i + 6).map(async (r) => {
    try { fetched++;
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${C.lg}/teams/${r.id}/schedule`, EH)).json();
      const res = (j.events || []).map((e) => { const c = e.competitions?.[0] || {}; if (!c.status?.type?.completed) return null;
        const me = (c.competitors || []).find((x) => String(x.team?.id) === r.id), op = (c.competitors || []).find((x) => String(x.team?.id) !== r.id); if (!me || !op) return null;
        const sc = (x) => Number(typeof x.score === "object" ? x.score?.value ?? x.score?.displayValue : x.score);
        const a = sc(me), b = sc(op); const g = Number.isFinite(a) && Number.isFinite(b) ? (a > b ? "W" : a < b ? "L" : "D") : me.winner ? "W" : op.winner ? "L" : "D";
        return { t: Date.parse(e.date), g }; }).filter(Boolean).sort((x, y) => y.t - x.t);
      cache[r.id] = { n: res.length, f: res.slice(0, 5).map((x) => x.g).join(""), t: Date.now() };
    } catch {} }));
  if (fetched) await env.STATE.put(key, JSON.stringify(cache), { expirationTtl: 86400 * 60 });
  const bad = T.rows.filter((r) => !cache[r.id] || cache[r.id].n !== r.P).map((r) => r.en);
  T.form = Object.fromEntries(T.rows.filter((r) => cache[r.id] && cache[r.id].n === r.P).map((r) => [r.id, cache[r.id].f])); // never show a form that disagrees with the table
  return { fetched, bad };
}

function t2Layers(C, T, kind) { // -> Cloudinary layer list for base kahwa_br/t2_<key>
  const rows = T.rows, N = rows.length, P = N > 24 ? T2_LAY.d : C.uefa ? T2_LAY.r : T2_LAY.rf, rh = (T2_LAY.rows_y1 - T2_LAY.rows_y0) / N, IL = [];
  const cy = (i) => Math.round(T2_LAY.rows_y0 + rh * (i + 0.5));
  const txt = (s, size, col, g, x, y, extra = "") => IL.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(String(s), true).text)},co_rgb:${col}${extra}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const at = (s, size, col, cx, y) => txt(s, size, col, "center", Math.round(cx - 540), Math.round(y - 675));
  const rect = (x0, y0, x1, y1, col, op = 100) => IL.push(`l_kahwa_br:t2_px,w_${Math.max(1, Math.round(x1 - x0))},h_${Math.max(1, Math.round(y1 - y0))},c_scale,e_colorize:100,co_rgb:${col},o_${op}/fl_layer_apply,g_north_west,x_${Math.round(x0)},y_${Math.round(y0)}`);
  // zones
  const zid = rows.map((r) => T2_ZONES.find((z) => z[0].test(r.note || "")) || null);
  if (!C.uefa) { // domestic: zones only as contiguous runs from the top (Europe) and from the bottom (relegation); isolated ESPN notes are ignored
    let top = 0; while (top < N && zid[top] && !/^r/.test(zid[top][1])) top++;
    let bot = N - 1; while (bot >= 0 && zid[bot] && /^r(el|po)/.test(zid[bot][1])) bot--;
    for (let i = top; i <= bot; i++) zid[i] = null;
  }
  const zones = []; zid.forEach((z, i) => { const k = z ? z[1] : ""; if (zones.length && zones[zones.length - 1].k === k) zones[zones.length - 1].to = i; else zones.push({ k, z, from: i, to: i }); });
  const legend = [];
  zones.forEach((Z, zi) => { if (!Z.z) return; const top = T2_LAY.rows_y0 + rh * Z.from, bot = T2_LAY.rows_y0 + rh * (Z.to + 1), col = Z.z[3];
    rect(T2_LAY.zbar[0], top + 2, T2_LAY.zbar[1], bot - 2, col);
    const lab = Z.z[2]; let sz = P.lab; while (sz > 15 && lab.length * sz * 0.5 + 12 > bot - top) sz--; // below 15 px a side label is not legible -> footer legend
    if (lab.length * sz * 0.5 + 12 <= bot - top) { rect(T2_LAY.strip[0], top + 2, T2_LAY.strip[1], bot - 2, col, 13); txt(lab, sz, col, "center", Math.round(T2_LAY.strip_x - 540), Math.round((top + bot) / 2 - 675), ",a_270"); }
    else if (!legend.some((x) => x[1] === Z.z[1])) legend.push(Z.z);
    if (zi > 0) rect(40, top - 1, 1040, top + 1, col, 70); });
  zones.forEach((Z, zi) => { if (zi > 0 && !Z.z && zones[zi - 1].z) { const top = T2_LAY.rows_y0 + rh * Z.from; rect(40, top - 1, 1040, top + 1, zones[zi - 1].z[3], 70); } });
  // rows
  rows.forEach((r, i) => { const y = cy(i), z = zid[i], c = P.cols;
    at(r.rank, P.rank, z ? z[3] : "AEB8D6", P.rank_x, y);
    if (r.logo) IL.push(`l_fetch:${t2b64(T2_DARK.has(r.id) ? `https://a.espncdn.com/i/teamlogos/soccer/500-dark/${r.id}.png` : r.logo)},w_${P.crest},h_${P.crest},c_pad,b_rgb:00000000/fl_layer_apply,g_center,x_${P.crest_x - 540},y_${y - 675}`);
    const maxw = P.name_r - P.name_l - 8; let ns = P.name; const est = (s) => [...r.ar].reduce((a, ch) => a + (ch === " " ? 0.28 : 0.58), 0) * s;
    while (ns > P.name - 7 && est(ns) > maxw) ns--;
    txt(r.ar, ns, "FFFFFF", "east", 1080 - P.name_r, y - 675);
    at(r.P, P.num, "E8ECF7", c.P, y); at(r.W, P.num, "E8ECF7", c.W, y); at(r.D, P.num, "E8ECF7", c.D, y); at(r.L, P.num, "E8ECF7", c.L, y);
    at(r.GF, P.num, "AEB8D6", c.GF, y); at(r.GA, P.num, "AEB8D6", c.GA, y);
    at(r.GD > 0 ? "+" + r.GD : String(r.GD), P.num, r.GD > 0 ? "7CF0B0" : r.GD < 0 ? "FF8A95" : "C9D1E8", c.GD, y);
    at(r.PTS, P.num, "0A0F1E", c.PTS, y);
    if (P.form_x && T.form && T.form[r.id]) [...T.form[r.id]].slice(0, 5).forEach((ch, k) => { // last 5, most recent = leftmost (as beIN)
      const x = P.form_x + (k - 2) * (P.dot + P.dot_gap); IL.push(`l_kahwa_br:t2f_${ch.toLowerCase()}/fl_layer_apply,g_center,x_${Math.round(x - 540)},y_${y - 675}`); }); });
  // header: round number (+ chip), date; footer legend for zones too short for a side label
  const nr = T2_LAY.num_r[C.key] || 375, ns2 = String(T.n);
  txt(ns2, 60, "FFD21F", "east", 1080 - nr, 141 - 675);
  const chip = { prov: "مؤقت", update: "محدّث", corr: "تصحيح" }[kind];
  if (chip) txt(chip, 28, "FFFFFF", "east", 1080 - (nr - 34 * ns2.length - 16), 146 - 675);
  const d = new Date(Date.now() + 3600000); txt(`${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`, 21, "9AA6C8", "west", 50, 168 - 675);
  let lx = 1036; for (const z of legend) { rect(lx - 12, 1316, lx, 1328, z[3]); lx -= 20; txt(z[2], 18, "C9D1E8", "east", 1080 - lx, 1322 - 675); lx -= Math.round([...z[2]].length * 10.5) + 30; }
  return IL;
}

async function t2Render(env, C, T, kind) { // -> {card, story} public URLs (PNG intermediates, final JPEG)
  const IL = t2Layers(C, T, kind), h = t2hash(IL.join("/") + C.key);
  for (const l of IL) { const m = l.match(/^l_text:[^:]+:([^,]+)/); if (m) { const s = decodeURIComponent(decodeURIComponent(m[1])); if (guardText(s, true).block) return { err: "guard layer " + s.slice(0, 40) }; } }
  let base = C.uefa ? `kahwa_br/t2v3_${C.key}` : `kahwa_br/t2v4_${C.key}`, i = 0, part = 0; // v4 = league base with the last-5 form column
  const up = async (url, id) => { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({})); return j.public_id || null; };
  while (i < IL.length) {
    const chunk = []; let len = 140; while (i < IL.length && len + IL[i].length < 5600) { len += IL[i].length + 1; chunk.push(IL[i++]); }
    const id = await up(`${T2_CLD}/${chunk.join("/")}/${base}.png`, `t2c_${h}_${++part}`);
    if (!id) return { err: "cloudinary chain step " + part };
    base = id;
  }
  const card = `${T2_CLD}/q_90/${base}.jpg`;
  const story = `${T2_CLD}/c_fill,w_1080,h_1920/e_blur:1800/e_brightness:-55/l_${base.replace(/\//g, ":")},w_1080/fl_layer_apply,g_center/q_90/${base}.jpg`; // 9:16: card over its own blurred copy
  return { card, story, layers: IL.length, steps: part };
}

function t2Caption(C, T, kind) {
  const lead = T.rows[0], tags = `#[[${C.ar}]] #الترتيب`;
  const head = { round: `📊 ترتيب ${C.ar} بعد الجولة ${T.n}`, prov: `📊 ترتيب ${C.ar} المؤقت في الجولة ${T.n}`,
    update: `📊 ترتيب ${C.ar} محدّثًا بعد المباراة المؤجلة`, corr: `✅ تصحيح: ترتيب ${C.ar} بعد الجولة ${T.n}`, data: `📊 تحديث ترتيب ${C.ar}` }[kind];
  return `${head}\n🥇 ${lead.ar} في الصدارة برصيد ${t2pts(lead.PTS)}\n\n${tags}`;
}

async function t2Publish(env, C, T, kind, dry, out, why, sim = false, now = Date.now()) { // sim: dry publish but keep state (tests)
  const R = sim && env.T2_NORENDER ? { card: "(not rendered in logic test)", story: "" } : await t2Render(env, C, T, kind);
  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  const msg = await resolveCheap(t2Caption(C, T, kind), env);
  const n0 = out.length;
  FP_SUB = kind + ":" + C.lg; try { await send2(env, "table2", msg, dry, out, R.card); } finally { FP_SUB = ""; } // Buffer -> Zernio -> WoopSocial -> Make (send2 applies tagify, BANNED, day cap, ENABLED2, name guard)
  if (out.length === n0) { out.push({ lg: C.lg, kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
  Object.assign(out[out.length - 1], { lg: C.lg, t2kind: kind, why, story: R.story, round: T.n, layers: R.layers, steps: R.steps });
  if (!dry && env.ENABLED2 === "true" && env.TABLE_V2_STORY !== "false") { try { await postStory(env, { kind: "table2" }, msg.split("\n")[0], "", R.story); } catch {} } // story plan (prio 4) -> quota gate (30/24h), never Make
  if (!dry || sim) {
    const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind });
    await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
    await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
  }
  return true;
}

// one tick (every 5 min from cron-job.org -> GET /table2?k=..., or the */5 cron slot when TABLE_V2_CRON=slot). Publishes at most ONE card.
async function table2Tick(env, o = {}) {
  const out = [], now = o.now || Date.now(), dry = !!o.dry || env.ENABLED2 !== "true"; // nothing is marked as posted while publishing is off
  if (!o.force) { if (await env.STATE.get("t2lock")) return [{ skip: "locked" }]; await env.STATE.put("t2lock", "1", { expirationTtl: 120 }); }
  try {
    if (!o.force && env.ROUND_ALBUM !== "false") { const ad = await albDrain(env, now, dry); if (ad) { out.push({ albumDrain: ad }); return out; } } // queued after-round album due -> this tick publishes only that
    if (!o.force) { const sp = await env.STATE.get("t2scp"); if (sp) { await env.STATE.delete("t2scp"); const C = T2_COMPS.find((c) => c.lg === sp); if (C && LG_LOGO[C.lg]) { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } return out; } }
    for (const C of T2_COMPS.filter((c) => !o.lg || c.lg === o.lg)) {
      if (o.force) { const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); continue; } const F = await t2Form(env, C, T); if (F.bad.length) out.push({ lg: C.lg, formMismatch: F.bad }); await t2Publish(env, C, T, o.kind || "round", true, out, "forced preview"); continue; }
      const today = t2ymdDZ(now), tom = t2ymdDZ(now + 86400000);
      let evT = await t2Day(env, C.lg, today, 1800); if (!evT) { out.push({ lg: C.lg, skip: "t2day null" }); continue; }
      const started = evT.filter((e) => e.ko <= now);
      if (started.length && started.some((e) => !t2Terminal(e))) evT = (await t2Day(env, C.lg, today, 0)) || evT; // live: refresh today
      const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"), last = hist[0];
      const doneT = evT.filter((e) => e.done), allT = evT.length && evT.every(t2Terminal);
      if (evT.length && allT && doneT.length) { // today's matches are over
        const dayKey = `t2day:${C.lg}:${today}`; if (await env.STATE.get(dayKey)) continue;
        const evN = await t2Day(env, C.lg, tom, 10800); if (!evN) { out.push({ lg: C.lg, skip: "t2day null (tomorrow)" }); continue; }
        const lastKO = Math.max(...doneT.map((e) => e.ko));
        if (now - lastKO > 14 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "stale", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "stale (>14h after last kickoff), not posted" }); continue; }
        const seenK = `t2seen:${C.lg}:${today}`, seen = +(await env.STATE.get(seenK) || 0);
        if (!seen) { if (!dry || o.sim) await env.STATE.put(seenK, String(now), { expirationTtl: 172800 }); // settle: wait one more tick
          if (!C.uefa && !o.sim && !o._pf) { o._pf = 1; const T0 = await t2Standings(env, C); if (!T0.err) await t2Form(env, C, T0, { all: true }); } // prefetch (one league per tick: 50-subrequest limit) last-5 form (20 requests) so the posting tick stays light
          continue; }
        if (now - seen < 8 * 60000) continue;
        const roundEnds = !evN.length;
        if (!roundEnds && (C.uefa || env.TABLE_MIDROUND === "false" || doneT.length < 4)) { if (!dry || o.sim) await env.STATE.put(dayKey, "midround-skip", { expirationTtl: 172800 }); continue; }
        const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); if (!dry || o.sim) await env.STATE.put(dayKey, "err:" + T.err, { expirationTtl: 172800 }); continue; }
        const snap = JSON.parse((await env.STATE.get(`t2snap:${C.lg}`)) || "null");
        if (snap) { const stale = t2Stale(doneT, T, snap);
          if (stale) { if (now - seen > 3 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "espn-not-updated", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "ESPN table never reflected today's games" }); } continue; } }
        if (hist.some((h) => h.sig === T.sig)) { if (!dry || o.sim) await env.STATE.put(dayKey, "same-sig", { expirationTtl: 172800 }); continue; } // never an identical repost
        let kind = roundEnds ? "round" : "prov";
        if (kind === "prov" && hist.some((h) => h.n === T.n && (h.kind === "prov" || h.kind === "round"))) { if (!dry || o.sim) await env.STATE.put(dayKey, "prov-done", { expirationTtl: 172800 }); continue; }
        if (kind === "round" && hist.some((h) => h.n === T.n && h.kind === "round")) kind = "update"; // rearranged match after that round was already posted
        let F = { fetched: 0, bad: [] };
        if (!C.uefa && !o.sim) { F = await t2Form(env, C, T, { max: 8 }); if (F.bad.length && now - seen < 2 * 3600000) { out.push({ lg: C.lg, wait: "form not complete yet", bad: F.bad }); break; } } // next tick fetches the rest
        if (kind === "round" && env.ROUND_ALBUM !== "false" && !o.sim) { // table + scorers = ONE album post (daily calendar v1)
          if (!dry) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
          await t2RoundAlbum(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, F, now);
          break;
        }
        await t2Publish(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, o.sim, now);
        if (!dry || o.sim) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
        if (kind === "round" && LG_LOGO[C.lg]) { if (F.fetched <= 4) { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } else if (!dry || o.sim) await env.STATE.put("t2scp", C.lg, { expirationTtl: 7200 }); } // scorers card now, or next tick (subrequest budget)
        break; // one card per tick (subrequest budget)
      }
      // no match today (or not started): data-only changes (deduction, ESPN correction) at most every 6 h
      if (evT.length && !allT) continue;
      if (!last || (await env.STATE.get(`t2chk:${C.lg}`))) continue;
      if (!dry || o.sim) await env.STATE.put(`t2chk:${C.lg}`, "1", { expirationTtl: 6 * 3600 });
      const T = await t2Standings(env, C); if (T.err || T.psig === last.psig || hist.some((h) => h.psig === T.psig)) continue;
      { const snap = JSON.parse((await env.STATE.get(`t2snap:${C.lg}`)) || "null"); // a change caused by games (played count moved) is never a "data" post: those belong to a match day (14 h rule)
        if (!snap || T.rows.some((r) => snap[r.id] !== r.P)) continue; }
      const pend = JSON.parse((await env.STATE.get(`t2pend:${C.lg}`)) || "null");
      if (!pend || pend.psig !== T.psig) { if (!dry || o.sim) await env.STATE.put(`t2pend:${C.lg}`, JSON.stringify({ psig: T.psig, t: now }), { expirationTtl: 86400 }); continue; } // must be seen twice
      if (now - last.t < 12 * 3600000 && now - last.t > 8 * 3600000) continue; // cooldown window
      if (!C.uefa && !o.sim) await t2Form(env, C, T, { max: 8 });
      await t2Publish(env, C, T, now - last.t <= 8 * 3600000 ? "corr" : "data", dry, out, "table changed without a new match day", o.sim, now);
      if (!dry || o.sim) await env.STATE.delete(`t2pend:${C.lg}`);
      break;
    }
  } finally { if (!o.force) await env.STATE.delete("t2lock"); }
  return out;
}


// ===== Cups automation (2026-10-27, user go 10:21 "كل شيء اوتوماتيكي") =====
// Group tables (CAF CL/Confed, AFCON 2027 qualifiers, AFCON 2027 finals, WC 2030 CAF qualifiers [auto-detect], Asian Cup [flag ASIAN_CUP]),
// round cards for open-draw cups (Copa del Rey, FA Cup, Coupe de France, Algerian Cup [Wikipedia]), champion cards from TheSportsDB
// (CAF Super Cup) and Wikipedia (Algerian Super Cup, Algerian Cup final, Arab Club Champions Cup final), match card v2 for every
// qualified/champion post. Every competition switches itself on/off by date (CX windows). Stop all: CUPS_X=false; one: CX_OFF="id,id".
// Runs in the */5 cron at UTC minutes :00/:15/:30/:45 only when a competition has matches yesterday/today/tomorrow (KV cxact:<bucket>),
// otherwise that slot falls back to yt/lineup/cups. One card per tick (50-subrequest limit).
const CX_NAMES = { // verified Arabic (beIN/Arabic Wikipedia usage); indexed into the team dictionary so every path uses them
  "Lesotho": "ليسوتو", "Malawi": "مالاوي", "South Sudan": "جنوب السودان", "Somalia": "الصومال", "Gambia": "غامبيا", "Eritrea": "إريتريا",
  "Sierra Leone": "سيراليون", "Central African Republic": "إفريقيا الوسطى", "Congo": "الكونغو", "Namibia": "ناميبيا", "Burundi": "بوروندي",
  "Ethiopia": "إثيوبيا", "Rwanda": "رواندا", "Liberia": "ليبيريا", "Guinea-Bissau": "غينيا بيساو", "North Korea": "كوريا الشمالية",
  "Kyrgyz Republic": "قيرغيزستان", "Kyrgyzstan": "قيرغيزستان", "Singapore": "سنغافورة", "Tajikistan": "طاجيكستان", "Vietnam": "فيتنام",
  "Thailand": "تايلاند", "Indonesia": "إندونيسيا", "Djibouti": "جيبوتي", "Mauritius": "موريشيوس", "Eswatini": "إسواتيني", "Chad": "تشاد",
  "Sao Tome and Principe": "ساو تومي وبرينسيب", "Seychelles": "سيشل", "Hong Kong": "هونغ كونغ", "India": "الهند", "Philippines": "الفلبين",
  "Malaysia": "ماليزيا", "Turkmenistan": "تركمانستان",
  "Club Africain": "النادي الإفريقي", "FC Nouadhibou": "نواذيبو", "RSB Berkane": "نهضة بركان", "Petro de Luanda": "بترو أتلتيكو",
  "Wiliete SC": "ويليتي", "Horoya": "حوريا", "Esperance Sportive de Tunis": "الترجي التونسي", "Colombe Sportiv Du Dja Et Lobo": "كولومب سبورتيف",
  "Maghreb As De Fès": "المغرب الفاسي", "Maghreb de Fès": "المغرب الفاسي", "Azam FC": "عزام", "Red Arrows": "ريد أروز", "Réal Bamako": "ريال باماكو",
  "Club Sportif Sfaxien": "النادي الصفاقسي", "Associação Black Bulls": "بلاك بولز", "Douanes": "الجمارك", "Singida Black Stars": "سينغيدا بلاك ستارز",
  "Durban City": "ديربان سيتي", "CD Primeiro de Agosto": "بريميرو دي أغوستو", "AS Maniema Union": "مانييما يونيون", "ASKO Kara": "أسكو كارا",
  "Toluca": "تولوكا", "Palmeiras": "بالميراس", "Estudiantes de La Plata": "إستوديانتس", "Estudiantes": "إستوديانتس", "Flamengo": "فلامنغو",
  "Cruz Azul": "كروز أزول", "Auckland City": "أوكلاند سيتي",
};
for (const [k, v] of Object.entries(CX_NAMES)) teamIndexAdd(k, v);
const CX_IDN = { "10207": "الأهلي المصري", "8377": "الترجي التونسي", "18832": "الهلال السوداني", "21801": "الجيش الملكي", "8618": "الرجاء", "7501": "مولودية الجزائر", "7517": "اتحاد العاصمة", "20853": "شباب بلوزداد", "7084": "ماميلودي صنداونز" };
const CX_ARAB_CLUBS = new Set(["20220", "8392", "18816", "20219", "19221", "7501", "18832", "8377", "132912", "18827", "10207", "8380", "21801", "20853", "8618", "7517"]);
const CX_ARAB_NT = /^(Algeria|Morocco|Egypt|Tunisia|Libya|Mauritania|Sudan|Somalia|Comoros|Djibouti|Saudi Arabia|Qatar|Iraq|Jordan|Kuwait|Oman|Bahrain|Palestine|Syria|Lebanon|Yemen)$/i;
const CX_SAUDI = /\bAl[- ]?(Hilal|Nassr|Ittihad|Ahli|Shabab|Taawoun|Ettifaq|Qadsiah|Fateh|Fayha|Khaleej|Riyadh|Okhdood|Raed|Wehda|Kholood|Najma|Hazem|Orobah|Akhdoud)\b(?!.*(Omdurman|Tripoli|Benghazi|Cairo|Egypt|Libya|Sudan|Amman|Doha|Manama))|Saudi|Damac|Abha/i;
const CX_ORD = ["الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة", "السابعة", "الثامنة", "التاسعة", "العاشرة", "الحادية عشرة", "الثانية عشرة"];
const CX_AFRICA = /Algeria|Morocco|Egypt|Tunisia|Libya|Mauritania|Sudan|Somalia|Comoros|Djibouti|Nigeria|Ghana|Senegal|Mali|Guinea|Ivory|C[oô]te|Cameroon|Gabon|Congo|Angola|Zambia|Zimbabwe|South Africa|Botswana|Namibia|Mozambique|Tanzania|Kenya|Uganda|Rwanda|Burundi|Ethiopia|Eritrea|Malawi|Lesotho|Eswatini|Madagascar|Mauritius|Seychelles|Benin|Togo|Burkina|Niger|Chad|Central African|Liberia|Sierra Leone|Gambia|Cape Verde|Cabo|S[aã]o Tom|Equatorial|South Sudan/i;
// windows are Algiers dates (inclusive). Group tables:
const CX_GROUPS = [
  { id: "cafcl", lg: "caf.champions", ar: "دوري أبطال إفريقيا", sub: "دور المجموعات", logo: "cafcl", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري أبطال إفريقيا", clubs: 1 },
  { id: "cafcc", lg: "caf.confed", ar: "كأس الكونفدرالية الإفريقية", sub: "دور المجموعات", logo: "cafcc", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي كأس الكونفدرالية", clubs: 1 },
  { id: "afconq", lg: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا 2027", sub: "", logo: "afcon", win: [["2026-11-09", "2026-11-19"], ["2027-03-20", "2027-04-01"]], spots: 2, rr: 2, arabOnly: 1, hosts: ["2848", "4211", "5778"], zone: "التأهل إلى النهائيات", qualTo: "نهائيات كأس أمم إفريقيا 2027" },
  { id: "afcon", lg: "caf.nations", ar: "كأس أمم إفريقيا 2027", sub: "دور المجموعات", logo: "afcon", win: [["2027-06-18", "2027-07-06"]], spots: 2, rr: 1, third: 1, zone: "التأهل إلى ثمن النهائي", qualTo: "ثمن نهائي كأس أمم إفريقيا", minYear: 2027 },
  { id: "asian", lg: "afc.asian.cup", ar: "كأس آسيا 2027", sub: "دور المجموعات", logo: "asian", win: [["2027-01-06", "2027-01-22"]], spots: 2, rr: 1, third: 1, zone: "التأهل إلى ثمن النهائي", qualTo: "ثمن نهائي كأس آسيا", flag: "ASIAN_CUP" },
  { id: "wcq", lg: "fifa.worldq.caf", ar: "تصفيات كأس العالم 2030", sub: "إفريقيا", logo: "wcq", auto: "2027-08-01", spots: 1, rr: 2, arabOnly: 1, notes: 1, zone: "التأهل إلى كأس العالم", qualTo: "كأس العالم 2030", minYear: 2027 },
  { id: "nations", lg: "uefa.nations", ar: "دوري الأمم الأوروبية", sub: "دور المجموعات", logo: "nations", win: [["2026-09-03", "2026-11-19"]], spots: 2, rr: 2, league: "A", zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري الأمم الأوروبية" },
];
// round cards (open draw): slug -> [ties expected, Arabic name of the NEXT round]
const CX_ROUNDS = [
  { id: "copa", lg: "esp.copa_del_rey", ar: "كأس ملك إسبانيا", logo: "copa", win: [["2026-12-14", "2027-01-20"]], slugs: { "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "cdf", lg: "fra.coupe_de_france", ar: "كأس فرنسا", logo: "cdf", win: [["2026-12-17", "2027-03-08"]], slugs: { "round-of-64": [32, "دور الـ32"], "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "fa", lg: "eng.fa", ar: "كأس الاتحاد الإنجليزي", logo: "fa", win: [["2027-01-07", "2027-04-08"]], slugs: { "third-round": [32, "الدور الرابع"], "fourth-round": [16, "الدور الخامس"], "fifth-round": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "algcup", src: "wiki", page: "2026–27 Algerian Cup", ar: "كأس الجزائر", logo: "algcup", win: [["2026-12-03", "2027-05-02"]], secs: { "Round of 64": [32, "دور الـ32"], "Round of 32": [16, "ثمن النهائي"], "Round of 16": [8, "ربع النهائي"], "Quarter-finals": [4, "نصف النهائي"] }, final: "Final" },
];
// one-match finals outside ESPN
const CX_FINALS = [
  { id: "cafsc26", src: "tsdb", ev: "2598880", ar: "كأس السوبر الإفريقي", logo: "cafsc", win: [["2026-11-08", "2026-11-09"]], wiki: "2026 CAF Super Cup" },
  { id: "algsc26", src: "wiki", page: "2026 Algerian Super Cup", ar: "كأس السوبر الجزائري", logo: "algsc", win: [["2027-01-01", "2027-01-04"]] },
  { id: "arabcc27", src: "wiki", page: "2027 Arab Club Champions Cup", sec: "Final", ar: "كأس العرب للأندية الأبطال", logo: "cup", win: [["2027-07-20", "2027-08-15"]], noSaudi: 1 },
];
// knockout competitions handled by cupRun only inside their windows (cupRun keeps its always-on CUPS list)
const CUPS_WIN = [
  { k: "fifa.intercontinental_cup", ar: "كأس القارات للأندية", logo: "icc", all: 1, from: "2026-12-08", to: "2026-12-18", rmap: { "second-round": "ديربي الأمريكتين", "playoff": "كأس التحدي", "final": "النهائي" }, nx: "يواصل المشوار نحو النهائي" },
  { k: "ita.super_cup", ar: "كأس السوبر الإيطالي", logo: "supita", all: 1, nx: "ينتظر منافسه في النهائي", from: "2026-12-21", to: "2026-12-24" },
  { k: "esp.super_cup", ar: "كأس السوبر الإسباني", logo: "supesp", all: 1, nx: "ينتظر منافسه في النهائي", from: "2027-02-01", to: "2027-02-08" },
  { k: "afc.asian.cup", ar: "كأس آسيا", logo: "asian", from: "2027-01-21", to: "2027-02-06", flag: "ASIAN_CUP", koOnly: 1 },
  { k: "uefa.nations", ar: "دوري الأمم الأوروبية", logo: "nations", from: "2027-03-24", to: "2027-06-14", slugRe: /^(quarterfinals|semifinals|final)$/ },
  { k: "eng.charity", ar: "درع المجتمع الإنجليزي", logo: "fa", all: 1, from: "2027-08-01", to: "2027-08-20" },
  { k: "uefa.super_cup", ar: "كأس السوبر الأوروبي", logo: "ucl", all: 1, from: "2027-08-05", to: "2027-08-20" },
  { k: "fra.super_cup", ar: "كأس الأبطال الفرنسية", logo: "cdf", all: 1, from: "2027-07-25", to: "2027-08-31" },
  { k: "ger.super_cup", ar: "كأس السوبر الألماني", logo: "dfb", all: 1, from: "2027-08-01", to: "2027-08-31" },
];
const CX_LOGO = { "caf.champions": "cafcl", "caf.confed": "cafcc", "uefa.champions": "ucl", "uefa.europa": "uel", "uefa.europa.conf": "uecl", "eng.fa": "fa", "eng.league_cup": "carabao",
  "esp.copa_del_rey": "copa", "ita.coppa_italia": "coppa", "ger.dfb_pokal": "dfb", "fra.coupe_de_france": "cdf", "caf.nations": "afcon", "fifa.world": "wc" };
// fixed-title Wikipedia brackets (bracketRun), active inside their windows only
const BR_FIXED = { "caf.nations": { title: "2027 Africa Cup of Nations knockout stage", from: "2027-07-01", to: "2027-07-20" }, "afc.asian.cup": { title: "2027 AFC Asian Cup knockout stage", from: "2027-01-21", to: "2027-02-07", flag: "ASIAN_CUP" } };
// base layout (work/cups2/cx_layout.json)
const CX_GL = {"4x4":{"rh":51.5,"gh":40,"num":26,"crest":35,"heads":[[270,310],[528.0,568.0],[786.0,826.0],[1044.0,1084.0]],"y0":[310,568.0,826.0,1084.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"3x4":{"rh":73.0,"gh":40,"num":29,"crest":46,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x4":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316],[712,758]],"y0":[316,758],"panel":[34,214,1046,1152],"legend":1178,"num_r":375},"1x4":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,710],"legend":736,"num_r":375},"3x5":{"rh":58.4,"gh":40,"num":29,"crest":39,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x5":{"rh":91.6,"gh":46,"num":29,"crest":46,"heads":[[270,316],[786.0,832.0]],"y0":[316,832.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"1x5":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,806],"legend":832,"num_r":375},"3x6":{"rh":48.67,"gh":40,"num":25,"crest":33,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x6":{"rh":76.33,"gh":46,"num":29,"crest":46,"heads":[[270,316],[786.0,832.0]],"y0":[316,832.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"1x6":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,902],"legend":928,"num_r":375}};
const CX_ROUNDL = {"32":{"cols":4,"rows":8,"cw":241.0,"ch":122.5,"crest":51,"name":24,"sub":15},"16":{"cols":4,"rows":4,"cw":241.0,"ch":257.0,"crest":96,"name":24,"sub":15},
  "8":{"cols":2,"rows":4,"cw":494.0,"ch":257.0,"crest":107,"name":49,"sub":30},"4":{"cols":2,"rows":2,"cw":494.0,"ch":330,"crest":138,"name":46,"sub":28},"2":{"cols":2,"rows":1,"cw":494.0,"ch":330,"crest":138,"name":46,"sub":28}};

const cxLil = (x) => (/^ال/.test(x) ? "لل" + x.slice(2) : "ل" + x); // "لكأس" / "للدوري"
const cxDZ = (ms) => new Date(ms + 3600000).toISOString().slice(0, 10); // Algiers date YYYY-MM-DD
const cxIn = (win, d) => (win || []).some(([a, b]) => d >= a && d <= b);
const cxOff = (env, id) => env.CUPS_X === "false" || (env.CX_OFF || "").split(",").map((s) => s.trim()).includes(id);
const cxFlag = (env, f) => !f || env[f] === "true";
const cxLogoL = (key, size, cx, cy) => `${CAF_LOGO_KEYS.has(key) ? `l_${cafLayerId(key)}` : `l_kahwa_br:cxl_${key || "cup"}`},w_${size},h_${size},c_fit/fl_layer_apply,g_center,x_${Math.round(cx - 540)},y_${Math.round(cy - 675)}`; // official logos first (2026-10-28)
const cxDateTxt = (ms) => { const d = new Date(ms + 3600000); return `${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const cxDayTxt = (iso) => { const d = new Date(Date.parse(iso) + 3600000); return `${DAYS_AR[d.getUTCDay()]} ${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]}`; };

function cxTxt(IL, s, size, col, g, x, y, extra = "") { if (s === "" || s == null) return; IL.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(String(s), true).text)},co_rgb:${col}${extra}/fl_layer_apply,g_${g},x_${Math.round(x)},y_${Math.round(y)}`); }
const cxAt = (IL, s, size, col, cx, cy) => cxTxt(IL, s, size, col, "center", cx - 540, cy - 675);
const cxRect = (IL, x0, y0, x1, y1, col, op = 100) => IL.push(`l_kahwa_br:t2_px,w_${Math.max(1, Math.round(x1 - x0))},h_${Math.max(1, Math.round(y1 - y0))},c_scale,e_colorize:100,co_rgb:${col},o_${op}/fl_layer_apply,g_north_west,x_${Math.round(x0)},y_${Math.round(y0)}`);
const cxFit = (s, maxw, size, min) => { const est = (z) => [...String(s)].reduce((a, ch) => a + (ch === " " ? 0.28 : 0.56), 0) * z; while (size > min && est(size) > maxw) size--; return size; };
// crest layer: ESPN logo (l_fetch) -> Cloudinary-cached TheSportsDB badge (KV crest:<id>) -> neutral shield
function cxCrestL(cr, size, cx, cy) {
  const pos = `/fl_layer_apply,g_center,x_${Math.round(cx - 540)},y_${Math.round(cy - 675)}`;
  if (cr && /^https?:/.test(cr)) return `l_fetch:${t2b64(cr)},w_${size},h_${size},c_pad,b_rgb:00000000${pos}`;
  if (cr && cr !== "none") return `l_${cr.replace(/\//g, ":")},w_${size},h_${size},c_pad,b_rgb:00000000${pos}`;
  return `l_kahwa_br:cx_noc,w_${Math.round(size * 0.9)},h_${Math.round(size * 0.9)},c_fit${pos}`;
}
const cxEspnLogo = (logo) => (logo && !/default-team-logo/.test(logo) ? logo : "");
async function cxCrest(env, id, logo) { const l = cxEspnLogo(logo); if (l) return l; if (!id) return ""; return (await env.STATE.get("crest:" + id)) || ""; }

// TheSportsDB badge lookup (free key, ~6 req/min burst) -> uploaded once to Cloudinary kahwa_br/cr_<id>; max `budget` lookups per call
async function cxCrestPrep(env, teams, budget = 3, africa = true) {
  let used = 0;
  if (await env.STATE.get("tsdb429")) return 0;
  for (const t of teams) {
    if (used >= budget) break;
    if (!t.id || cxEspnLogo(t.logo) || (await env.STATE.get("crest:" + t.id))) continue;
    used++;
    const q = (t.en || "").replace(/\b(FC|SC|CF|AC|AS|CD|CS|SA|Club|Sportif|Sportive|Sporting)\b\.?/gi, " ").replace(/\s+/g, " ").trim() || t.en;
    let j = null;
    try { const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(q)}`, EH); if (r.status === 429) { await env.STATE.put("tsdb429", "1", { expirationTtl: 600 }); break; } j = await r.json(); } catch { continue; }
    const k0 = new Set(teamKey(t.en).k.split(" ").filter((w) => w.length > 2));
    const cand = (j?.teams || []).filter((x) => x.strSport === "Soccer" && x.strBadge && (!africa || CX_AFRICA.test(x.strCountry || "")))
      .map((x) => { const k1 = teamKey(x.strTeam).k.split(" ").filter((w) => w.length > 2); return { x, s: k1.filter((w) => k0.has(w)).length / Math.max(1, Math.min(k0.size, k1.length)) }; })
      .filter((c) => c.s >= 0.5).sort((a, b) => b.s - a.s);
    if (!cand.length) { await env.STATE.put("crest:" + t.id, "none", { expirationTtl: 7 * 86400 }); continue; }
    const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", "cr_" + t.id); fd.append("file", cand[0].x.strBadge);
    let pid = "";
    try { const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const u = await r.json().catch(() => ({})); pid = u.public_id || (/already exists/i.test(u?.error?.message || "") ? "kahwa_br/cr_" + t.id : ""); } catch {}
    await env.STATE.put("crest:" + t.id, pid || cand[0].x.strBadge, { expirationTtl: 400 * 86400 });
  }
  return used;
}

// final Cloudinary chain (PNG intermediates, final JPEG) + 9:16 story; guard every text layer first
async function cxChain(env, base, IL, tag) {
  for (const l of IL) { const m = l.match(/^l_text:[^:]+:([^,]+)/); if (m) { const s = decodeURIComponent(decodeURIComponent(m[1])); if (guardText(s, true).block) return { err: "guard layer " + s.slice(0, 40) }; } }
  const h = t2hash(IL.join("/") + base);
  let b = base, i = 0, part = 0;
  const up = async (url, id) => { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    return j.public_id || (/already exists/i.test(j?.error?.message || "") ? "kahwa_br/" + id : null); };
  while (i < IL.length) {
    const chunk = []; let len = 140; while (i < IL.length && len + IL[i].length < 5600) { len += IL[i].length + 1; chunk.push(IL[i++]); }
    const id = await up(`${T2_CLD}/${chunk.join("/")}/${b}.png`, `${tag}_${h}_${++part}`);
    if (!id) return { err: "cloudinary chain step " + part };
    b = id;
  }
  return { card: `${T2_CLD}/q_90/${b}.jpg`, story: cxStoryUrl(b), id: b, steps: part, layers: IL.length };
}
const cxStoryUrl = (pid) => `${T2_CLD}/c_fill,w_1080,h_1920/e_blur:1800/e_brightness:-55/l_${pid.replace(/\//g, ":")},w_1080/fl_layer_apply,g_center/q_90/${pid}.jpg`;
async function cxStoryOf(url) { // story for a card that is only a long transformation URL: upload it once, then 9:16 composite
  try { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", "sty_" + t2hash(url)); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    const pid = j.public_id || (/already exists/i.test(j?.error?.message || "") ? "kahwa_br/sty_" + t2hash(url) : ""); return pid ? cxStoryUrl(pid) : ""; } catch { return ""; }
}
// publish = send2 (tagify, BANNED, day cap, Buffer -> Zernio -> WoopSocial -> Make) + story (quota gate, never Make)
async function cxPublish(env, kind, msg, card, story, dry, out, extra = {}, exempt = false, allowUaeNt = false) {
  const n0 = out.length; const ce = CAP_EXEMPT; CAP_EXEMPT = exempt;
  try { await send2(env, kind, msg, dry, out, card, allowUaeNt); } finally { CAP_EXEMPT = ce; }
  if (out.length === n0) { out.push({ kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
  Object.assign(out[out.length - 1], { story, ...extra });
  if (!dry && env.ENABLED2 === "true" && story) { try { await postStory(env, { kind: SP_PRIO[kind] ? kind : "other" }, msg.split("\n")[0], story === "@card" ? card : "", story === "@card" ? "" : story); } catch {} } // story plan decides
  return true;
}

// ---------- match card v2 (qualified / champion) ----------
// o: {kind:"champ"|"qual", comp, logo, round, W:{ar,crest}, L:{ar,crest}, H:{ar,crest,s}, A:{ar,crest,s}, note, sub, box:{tab,l1,l2,l3}}
function cxMatchLayers(o) {
  const IL = [];
  IL.push(cxLogoL(o.logo, 116, 968, 104));
  const comp = `${o.comp}${o.round ? " · " + o.round : ""}`; cxTxt(IL, comp, cxFit(comp, 560, 28, 20), "FFD21F", "east", 1080 - 876, 40 - 675);
  cxTxt(IL, cxDateTxt(Date.now()), 21, "9AA6C8", "west", 50, 168 - 675);
  IL.push(cxCrestL(o.W.crest, 236, 540, 478));
  cxAt(IL, o.W.ar, cxFit(o.W.ar, 900, 66, 40), "FFD21F", 540, 690);
  if (o.sub) cxAt(IL, o.sub, cxFit(o.sub, 880, 34, 22), "FFFFFF", 540, 760);
  if (o.H && o.A) {
    IL.push(cxCrestL(o.H.crest, 62, 812, 862)); cxAt(IL, o.H.ar, cxFit(o.H.ar, 250, 24, 16), "E8ECF7", 812, 934);
    IL.push(cxCrestL(o.A.crest, 62, 268, 862)); cxAt(IL, o.A.ar, cxFit(o.A.ar, 250, 24, 16), "E8ECF7", 268, 934);
    cxAt(IL, o.H.s, 54, "0A0F1E", 612, 891); cxAt(IL, o.A.s, 54, "0A0F1E", 468, 891);
    if (o.note) cxAt(IL, o.note, cxFit(o.note, 800, 24, 16), "FFD21F", 540, 984);
  }
  if (o.group) { // qualified from a group: mini table (top 4) instead of a score
    cxTxt(IL, o.group.tab, 26, "0A0F1E", "east", 1080 - 916, 832 - 675);
    cxAt(IL, "لعب", 19, "9AA6C8", 330, 878); cxAt(IL, "نقاط", 19, "FFD21F", 200, 878);
    o.group.rows.slice(0, 4).forEach((r, i) => { const y = [928, 1006, 1084, 1162][i];
      cxAt(IL, r.rank, 30, r.me ? "FFD21F" : "AEB8D6", 900, y); IL.push(cxCrestL(r.crest, 46, 842, y));
      cxTxt(IL, r.ar, cxFit(r.ar, 480, 32, 22), r.me ? "FFD21F" : "FFFFFF", "east", 1080 - 800, y - 675);
      cxAt(IL, r.P, 26, "C9D1E8", 330, y); cxAt(IL, r.pts, 30, "0A0F1E", 200, y); });
    if (o.group.foot) cxAt(IL, o.group.foot, 20, "9AA6C8", 540, 1236);
  }
  if (o.box) {
    cxTxt(IL, o.box.tab, 26, "0A0F1E", "east", 1080 - 916, 1042 - 675);
    if (o.box.l1) cxAt(IL, o.box.l1, cxFit(o.box.l1, 800, 42, 26), "FFFFFF", 540, 1118);
    if (o.box.l2) cxAt(IL, o.box.l2, cxFit(o.box.l2, 800, 30, 20), "C9D1E8", 540, 1180);
    if (o.box.t3) { cxAt(IL, `غرينتش ${o.box.t3.g}`, 34, "FFD21F", 540, 1228); cxAt(IL, `الجزائر ${o.box.t3.dz}`, 22, "C9D1E8", 812, 1230); cxAt(IL, `السعودية ${o.box.t3.k}`, 22, "C9D1E8", 268, 1230); } // GMT centre = main clock
    else if (o.box.l3) cxAt(IL, o.box.l3, cxFit(o.box.l3, 800, 26, 18), "FFD21F", 540, 1230);
  }
  return IL;
}
async function cxMatchCard(env, o) { return cxChain(env, o.kind === "champ" ? "kahwa_br/cxm_champ_v2" : o.group ? "kahwa_br/cxm_qualg_v2" : "kahwa_br/cxm_qual_v2", cxMatchLayers(o), "cxm"); }

// ---------- group tables ----------
async function cxStandings(env, C) { // -> {groups:[{name, letter, rows}], year} or {err}
  const ck = `cxst:${C.lg}${C.season ? ":" + C.season : ""}`; let j = await env.STATE.get(ck, "json");
  if (!j) { try { const r = await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${C.lg}/standings${C.season ? "?season=" + C.season : ""}`, EH); if (!r.ok) return { err: "standings http " + r.status }; j = await r.json(); } catch { return { err: "standings fetch" }; }
    await env.STATE.put(ck, JSON.stringify({ children: j.children || [], seasons: j.seasons || [] }), { expirationTtl: 600 }); }
  const year = +(j.seasons?.[0]?.year || 0);
  const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
  const groups = [];
  for (const ch of j.children || []) {
    const en = ch.standings?.entries || []; if (en.length < 3) continue;
    const gm = (ch.name || "").match(/^Group\s+([A-D])(\d+)$/i); // Nations League style: "Group A1" (league letter + group number)
    let letter, gname;
    if (gm) { if (C.league && gm[1].toUpperCase() !== C.league) continue; letter = gm[2]; gname = "المجموعة " + gm[2]; }
    else { letter = ((ch.name || "").match(/Group\s+([A-L])\b/i) || [])[1]; if (!letter) continue; gname = "المجموعة " + CX_ORD["ABCDEFGHIJKL".indexOf(letter.toUpperCase())]; }
    const rows = en.map((e) => ({ id: String(e.team?.id || ""), en: e.team?.displayName || "", logo: cxEspnLogo(e.team?.logos?.[0]?.href || ""), rank: st(e, "rank"),
      P: st(e, "gamesPlayed"), W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"), PTS: st(e, "points"), note: e.note?.description || "" }))
      .sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.PTS - a.PTS || b.GD - a.GD || b.GF - a.GF);
    rows.forEach((r, i) => { r.rank = i + 1; });
    groups.push({ letter: letter.toUpperCase(), name: gname, rows });
  }
  groups.sort((a, b) => a.letter.localeCompare(b.letter));
  return { groups, year };
}
function cxCards(C, groups, allowUaeNt = false) { // -> [[group,...], ...] max 4 groups of 4 (3 groups of 5-6) per card; banned groups dropped whole
  let G = groups.filter((g) => !g.rows.some((r) => isBanned(r.en, allowUaeNt)) && !g.rows.some((r) => /^TBD$/i.test(r.en)));
  if (C.arabOnly) G = G.filter((g) => g.rows.some((r) => CX_ARAB_NT.test(r.en)));
  if (!G.length) return [];
  const per = G[0].rows.length > 4 ? 3 : 4, k = Math.ceil(G.length / per), size = Math.ceil(G.length / k), out = [];
  for (let i = 0; i < G.length; i += size) out.push(G.slice(i, i + size));
  return out;
}
function cxGroupGeom(ng, n) { // same maths as make_cx_bases.group_layout
  const key = `${ng}x${n}`; if (CX_GL[key]) return CX_GL[key];
  const top = 214, colh = 42, gh = ng > 2 ? 40 : 46, gap = 12, avail = 1290 - top - colh - 14 - ng * gh - (ng - 1) * gap, rh = Math.min(avail / (ng * n), ng <= 2 ? 96 : 80);
  let y = top + colh + 14; const heads = [], y0 = [];
  for (let g = 0; g < ng; g++) { heads.push([y, y + gh]); y0.push(y + gh); y += gh + rh * n + gap; }
  const pb = Math.round(Math.min(1290, y - gap + 10));
  return { rh, gh, num: Math.floor(Math.min(29, Math.max(20, rh * 0.52))), crest: Math.floor(Math.min(46, rh * 0.68)), heads, y0, panel: [34, top, 1046, pb], legend: Math.min(1288, pb + 26), num_r: 395 };
}
function cxZone(C, g, r) { // -> [colour, label] | null
  if (C.hosts && C.hosts.includes(r.id)) return ["FFC23D", "البلد المضيف"];
  if (C.notes && r.note) return /qualif/i.test(r.note) && !/third|runners|play/i.test(r.note) ? ["22D39B", C.zone] : /play|runners|third/i.test(r.note) ? ["4FB3FF", "الملحق"] : null;
  const host = C.hosts && g.rows.some((x) => C.hosts.includes(x.id));
  const nonHostRank = g.rows.filter((x) => !(C.hosts || []).includes(x.id)).findIndex((x) => x.id === r.id) + 1;
  if (nonHostRank && nonHostRank <= (host ? C.spots - 1 : C.spots)) return ["22D39B", C.zone];
  if (C.third && r.rank === 3) return ["4FB3FF", "أفضل ثوالث"];
  return null;
}
async function cxGroupLayers(env, C, groups, k, now) {
  const n = groups[0].rows.length, Lg = cxGroupGeom(groups.length, n), IL = [], P = { rank_x: 1000, crest_x: 950, name_r: 914, name_l: 654, cols: { P: 614, W: 552, D: 490, L: 428, GF: 360, GA: 298, GD: 230, PTS: 144 } };
  IL.push(cxLogoL(C.logo, 112, 968, 104));
  const line = C.ar + (C.sub ? " · " + C.sub : ""); cxTxt(IL, line, cxFit(line, 560, 30, 20), "FFD21F", "east", 1080 - 876, 70 - 675);
  cxTxt(IL, String(k), 60, "FFD21F", "east", 1080 - Lg.num_r, 141 - 675);
  cxTxt(IL, cxDateTxt(now), 21, "9AA6C8", "west", 50, 168 - 675);
  const legend = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi], [h0, h1] = Lg.heads[gi];
    cxTxt(IL, g.name, Math.round(Math.min(24, (h1 - h0) * 0.56)), "0A0F1E", "east", 1080 - 1022, (h0 + h1) / 2 + 1 - 675);
    for (let i = 0; i < g.rows.length; i++) {
      const r = g.rows[i], y = Lg.y0[gi] + Lg.rh * (i + 0.5), z = cxZone(C, g, r);
      if (z) { cxRect(IL, 1032, y - Lg.rh / 2 + 3, 1038, y + Lg.rh / 2 - 3, z[0]); if (!legend.some((x) => x[1] === z[1])) legend.push(z); }
      cxAt(IL, r.rank, Lg.num, z ? z[0] : "AEB8D6", P.rank_x, y);
      IL.push(cxCrestL(await cxCrest(env, r.id, r.logo), Lg.crest, P.crest_x, y));
      const ns = cxFit(r.ar, P.name_r - P.name_l - 8, Lg.num, Lg.num - 7); cxTxt(IL, r.ar, ns, "FFFFFF", "east", 1080 - P.name_r, y - 675);
      for (const c of ["P", "W", "D", "L"]) cxAt(IL, r[c], Lg.num, "E8ECF7", P.cols[c], y);
      cxAt(IL, r.GF, Lg.num, "AEB8D6", P.cols.GF, y); cxAt(IL, r.GA, Lg.num, "AEB8D6", P.cols.GA, y);
      cxAt(IL, r.GD > 0 ? "+" + r.GD : String(r.GD), Lg.num, r.GD > 0 ? "7CF0B0" : r.GD < 0 ? "FF8A95" : "C9D1E8", P.cols.GD, y);
      cxAt(IL, r.PTS, Lg.num, "0A0F1E", P.cols.PTS, y);
    }
  }
  let lx = 1036; const ly = Lg.legend; for (const z of legend) { cxRect(IL, lx - 12, ly - 6, lx, ly + 6, z[0]); lx -= 20; cxTxt(IL, z[1], 19, "C9D1E8", "east", 1080 - lx, ly - 675); lx -= Math.round([...z[1]].length * 11) + 34; }
  return { IL, base: `kahwa_br/cxg_${groups.length}x${n}_v1` };
}
async function cxNames(env, rows, strict = true) { // verified Arabic names (no bare transliteration on a table)
  const need = [];
  for (const r of rows) { r.ar = CX_IDN[r.id] || T2_NAMES[r.id] || tr(r.en); if (/\{\{|[A-Za-z]/.test(r.ar)) need.push(r); }
  if (need.length) {
    const { got, how } = await resolveNames(need.map((r) => "T" + r.en), env);
    for (const r of need) { const a = got["T" + r.en]; if (!a || /[A-Za-z]/.test(a) || (strict && /translit/i.test(how?.["T" + r.en] || ""))) return { err: "unverified name " + r.en }; r.ar = a; }
  }
  for (const r of rows) { const g = guardText(r.ar, true); if (g.block) return { err: "guard " + r.en }; r.ar = g.text; }
  return {};
}
// clinched top spots: nobody else (hosts excluded) can still reach the team's points (ties count as "can reach"). End of group = ESPN rank.
function cxClinched(C, g) {
  const G = C.rr * (g.rows.length - 1), hosts = C.hosts || [], hostIn = g.rows.some((r) => hosts.includes(r.id)), spots = hostIn ? C.spots - 1 : C.spots;
  const cand = g.rows.filter((r) => !hosts.includes(r.id)), allDone = g.rows.every((r) => r.P >= G);
  return cand.filter((r, i) => allDone ? i < spots : cand.filter((o) => o.id !== r.id && o.PTS + 3 * Math.max(0, G - o.P) >= r.PTS).length < spots);
}
async function cxGroupTick__0(env, C, now, dry, out, doPost, allowUaeNt = false) { // -> "posted" | "" ; light unless doPost
  const st = JSON.parse((await env.STATE.get("cxg:" + C.id)) || "{}"); st.k = st.k || {}; st.q = st.q || {};
  const today = t2ymdDZ(now), yest = t2ymdDZ(now - 86400000), tom = t2ymdDZ(now + 86400000);
  const evT = await t2Day(env, C.lg, today, 900), evY = await t2Day(env, C.lg, yest, 3600); if (!evT || !evY) { out.push({ id: C.id, skip: "t2day null" }); return ""; }
  const ev = [...evY, ...evT], done = ev.filter((e) => e.done);
  if (!done.length) return "";
  if (ev.some((e) => e.ko <= now && !t2Terminal(e))) return ""; // a match is live: wait for the matchday
  const lastKO = Math.max(...done.map((e) => e.ko));
  if (now - lastKO < 125 * 60000) return ""; // ~10 min after the final whistle of the last match
  const fresh = now - lastKO < 14 * 3600000;
  const S = await cxStandings(env, C); if (S.err) { out.push({ id: C.id, skip: S.err }); return ""; }
  if (C.minYear && S.year < C.minYear) return "";
  const cards = cxCards(C, S.groups, allowUaeNt); if (!cards.length) return "";
  let changed = false;
  for (const grp of cards) {
    const key = grp.map((g) => g.letter).join(""), Ps = grp.flatMap((g) => g.rows.map((r) => r.P)), lo = Math.min(...Ps), hi = Math.max(...Ps), last = st.k[key] || 0;
    if (hi <= last) continue;
    if (!fresh) { st.k[key] = hi; changed = true; continue; } // old data (go-live, outage): baseline silently, never post late
    let evN = null; const level = lo === hi;
    if (!level) { evN = await t2Day(env, C.lg, tom, 10800); if (!evN || evN.length || now - lastKO < 4 * 3600000) continue; } // postponed game: post once the matchday is surely over
    if (!doPost) return "ready";
    const rows = grp.flatMap((g) => g.rows); const nm = await cxNames(env, rows); if (nm.err) { out.push({ id: C.id, skip: nm.err }); continue; }
    const kk = level ? hi : Object.entries(Ps.reduce((a, p) => ((a[p] = (a[p] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
    const { IL, base } = await cxGroupLayers(env, C, grp, kk, now);
    const R = await cxChain(env, base, IL, "cxg"); if (R.err) { out.push({ id: C.id, skip: R.err }); return ""; }
    const lines = grp.map((g) => `${g.name}: 🥇 ${g.rows[0].ar} (${t2pts(g.rows[0].PTS)})`).join("\n");
    const msg = await resolveCheap(`📊 ترتيب ${C.ar} بعد الجولة ${kk}\n\n${lines}\n\n#[[${C.ar}]] #الترتيب`, env);
    if (!dry) { st.k[key] = hi; await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 }); } // marked before publishing: a crash can lose a post, never duplicate it
    const ok = await cxPublish(env, "cxgroup", msg, R.card, R.story, dry, out, { id: C.id, groups: key, round: kk }, false, allowUaeNt);
    return ok ? "posted" : "";
  }
  // qualified cards (one per tick) for Arab teams / popular clubs
  for (const g of cards.flat()) for (const r of cxClinched(C, g)) {
    if (st.q[r.id]) continue;
    const want = C.clubs ? CX_ARAB_CLUBS.has(r.id) || popular(r.en) : CX_ARAB_NT.test(r.en);
    if (!want || isBanned(r.en, allowUaeNt) || !fresh) { st.q[r.id] = fresh ? "skip" : "old"; changed = true; continue; }
    if (!doPost) return "ready";
    const nm = await cxNames(env, g.rows); if (nm.err) { out.push({ id: C.id, skip: nm.err }); break; }
    const pos = g.rows.findIndex((x) => x.id === r.id) + 1;
        const grows = []; for (const x of g.rows.slice(0, 4)) grows.push({ rank: x.rank, ar: x.ar, crest: await cxCrest(env, x.id, x.logo), pts: x.PTS, P: x.P, me: x.id === r.id });
    const o = { kind: "qual", comp: C.ar, logo: C.logo, round: g.name, W: { ar: r.ar, crest: await cxCrest(env, r.id, r.logo) }, sub: `إلى ${C.qualTo}`,
      group: { tab: g.name, rows: grows, foot: `بعد ${r.P} مباريات · ${r.W} فوز · ${r.D} تعادل · ${r.L} خسارة` } };
    const R = await cxMatchCard(env, o); if (R.err) { out.push({ id: C.id, skip: R.err }); return ""; }
    const msg = await resolveCheap(`✅ رسميًا: ${r.ar} يتأهل إلى ${C.qualTo}\n📊 ${g.name}: ${pos === 1 ? "المتصدر" : "المركز " + pos} برصيد ${t2pts(r.PTS)} بعد ${r.P} مباريات\n\n#[[${C.ar}]] #[[${r.ar}]]`, env);
    if (!dry) { st.q[r.id] = "1"; await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 }); }
    const ok = await cxPublish(env, "cxqual", msg, R.card, R.story, dry, out, { id: C.id, team: r.en }, false, allowUaeNt);
    return ok ? "posted" : "";
  }
  if (changed && !dry) await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 });
  return "";
}

// ---------- round cards (open draw) ----------
async function cxWikiBoxes(env, page, ttl = 900) { // footballbox list from a Wikipedia page: [{sec, date, ko, t1, t2, s1, s2, p1, p2, win}]
  const ck = "cxwk:" + t2hash(page); const c = await env.STATE.get(ck, "json"); if (c) return c;
  let w = ""; try { const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&redirects=1&formatversion=2`, WUA)).json(); w = j.parse?.wikitext || ""; } catch { return null; }
  if (!w) { await env.STATE.put(ck, "[]", { expirationTtl: ttl }); return []; }
  const out = []; let sec = "";
  const MON = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
  const clean = (v) => (v || "").replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, "").replace(/\{\{flagicon[^}]*\}\}/gi, "").replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/'''?/g, "").replace(/<[^>]+>/g, "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const lines = w.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^==+\s*([^=]+?)\s*==+\s*$/); if (hm) { sec = hm[1].trim(); continue; }
    if (!/\{\{\s*[Ff]ootball ?box/.test(lines[i])) continue;
    const P = {}; let j = i + 1, depth = 1;
    for (; j < lines.length && depth > 0; j++) { const L = lines[j]; depth += (L.match(/\{\{/g) || []).length - (L.match(/\}\}/g) || []).length; const m = L.match(/^\s*\|\s*([a-z0-9_]+)\s*=\s*(.*)$/i); if (m) P[m[1].toLowerCase()] = m[2]; }
    i = j - 1;
    const dm = clean(P.date).match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/), tm = (P.time || "").match(/(\d{1,2}):(\d{2})/);
    const ko = dm && MON[dm[2].toLowerCase()] != null ? Date.UTC(+dm[3], MON[dm[2].toLowerCase()], +dm[1], tm ? +tm[1] - 1 : 17, tm ? +tm[2] : 0) : 0; // Algeria UTC+1
    const sm = clean(P.score).replace(/[–—−]/g, "-").match(/(\d+)\s*-\s*(\d+)/), pm = clean(P.penaltyscore || P.penalties || "").replace(/[–—−]/g, "-").match(/(\d+)\s*-\s*(\d+)/);
    const t1 = clean(P.team1), t2 = clean(P.team2);
    let win = null; if (sm && t1 && t2 && !/winner|loser|tbd/i.test(t1 + t2)) { if (+sm[1] !== +sm[2]) win = +sm[1] > +sm[2] ? "h" : "a"; else if (pm && +pm[1] !== +pm[2]) win = +pm[1] > +pm[2] ? "h" : "a"; }
    out.push({ sec, ko, t1, t2, s1: sm ? +sm[1] : null, s2: sm ? +sm[2] : null, p1: pm ? +pm[1] : null, p2: pm ? +pm[2] : null, win, id: "w" + t2hash(sec + t1 + t2 + (P.date || "")) });
  }
  await env.STATE.put(ck, JSON.stringify(out), { expirationTtl: ttl });
  return out;
}
async function cxRoundTies(env, C, now) { // -> {slug: [{id, W, L, wl, ll, sc, ko}]} for the competition's tracked rounds (accumulated in KV)
  if (C.src === "wiki") {
    const B = await cxWikiBoxes(env, C.page); if (!B) return null;
    const R = {}; for (const b of B) { if (!C.secs[b.sec] || !b.win) continue; const h = b.win === "h";
      (R[b.sec] = R[b.sec] || []).push({ id: b.id, W: h ? b.t1 : b.t2, L: h ? b.t2 : b.t1, wid: "", lid: "", wl: "", ll: "", sc: `${h ? b.s1 : b.s2}-${h ? b.s2 : b.s1}${b.p1 != null ? `، ترجيح ${Math.max(b.p1, b.p2)}-${Math.min(b.p1, b.p2)}` : ""}`, ko: b.ko }); }
    return R;
  }
  const key = "cxr:" + C.id; let acc; try { acc = JSON.parse((await env.STATE.get(key)) || "{}"); } catch { acc = {}; } if (!acc || typeof acc !== "object") acc = {}; // corrupt/non-object value behaves like a cache miss (wg43-F02)
  let dirty = false;
  const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  if (!acc._bf) { for (let d = 2; d <= 4; d++) days.unshift(ymd(new Date(now - d * 86400000))); acc._bf = 1; dirty = true; } // one-time backfill
  for (const day of days) for (const e of await cupDay(env, C.lg, day)) {
    if (!C.slugs[e.slug] || !e.win) continue; const list = (acc[e.slug] = acc[e.slug] || []);
    const h = e.win === "h", W = h ? e.home : e.away, L = h ? e.away : e.home; // same tie under its ESPN id and its fm id must not accumulate twice
    if (list.some((x) => x.id === e.id || (cupNorm(x.W) === cupNorm(W) && cupNorm(x.L) === cupNorm(L)))) continue;
    const ws = h ? e.hs : e.as, ls = h ? e.as : e.hs;
    list.push({ id: e.id, W: h ? e.home : e.away, L: h ? e.away : e.home, wid: h ? e.hid : e.aid, lid: h ? e.aid : e.hid, wl: h ? e.hl : e.al, ll: h ? e.al : e.hl,
      sc: `${ws}-${ls}${e.pens ? `، ترجيح ${e.pens}` : ""}`, ko: Date.parse(e.date) }); dirty = true;
  }
  if (dirty) await env.STATE.put(key, JSON.stringify(acc), { expirationTtl: 120 * 86400 });
  return acc;
}
async function cxRoundTick(env, C, now, dry, out, doPost) {
  const R = await cxRoundTies(env, C, now); if (!R) return "";
  const defs = C.src === "wiki" ? C.secs : C.slugs;
  for (const [slug, [need, next]] of Object.entries(defs)) {
    const ties = R[slug] || []; if (!ties.length) continue;
    const pk = `cxrp:${C.id}:${slug}`; if (await env.STATE.get(pk)) continue;
    const lastKO = Math.max(...ties.map((t) => t.ko || 0));
    let pend = 0;
    if (ties.length < need) { // round not complete: post anyway when only 1-2 ties are postponed beyond tomorrow (never wait weeks for a rearranged tie)
      if (ties.length >= need - 2 && now - lastKO > 14 * 3600000) { if (!dry) await env.STATE.put(pk, "old", { expirationTtl: 200 * 86400 }); continue; } // first seen too late (go-live/outage)
      let soon = true;
      if (ties.length >= need - 2 && now - lastKO >= 125 * 60000 && now - lastKO < 14 * 3600000) {
        if (C.src === "wiki") { const B = (await cxWikiBoxes(env, C.page)) || []; soon = B.some((b) => b.sec === slug && !b.win && (!b.ko || Math.abs(b.ko - now) < 36 * 3600000)); }
        else { const E2 = [...(await cupDay(env, C.lg, ymd(new Date(now)))), ...(await cupDay(env, C.lg, ymd(new Date(now + 86400000))))]; soon = E2.some((e) => e.slug === slug && !e.win && e.st !== "post"); }
      }
      if (soon) { await resolveNames(ties.flatMap((t) => ["T" + t.W, "T" + t.L]), env); if (C.src === "wiki") await cxWarmCrests(env, ties); continue; } // warm names/crests while the round is played
      pend = need - ties.length;
    }
    if (now - lastKO > 14 * 3600000) { if (!dry) await env.STATE.put(pk, "old", { expirationTtl: 200 * 86400 }); continue; }
    if (now - lastKO < 125 * 60000) continue;
    if (!doPost) return "ready";
    if (C.src === "wiki" && (await cxWarmCrests(env, ties)) && now - lastKO < 150 * 60000) continue; // badges still being fetched (2 per tick)
    const T = ties.slice(0, need), keys = T.flatMap((t) => ["T" + t.W, "T" + t.L]), RN = await resolveNames(keys, env);
    const unv = keys.filter((k) => !RN.got[k] || /translit/.test(RN.how[k] || ""));
    if (unv.length && now - lastKO < 3 * 3600000) { out.push({ id: C.id, wait: "names not verified yet", n: unv.length }); continue; } // the next ticks keep resolving (5 per tick)
    const names = keys.map((k) => guardText(RN.got[k] || "", true).text);
    if (names.some((x) => !x || /[A-Za-z]|\{\{/.test(x))) { out.push({ id: C.id, skip: "names not ready" }); continue; } // per-slug problem stays per-slug, like every neighbouring skip (wg43-F04)
    const L = CX_ROUNDL[String(need)]; const IL = [];
    IL.push(cxLogoL(C.logo, 112, 968, 104));
    cxTxt(IL, C.ar, 30, "FFD21F", "east", 1080 - 876, 70 - 675);
    const title = `المتأهلون إلى ${next}`; cxTxt(IL, title, cxFit(title, 640, 56, 34), "FFFFFF", "east", 1080 - 876, 140 - 675);
    cxTxt(IL, cxDateTxt(now), 21, "9AA6C8", "west", 50, 168 - 675);
    const x1 = 1040, top = 226, gap = 12;
    for (let i = 0; i < T.length; i++) {
      const c = i % L.cols, r = Math.floor(i / L.cols), cx = x1 - c * (L.cw + gap) - L.cw / 2, cy0 = top + r * (L.ch + gap);
      const crest = C.src === "wiki" ? (await env.STATE.get("crest:w" + t2hash(T[i].W))) || "" : await cxCrest(env, T[i].wid, T[i].wl);
      const dense = L.rows >= 8;
      IL.push(cxCrestL(crest, dense ? 44 : Math.min(L.crest, 100), cx, cy0 + L.ch * (dense ? 0.335 : 0.32)));
      cxAt(IL, names[2 * i], cxFit(names[2 * i], L.cw - 24, dense ? 22 : L.name, 13), "FFFFFF", cx, cy0 + L.ch * (dense ? 0.645 : 0.64));
      const sub = `على حساب ${names[2 * i + 1]}`; cxAt(IL, sub, cxFit(sub, L.cw - 24, dense ? 14 : L.sub, 10), "9AA6C8", cx, cy0 + L.ch * (dense ? 0.875 : 0.85));
    }
    for (let i = T.length; i < T.length + pend; i++) { const c = i % L.cols, r = Math.floor(i / L.cols), cx = x1 - c * (L.cw + gap) - L.cw / 2, cy0 = top + r * (L.ch + gap);
      IL.push(cxCrestL("", L.rows >= 8 ? 44 : Math.min(L.crest, 100), cx, cy0 + L.ch * (L.rows >= 8 ? 0.335 : 0.32))); cxAt(IL, "مباراة مؤجلة", cxFit("مباراة مؤجلة", L.cw - 24, L.rows >= 8 ? 22 : L.name, 13), "9AA6C8", cx, cy0 + L.ch * (L.rows >= 8 ? 0.645 : 0.64)); }
    const R2 = await cxChain(env, `kahwa_br/cxr_${need}_v2`, IL, "cxr"); if (R2.err) { out.push({ id: C.id, skip: R2.err }); return ""; }
    const lines = T.map((t, i) => `• ${names[2 * i]} على حساب ${names[2 * i + 1]} (${t.sc})`).join("\n");
    const msg = await resolveCheap(`✅ المتأهلون إلى ${next} في ${C.ar}:\n\n${lines}${pend ? `\n⏳ ${pend === 1 ? "مباراة واحدة مؤجلة لم تُلعب بعد" : "مباراتان مؤجلتان لم تُلعبا بعد"}` : ""}\n\n#[[${C.ar}]]`, env);
    if (!dry) await env.STATE.put(pk, "1", { expirationTtl: 200 * 86400 });
    const ok = await cxPublish(env, "cxround", msg, R2.card, R2.story, dry, out, { id: C.id, slug, ties: T.length });
    return ok ? "posted" : "";
  }
  if (C.src === "wiki" && doPost !== null) return await cxWikiKO(env, C, now, dry, out, doPost); // qualified cards for big Algerian clubs + final
  return "";
}
async function cxWarmCrests(env, ties, n = 2) { let k = 0; for (const t of ties) { if (await env.STATE.get("crest:w" + t2hash(t.W))) continue; if (k++ >= n) return k; await cxTsdbCrest(env, t.W); } return k > n ? k : 0; } // -> >0 while badges are missing
// Algerian Cup (Wikipedia): qualified card for a big Algerian club (kickoff < 6 h, page lag) and the champion card for the final
async function cxWikiKO(env, C, now, dry, out, doPost) {
  const B = await cxWikiBoxes(env, C.page); if (!B) return "";
  for (const b of B) {
    if (!b.win || !b.ko || !(C.secs[b.sec] || b.sec === C.final)) continue;
    const fin = b.sec === C.final, h = b.win === "h", W = h ? b.t1 : b.t2, L = h ? b.t2 : b.t1;
    if (!fin && !(popular(W) || popular(L))) continue;
    const qk = "cxw:" + b.id; if (await env.STATE.get(qk)) continue;
    if (now - b.ko > 6 * 3600000 || now < b.ko + 100 * 60000) { if (now - b.ko > 6 * 3600000 && !dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); continue; }
    if (!doPost) return "ready";
    return (await cxFinalPost(env, { ...C, round: fin ? "النهائي" : ROUND_AR_WIKI[b.sec] || "" }, b, fin, dry, out, qk)) ? "posted" : "";
  }
  return "";
}
const ROUND_AR_WIKI = { "Round of 64": "دور الـ64", "Round of 32": "دور الـ32", "Round of 16": "ثمن النهائي", "Quarter-finals": "ربع النهائي", "Semi-finals": "نصف النهائي", "Final": "النهائي" };
async function cxTsdbCrest(env, name) { // Algerian / other clubs without ESPN ids: TheSportsDB badge, cached by name
  const k = "crest:w" + t2hash(name), c = await env.STATE.get(k); if (c) return c === "none" ? "" : c;
  if (await env.STATE.get("tsdb429")) return "";
  try { const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(name)}`, EH); if (r.status === 429) { await env.STATE.put("tsdb429", "1", { expirationTtl: 600 }); return ""; }
    const j = await r.json(); const x = (j.teams || []).find((t) => t.strSport === "Soccer" && t.strBadge && teamKey(t.strTeam).k === teamKey(name).k); // name match only: the old African-country fallback could return a DIFFERENT club's badge (wg43-F01)
    await env.STATE.put(k, x ? x.strBadge : "none", { expirationTtl: x ? 400 * 86400 : 7 * 86400 }); return x ? x.strBadge : ""; } catch { return ""; }
}
// b: {t1,t2,s1,s2,p1,p2,win,ko}; champion (fin) or qualified card + caption
async function cxFinalPost(env, C, b, fin, dry, out, qk, crests = {}) {
  const h = b.win === "h", W = h ? b.t1 : b.t2, L = h ? b.t2 : b.t1;
  if (isBanned(W + " " + L) || (C.noSaudi && CX_SAUDI.test(W + " " + L))) { if (!dry) await env.STATE.put(qk, "rule", { expirationTtl: 200 * 86400 }); return false; }
  const nm = (await resolveCheap(`${tr(b.t1)}\n${tr(b.t2)}`, env)).split("\n"); if (nm.length < 2 || nm.some((x) => /[A-Za-z]|\{\{/.test(x))) { out.push({ id: C.id, skip: "names" }); return false; }
  const c1 = crests.h || await cxTsdbCrest(env, b.t1), c2 = crests.a || await cxTsdbCrest(env, b.t2); // "" is a missing badge, not a known-no-badge: fall through to the name search like the || chain at L4143 (wg44-F02)
  const pens = b.p1 != null && b.p2 != null ? `بركلات الترجيح ${Math.max(b.p1, b.p2)} مقابل ${Math.min(b.p1, b.p2)}` : "";
  const Wa = h ? nm[0] : nm[1], La = h ? nm[1] : nm[0];
  const o = { kind: fin ? "champ" : "qual", comp: C.ar, logo: C.logo, round: C.round || (fin ? "النهائي" : ""), W: { ar: Wa, crest: h ? c1 : c2 }, sub: `على حساب ${La}`,
    H: { ar: nm[0], crest: c1, s: String(b.s1) }, A: { ar: nm[1], crest: c2, s: String(b.s2) }, note: pens,
    box: fin ? { tab: "يتوج باللقب", l1: `${Wa} بطلًا ${cxLil(C.ar)}`, l2: cxDayTxt(new Date(b.ko).toISOString()), l3: "" } : { tab: "الدور القادم", l1: "المنافس القادم يتحدد بالقرعة", l2: "", l3: "" } };
  const R = await cxMatchCard(env, o); if (R.err) { out.push({ id: C.id, skip: R.err }); return false; }
  const so = (v) => (v != null ? ` (${v})` : "");
  const head = fin ? `🏆 ${Wa} يتوج بلقب ${C.ar} على حساب ${La}` : `✅ ${Wa} يتأهل في ${C.ar}${C.round ? ` (${C.round})` : ""} على حساب ${La}`;
  const msg = await resolveCheap(`${head}${pens ? " " + pens : ""}\n\n${nm[0]} ${b.s1}${so(b.p1)}\n${nm[1]} ${b.s2}${so(b.p2)}${pens ? "\n(ركلات الترجيح بين القوسين)" : ""}\n\n${fin ? "" : "🔜 المنافس القادم يتحدد بالقرعة.\n\n"}#[[${C.ar}]] #[[${Wa}]]`, env);
  const ok = await cxPublish(env, fin ? "champion" : "qualified", msg, R.card, R.story, dry, out, { id: C.id }, fin);
  if (ok && !dry) await env.STATE.put(qk, "1", { expirationTtl: 200 * 86400 }); // mark only after a known-good publish: a refused publish stays retryable (wg44-F03)
  return ok;
}
// one-match finals outside ESPN (TheSportsDB event / Wikipedia footballbox)
async function cxFinalTick(env, F, now, dry, out, doPost) {
  const qk = "cxf:" + F.id; if (await env.STATE.get(qk)) return "";
  let b = null, crests = {};
  if (F.src === "tsdb") {
    let e = null; try { const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/lookupevent.php?id=${F.ev}`, EH); if (r.status === 429) return ""; e = (await r.json()).events?.[0]; } catch { return ""; }
    if (!e) return "";
    const ko = Date.parse((e.strTimestamp || `${e.dateEvent}T${e.strTime}`) + "Z");
    if (!(now > ko + 105 * 60000)) return "";
    if (now - ko > 5 * 3600000) { if (!dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); return ""; }
    if (!/^(FT|AET|PEN|AP|Match Finished)/i.test(e.strStatus || "") || e.intHomeScore == null || e.intHomeScore === "") return "";
    b = { t1: e.strHomeTeam, t2: e.strAwayTeam, s1: +e.intHomeScore, s2: +e.intAwayScore, p1: null, p2: null, ko, win: +e.intHomeScore > +e.intAwayScore ? "h" : +e.intHomeScore < +e.intAwayScore ? "a" : null };
    crests = { h: e.strHomeTeamBadge || "", a: e.strAwayTeamBadge || "" };
    if (!b.win && F.wiki) { const W = await cxWikiBoxes(env, F.wiki, 600); const x = (W || []).find((y) => y.win && y.p1 != null); if (x && teamKey(x.t1).k === teamKey(b.t1).k && x.s1 === b.s1 && x.s2 === b.s2) { b.p1 = x.p1; b.p2 = x.p2; b.win = x.win; } }
    if (!b.win) return ""; // draw without a reliable shootout result: never guess the winner (retries until KO+5h)
  } else {
    const B = await cxWikiBoxes(env, F.page, 600); if (!B) return "";
    b = B.filter((x) => !F.sec || x.sec === F.sec).find((x) => x.win && x.ko && x.ko < now); if (!b) return "";
    if (now - b.ko > 6 * 3600000) { if (!dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); return ""; }
    if (now < b.ko + 105 * 60000) return "";
  }
  if (!doPost) return "ready";
  return (await cxFinalPost(env, F, b, true, dry, out, qk, crests)) ? "posted" : "";
}

function cxSetBudget(n) { NM_BUDGET = n; } // tests only
// cupRun card (qualified / champion) — rendered from a queued job (see cupRun) in the cups slot
async function cxCupJob__0(env, j, dry, out, allowUaeNt = false) {
  const { C, e, W, L, wid, rAr, fin, rnd, howC, nx, msg } = j;
  if (!dry && Date.now() - Date.parse(e.date) > 5 * 3600000) { out.push({ kind: "", skip: "queued card too old", id: e.id }); return; }
  const mq = (x) => String(x || "").replace(/^(\d+)-(\d+)$/, "$1 مقابل $2");
  const nm = (await resolveCheap(`${tr(W)}\n${tr(L)}\n${nx && nx.opp ? (nx.home ? `${tr(W)} × ${tr(nx.opp)}` : `${tr(nx.opp)} × ${tr(W)}`) : ""}\n${tr(e.home)}\n${tr(e.away)}`, env)).split("\n");
  const hl = (await cxCrest(env, e.hid, e.hl)) || (await cxTsdbCrest(env, e.home)), al = (await cxCrest(env, e.aid, e.al)) || (await cxTsdbCrest(env, e.away)), wl = e.win === "h" ? hl : al;
  const noteC = e.pens ? `بركلات الترجيح ${mq(e.pens)}${e.agg ? ` · مجموع المباراتين ${mq(e.agg)}` : ""}` : e.ag ? `بقاعدة الهدف خارج الديار · ${mq(e.agg)}` : e.agg ? `مجموع المباراتين ${mq(e.agg)}` : "";
  const box = fin ? { tab: "يتوج باللقب", l1: `${nm[0]} بطلًا ${cxLil(C.ar)}`, l2: cxDayTxt(e.date), l3: "" }
    : nm[2] ? { tab: "المباراة القادمة", l1: nm[2], l2: cxDayTxt(nx.date), l3: "", t3: { dz: hhmm(nx.date, 1), g: hhmm(nx.date, 0), k: hhmm(nx.date, 3) } }
    : nx && nx.banned ? { tab: "الدور القادم", l1: "إلى الدور القادم", l2: "", l3: "" } : { tab: "الدور القادم", l1: C.nx || "المنافس القادم يتحدد بالقرعة", l2: "", l3: "" };
  const V2 = await cxMatchCard(env, { kind: fin ? "champ" : "qual", comp: C.ar, logo: C.logo, round: rAr, W: { ar: nm[0], crest: wl }, sub: `على حساب ${nm[1]}`,
    H: { ar: nm[3], crest: hl, s: String(e.hs) }, A: { ar: nm[4], crest: al, s: String(e.as) }, note: noteC, box });
  let img = V2.card, story = V2.story;
  if (V2.err) { // old base as fallback
    const IL = []; xl(IL, `${C.ar}${rnd}`, csz(`${C.ar}${rnd}`, 1500, 40), "FFFFFF", "north", 0, 212);
    if ((CAF_LG.has(C.k) || CAF_LOGO_KEYS.has(C.logo)) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[C.k] || C.logo, 110, "north", 0, 34));
    xl(IL, nm[0], csz(nm[0], 900, 76), "FFD400", "north", 0, 330); xl(IL, `على حساب ${nm[1]}`, 40, "FFFFFF", "north", 0, 440);
    if (howC) xl(IL, howC, csz(howC, 940, 36), "FFFFFF", "north", 0, 505);
    if (nm[2]) { xl(IL, "المباراة القادمة", 38, "FFD400", "north", 0, 620); xl(IL, nm[2], csz(nm[2], 900, 46), "FFFFFF", "north", 0, 680);
      xl(IL, `غرينتش ${hhmm(nx.date, 0)}`, 40, "FFD400", "north", 0, 752); xl(IL, `الجزائر ${hhmm(nx.date, 1)}`, 26, "DDE2F0", "north", 300, 762); xl(IL, `السعودية ${hhmm(nx.date, 3)}`, 26, "DDE2F0", "north", -300, 762); }
    else if (fin) xl(IL, "يتوج باللقب", 52, "FFD400", "north", 0, 640);
    else xl(IL, C.nx || "المنافس القادم يتحدد بالقرعة", 40, "FFD400", "north", 0, 640);
    img = await xurlBig(fin ? "br/champ_v1" : "qual", IL); story = dry ? "" : "@card";
  }
  await cxPublish(env, fin ? "champion" : "qualified", msg, img, story, dry, out, { lg: C.k, v2: !V2.err }, fin, allowUaeNt);
}
// ---------- scheduler ----------
function cxComps(env, d) { // competitions whose window includes Algiers date d (or the day before, for after-midnight posts)
  const y = cxDZ(Date.parse(d + "T12:00:00Z") - 86400000), act = (w) => cxIn(w, d) || cxIn(w, y);
  return [
    ...CX_GROUPS.filter((C) => !cxOff(env, C.id) && cxFlag(env, C.flag) && (C.auto ? d >= C.auto : act(C.win))).map((C) => ({ t: "g", C })),
    ...CX_ROUNDS.filter((C) => !cxOff(env, C.id) && act(C.win)).map((C) => ({ t: "r", C })),
    ...CX_FINALS.filter((C) => !cxOff(env, C.id) && act(C.win)).map((C) => ({ t: "f", C })),
  ];
}
async function cxActive(env, now) { // -> list of comps with matches yesterday/today/tomorrow (computed every 6 h, ~2 subrequests per comp)
  const bucket = Math.floor((now + 3600000) / 21600000), k = "cxact:" + bucket, c = await env.STATE.get(k, "json"); if (c) return { list: c, fresh: false };
  const d = cxDZ(now), list = [], comps = cxComps(env, d);
  for (const x of comps) {
    if (x.t === "g") {
      if (x.C.auto) { const S = await cxStandings(env, x.C); if (S.err || S.year < (x.C.minYear || 0) || !S.groups.some((g) => g.rows.some((r) => r.P > 0))) continue; }
      const a = await t2Day(env, x.C.lg, t2ymdDZ(now), 900), b = await t2Day(env, x.C.lg, t2ymdDZ(now - 86400000), 3600);
      if ((a && a.length) || (b && b.length)) list.push(x.C.id);
    } else if (x.t === "r") {
      if (x.C.src === "wiki") { const B = await cxWikiBoxes(env, x.C.page, 3600); if (B && B.some((b) => b.ko && Math.abs(b.ko - now) < 2 * 86400000)) list.push(x.C.id); }
      else { const a = await cupDay(env, x.C.lg, ymd(new Date(now))), b = await cupDay(env, x.C.lg, ymd(new Date(now - 86400000))); if (a.length || b.length) list.push(x.C.id); }
    } else list.push(x.C.id);
  }
  await env.STATE.put(k, JSON.stringify(list), { expirationTtl: 22000 });
  return { list, fresh: comps.some((x) => x.t !== "f") }; // fresh = this call used subrequests: "f" comps spend none (wg44-F04)
}
// one tick: returns {ran:false} when nothing is active (the caller then runs the normal yt/lineup/cups slot)
async function cupsTick(env, o = {}) {
  const now = o.now || Date.now(), dry = !!o.dry || env.ENABLED2 !== "true", out = [];
  if (env.CUPS_X === "false") return { ran: false, out };
  { let Q; try { Q = JSON.parse((await env.STATE.get("cxq")) || "[]"); } catch { Q = []; } if (!Array.isArray(Q)) Q = []; // corrupt queue value must not kill the whole cups slot (wg44-F01)
    if (Q.length && !o.only) { const j = Q.shift(); await env.STATE.put("cxq", JSON.stringify(Q), { expirationTtl: 86400 }); // removed before publishing: never a duplicate
      try { await cxCupJob(env, j, dry, out); } catch (err) { out.push({ skip: "cup job error " + String(err).slice(0, 80) }); } return { ran: true, out }; } }
  const A = o.only ? { list: [o.only], fresh: false } : await cxActive(env, now);
  if (!A.list.length || A.fresh) return { ran: A.fresh, out }; // a fresh compute used subrequests: work starts next tick (own budget)
  if (!o.force) { if (await env.STATE.get("cxlock")) return { ran: true, out: [{ skip: "locked" }] }; await env.STATE.put("cxlock", "1", { expirationTtl: 240 }); }
  try {
    const all = cxComps(env, cxDZ(now)).filter((x) => A.list.includes(x.C.id)), rot = Math.floor(now / 900000) % Math.max(1, all.length);
    const order = [...all.slice(rot), ...all.slice(0, rot)];
    for (const x of order) { // first competition with something ready posts; the others only accumulate (light)
      const fn = x.t === "g" ? cxGroupTick : x.t === "r" ? cxRoundTick : cxFinalTick;
      const r = await fn(env, x.C, now, dry, out, true);
      if (r === "posted") break;
    }
    if (!out.some((x) => x.kind)) { // nothing posted: prepare crests for the coming matchdays (TheSportsDB, max 3 per tick)
      for (const x of order.filter((y) => y.t === "g" && y.C.clubs)) { const S = await cxStandings(env, x.C); if (S.err) continue; await cxCrestPrep(env, S.groups.flatMap((g) => g.rows), 3); break; }
    }
  } finally { if (!o.force) await env.STATE.delete("cxlock"); }
  return { ran: true, out };
}
// daily 10:00 UTC: crest prep for clubs of CAF group stages starting within 5 days (draw groups appear on ESPN after the draw)
async function cxPrep(env, now = Date.now()) {
  const d5 = cxDZ(now + 5 * 86400000);
  for (const C of CX_GROUPS.filter((c) => c.clubs && !cxOff(env, c.id) && (cxIn(c.win, d5) || cxIn(c.win, cxDZ(now))))) {
    const S = await cxStandings(env, C); if (S.err || !S.groups.length) continue;
    const rows = S.groups.flatMap((g) => g.rows); await cxCrestPrep(env, rows, 4); await cxNames(env, rows, true); break;
  }
}

// ===== Daily calendar v1 (2026-10-27 ~23:00 CET, user "اجل كل شيء اوتوماتيكي") =====
// - ALBUMS: bufferPost(image = [urls]) publishes ONE multi-image Facebook post through the normal chain
//   (Buffer/Zernio/WoopSocial/ShapelessAI/Hermoso accept several images; Make = first card only, last).
// - POST /album {key, images[], message, story?, storyKind?, tier?, dry?}  (x-kahwa-key = QUOTA_KEY) — used by the gateway
//   (cup round albums, spotlight card) and internally (league after-round album = table v2 + scorers).
// - After a league round: table v2 + top scorers = ONE album (ROUND_ALBUM=true). 00:30-10:30 Algiers -> held to 10:30 (was 09:40 until 2026-10-28, best-times).
// - TOP kickoff card used to be dropped when that match's lineup card was published (KO_MERGE=true) — REMOVED 2026-11-14 by owner order: kickoff posts even after the lineup card.
// - Daily feed cap tiers (limits scale with FB_CAP, default 35; DAILY_CAP default 30): A never dropped (TOP FT) · R reserved (videos,
//   albums, spotlight) < FB_CAP · B (TOP kickoff/lineup, cup cards) < FB_CAP - 2 · C (others) < DAILY_CAP · D (second-tier lineups)
//   < DAILY_CAP, and < DAILY_CAP - 3 before 21:00 Algiers. (Was "FB_CAP=50 / R < 50 / B < 33": those three numbers are jointly
//   unsatisfiable — with the default FB_CAP=35, R < 35 and B < 33; the old comment mixed the two settings.)
// Switches (meta vars): ROUND_ALBUM, KO_MERGE, CAL_ALBUM (the /album endpoint), CAP_TIERS. Each "false" = previous behaviour.
let CAP_TIER = "";
const dzHM = (ms = Date.now()) => { const d = new Date(ms + 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); }; // Algiers minutes of day (UTC+1, no DST)
function capAllowed(env, tier, n, exempt) {
  const FB = parseInt(env.FB_CAP || "35"), C = parseInt(env.DAILY_CAP || "30");
  if (env.CAP_TIERS === "false") return exempt || n < C;
  if (tier === "A") return true;
  if (tier === "R") return n < FB;
  if (tier === "B" || (exempt && !tier)) return n < FB - 2;
  if (tier === "D") return n < C && (dzHM() >= 21 * 60 || n < C - 3);
  return n < C;
}
const asList = (image) => (Array.isArray(image) ? image.filter(Boolean) : image ? [image] : []);
const THREE_CLOCK_RE = /(?<![\d:])\d{1,2}:\d{2}(?![\d:])/;
function threeClockOk(msg) { return !THREE_CLOCK_RE.test(String(msg || "")) || (/غرينتش/.test(msg) && /السعودية/.test(msg) && /الجزائر/.test(msg)); }

// ----- album publishing (one feed post) -----
async function publishAlbum(env, o) { // o: {key, images[], message, story?, storyKind?, tier?, dry?} -> {via, provider?, story?}
  const images = asList(o.images).slice(0, 10);
  if (!images.length || images.some((u) => !/^https:\/\/res\.cloudinary\.com\//.test(u))) return { via: "bad_images" };
  let msg = tagify(String(o.message || ""));
  if (isBanned(msg)) return { via: "banned" };
  if (!threeClockOk(msg)) { await guardLog(env, "three_clock_missing", msg, ["album"]); return { via: "three_clock_missing" }; }
  const ak = "alb:" + String(o.key || (await sha16(images.join("|")))).slice(0, 120);
  if (o.dry) return { via: "dry", key: ak, n: images.length, message: msg };
  if (!(await claimOnce(env, ak, 30 * 86400, "pending:" + Date.now()))) return { via: "dup", key: ak };
  CAP_TIER = o.tier || "R";
  let capOk; try { capOk = await dayCap(env, false); } finally { CAP_TIER = ""; }
  if (!capOk) { await unclaim(env, ak); return { via: "cap" }; }
  let via = "", provider = "";
  const bp = await bufferPost(env, msg, images.length === 1 ? images[0] : images);
  if (bp === true) { via = "chain"; provider = LAST_VIA; }
  else if (bp) via = String(bp); // guard_block / dup_block / quota_skip: nothing (new) went out, no Make
  else if (env.MAKE_WEBHOOK3) { // Make = feed photo only: first card (never N separate posts)
    const mon = "count2:" + new Date().toISOString().slice(0, 7), c = parseInt((await env.STATE.get(mon)) || "0");
    if (c < parseInt(env.MONTHLY_CAP2 || "450")) {
      await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
      const r = await fetch(env.MAKE_WEBHOOK3, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: "", image: images[0] }) }).catch(() => null);
      via = r && r.ok ? "make_first_card" : "fail"; provider = "make";
    } else via = "fail";
  } else via = "fail";
  const out = via === "chain" || via === "make_first_card";
  if (out) { await claimSet(env, ak, provider || via); fpNote(o.storyKind === "table2" ? "round_album" : o.storyKind === "spotlight" ? "spotlight" : "calalbum", ak); }
  else { await capUndo(env); if (via === "fail" || via === "guard_block") await unclaim(env, ak); } // nothing went out: daily-cap slot back
  let st = null;
  if (out && o.story && env.STORY_PLAN !== "false") { try { st = await postStory(env, { kind: o.storyKind || "album", key: "alb:" + (await sha16(o.story)) }, msg.split("\n")[0], "", o.story); } catch (e) { st = { err: String(e).slice(0, 120) }; } }
  await env.STATE.put("alblast", JSON.stringify({ t: new Date().toISOString(), key: ak, via, provider, n: images.length, story: st && (st.ok ? "ok" : st.why || st.via || "no") }), { expirationTtl: 30 * 86400 });
  return { via, provider, key: ak, story: st };
}
async function claimSet(env, key, v) { try { await quotaDO(env, { op: "kc_put", k: key, v: String(v), ttl: 30 * 86400 }); } catch {} }

// ----- after-round album queue (held 00:30-10:30 Algiers, or deferred when the tick's subrequest budget is used up) -----
const HOLD_TO = 10 * 60 + 30; // Algiers minutes: overnight after-round albums wait for 10:30 (morning reel 09:00 gets ~90 min alone; was 09:40)
function holdUntil(now = Date.now(), to = HOLD_TO) { // Algiers 00:30-10:30 -> 10:30 that morning (ms); else 0
  const m = dzHM(now); if (m < 30 || m >= to) return 0;
  const d = new Date(now + 3600000); d.setUTCHours(Math.floor(to / 60), to % 60, 0, 0); return d.getTime() - 3600000;
}
async function albQueue(env, item) { const q = JSON.parse((await env.STATE.get("albq")) || "[]"); if (!q.some((x) => x.key === item.key)) q.push(item); await env.STATE.put("albq", JSON.stringify(q.slice(-12)), { expirationTtl: 3 * 86400 }); }
async function albDrain(env, now = Date.now(), dry = false) { // at most one due album per call
  const q = JSON.parse((await env.STATE.get("albq")) || "[]"); if (!q.length) return null;
  const i = q.findIndex((x) => (x.due || 0) <= now); if (i < 0) return null;
  const it = q[i]; q.splice(i, 1); if (!dry) await env.STATE.put("albq", JSON.stringify(q), { expirationTtl: 3 * 86400 });
  if (now - (it.made || now) > 14 * 3600000) return { key: it.key, skip: "stale (>14h)" };
  let scorers = it.scorersLg ? (it.images[1] ? "ok" : "missing") : "none";
  if (it.scorersLg && !it.images[1]) { const S = await scorersCapture(env, it.scorersLg); if (S) { it.images.push(S.image); it.message = it.message.replace("\n\n#", `\n${S.lead}\n\n#`); scorers = "ok"; } }
  return { key: it.key, scorers, ...(await publishAlbum(env, { key: it.key, images: it.images, message: it.message, story: it.story, storyKind: "table2", tier: "R", dry })) };
}
let SC_CAPTURE = null;
async function scorersCapture(env, lg) { // renders the scorers card without posting -> {image, lead, msg} | null
  const C = T2_COMPS.find((c) => c.lg === lg); if (!C || !LG_LOGO[lg]) return null;
  SC_CAPTURE = {}; try { await scorersCard(env, { k: C.lg, ar: C.ar }, true, []); } catch {} const r = SC_CAPTURE.res || null; SC_CAPTURE = null; return r;
}
// table v2 "round" post replaced by an album (table + scorers); returns true when queued/published
async function t2RoundAlbum(env, C, T, kind, dry, out, why, F, now) {
  const R = await t2Render(env, C, T, kind);
  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  let msg = await resolveCheap(t2Caption(C, T, kind), env);
  if (isBanned(msg)) { out.push({ lg: C.lg, skip: "banned" }); return false; }
  const key = `t2r:${C.lg}:${T.n}:${String(T.sig || "").slice(0, 24)}`;
  const item = { key, images: [R.card], message: msg, story: R.story, made: now, due: holdUntil(now), scorersLg: LG_LOGO[C.lg] ? C.lg : "" };
  // mark the table as posted BEFORE publishing (a crash can lose a post, never duplicate it)
  if (!dry) {
    const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind, album: 1 });
    await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
    await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
  }
  if (item.due || (F && F.fetched > 4) || dry) { // held to 10:30, or no subrequest budget left for scorers + publishing in this tick
    if (!dry) await albQueue(env, item);
    out.push({ lg: C.lg, kind: "round_album", queued: true, due: item.due ? new Date(item.due).toISOString() : "next tick", why, card: R.card, story: R.story, message: msg });
    return true;
  }
  const S = item.scorersLg ? await scorersCapture(env, C.lg) : null;
  if (S) { item.images.push(S.image); item.message = msg.replace("\n\n#", `\n${S.lead}\n\n#`); }
  const res = await publishAlbum(env, { key, images: item.images, message: item.message, story: R.story, storyKind: "table2", tier: "R" });
  out.push({ lg: C.lg, kind: "round_album", why, images: item.images, message: item.message, scorers: S ? "ok" : (item.scorersLg ? "missing" : "none"), ...res });
  return true;
}
// lineup published for a match -> its kickoff card is not needed (TOP matches)
const luKey = (a, b) => "luk:" + [a, b].map((x) => teamLookup(x) || teamKey(x).k).sort().join("|");

const GOALBOT = {
  async scheduled(event, env0, ctx0) {
    const env = wrapState(env0), ctx = { waitUntil: (p) => ctx0.waitUntil(Promise.resolve(p).catch(() => null).finally(() => kvFlush(env))) }; // DO state store + KV op counter
    await tagsLoad(env).catch(() => null); // hashtag dictionary v2
    const c = event.cron; NM_BUDGET = 5; CLAIM_CRIT = false; CAF_EMB_ON = env0.CAF_MARKS !== "false"; CAF_FORCE_EMB = env0.CAF_EMBLEM === "true";
    const tU = new Date(event.scheduledTime), mU = tU.getUTCMinutes(), hU = tU.getUTCHours();
    const m5 = mU % 5 === 0; // 2026-11-10: single "* * * * *" trigger (goalbot consolidated move, Option A) — route by wall-clock time, not by cron string; old cron-string checks kept as OR-fallbacks only
    const daily = c === "0 6,9,10 * * *" || (mU === 0 && (hU === 6 || hU === 9 || hU === 10)); // daily first: 06:00 fixtures, 09:00 standings+bracket, 10:00 on-this-day+cxPrep
    ctx.waitUntil(foEvaluate(env).catch(() => null)); // failover liveness check on every tick (tffh copy only; shadow mode logs WOULD POST, armed mode posts via foPost)
    if (c === "0 6 * * *" || (daily && hU === 6)) { ctx.waitUntil(fixturesRun(env)); return; }
    if (c === "0 9 * * *" || (daily && hU === 9)) { ctx.waitUntil(standingsRun(env).then(() => bracketRun(env))); return; }
    if (daily && hU !== 10) return;
    if (c === "0 10 * * *" || daily) { ctx.waitUntil(onThisDayRun(env).then(() => cxPrep(env))); return; } // weekly scorersRun replaced by per-league scorersCard after each round (2026-10-26)
    if ((c === "*/5 * * * *" || m5) && env.TABLE_V2 === "true" && env.TABLE_V2_CRON === "slot" && mU % 15 === 10) { ctx.waitUntil(table2Tick(env).finally(() => fpFlush(env))); return; }
    if ((c === "*/5 * * * *" || m5) && env.CUPS_X !== "false" && mU % 15 === 0) { ctx.waitUntil(cupsTick(env).then((r) => (r.ran ? null : ytRun(env).then(() => lineupRun(env)).then(() => cupRun(env)))).finally(() => fpFlush(env))); return; } // cups automation slot (falls back when idle)
    if (c === "*/5 * * * *" || m5) { ctx.waitUntil(ytRun(env).then(() => lineupRun(env)).then(() => cupRun(env)).finally(() => fpFlush(env))); return; }
    ctx.waitUntil(run(env).catch(() => null).then(() => kickoffTick(env).catch(() => null)).then(() => { CLAIM_CRIT = false; return storyDrain(env); }).catch(() => null)); // per-minute path: feed goals first, then the ESPN kickoff detector (KO_DETECT=false disables it)
  },
  async _fetchMain(req, env0) { // GET /?dry=1 to preview without posting
    const env = wrapState(env0); NM_BUDGET = 5; CLAIM_CRIT = false;
    if (new URL(req.url).pathname === "/tags") { try { return await tagsRoute(req, env); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 160) }, { status: 500 }); } }
    await tagsLoad(env).catch(() => null); // hashtag dictionary (KV tags:dict, <= 1 read / 10 min / isolate)
    if (new URL(req.url).pathname === "/dostats") { // #27: QuotaDO rows written today (self-counted); x-kahwa-key = QUOTA_KEY
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      try { return Response.json(await quotaDO(env0, { op: "wc" })); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 120), writes: null }); }
    }
    if (new URL(req.url).pathname === "/kvthr") { // KV guard v2: POST {src, ops:{r,w,d,l,err,limitHit}, lvl?, why?} (x-kahwa-key = QUOTA_KEY)
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      try { return Response.json(await quotaDO(env0, { op: "kc_stats", src: b.src, ext: b.ops, lvl: b.lvl, why: b.why })); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 120) }, { status: 500 }); }
    } CAF_EMB_ON = env0.CAF_MARKS !== "false"; CAF_FORCE_EMB = env0.CAF_EMBLEM === "true";
    if (new URL(req.url).pathname === "/quota") { // daily quota gate API (X-Kahwa-Key = secret QUOTA_KEY)
      const u = new URL(req.url), q = u.searchParams;
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const prefix = q.get("test") === "1" ? "qtest:" : "q24:", max = parseInt(q.get("max") || "") || QUOTA_MAX;
      const kind = q.get("kind"), op = q.get("op") || (req.method === "POST" ? "reserve" : "status");
      if (op === "status" || !kind) return Response.json({ ok: true, story: await quotaStatus(env, "story", prefix, max), reel: await quotaStatus(env, "reel", prefix, max), lastSkip: JSON.parse((await env.STATE.get(prefix === "q24:" ? "qskip" : "qskip_test")) || "null"), test: prefix === "qtest:" });
      if (!QUOTA_KINDS.includes(kind) || req.method !== "POST") return Response.json({ ok: false, err: "kind must be story|reel, POST" }, { status: 400 });
      if (op === "reserve") return Response.json(await quotaReserve(env, kind, prefix, max, q.get("note") || ""));
      if (op === "release") return Response.json(await quotaRelease(env, kind, q.get("ts"), prefix));
      if (op === "clear") return Response.json(await quotaDO(env, { op: "clear", kind, prefix }));
      if (op === "seed") return Response.json(await quotaDO(env, { op: "seed", kind, prefix, list: await req.json().catch(() => []) })); // body: [ms timestamps] already published
      return Response.json({ ok: false, err: "op?" }, { status: 400 });
    }
    if (new URL(req.url).pathname === "/album" && req.method === "POST") { // daily calendar v1: one multi-image post (gateway albums / spotlight)
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (env.CAL_ALBUM === "false") return Response.json({ via: "off" });
      const b = await req.json().catch(() => ({}));
      if (env.ENABLED2 !== "true" && !b.dry) return Response.json({ via: "disabled" });
      { const r = await publishAlbum(env, b); try { await fpFlush(env); } catch {} return Response.json(r); } }
    if (new URL(req.url).pathname === "/cal") { const q = new URL(req.url).searchParams; // daily feed counter shared with the gateway
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); // wg46 (merged): ?k= query auth removed — header only
      const k = "pday:" + new Date().toISOString().slice(0, 10); let n = parseInt((await env.STATE.get(k)) || "0"); if (Number.isNaN(n)) n = 0; // wg13-F01: corrupt pday: ("NaN") counts as 0 — the count op must not re-write "NaN"
      if (q.get("op") === "count" && req.method === "POST") { await env.STATE.put(k, String(n + 1), { expirationTtl: 172800 }); return Response.json({ ok: true, n: n + 1 }); }
      if (q.get("op") === "cap") return Response.json({ ok: capAllowed(env, q.get("tier") || "R", n, false), n });
      return Response.json({ n, albq: JSON.parse((await env.STATE.get("albq")) || "[]").map((x) => ({ key: x.key, due: x.due ? new Date(x.due).toISOString() : 0 })), alblast: JSON.parse((await env.STATE.get("alblast")) || "null") }); }
    if (new URL(req.url).pathname === "/storyplan") { const q = new URL(req.url).searchParams; // central story plan for sandbox/Hark scripts
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const op = q.get("op") || (req.method === "POST" ? "check" : "status");
      if (op === "status") return Response.json(await spDO(env, { op: "sp_status" }));
      if (req.method !== "POST") return Response.json({ ok: false, err: "POST" }, { status: 400 });
      const b = await req.json().catch(() => ({}));
      if (op === "check") { if (env.STORY_PLAN === "false") return Response.json({ ok: true, plan: "off" }); const key = b.key || (b.item && (b.item.story || b.item.card) ? "c" + t2hash(b.item.story || b.item.card) : "");
        return Response.json({ ...(await spDO(env, { op: "sp_check", kind: b.kind || "bdor", prio: b.prio, key, until: b.until, big: b.big, item: b.item, noqueue: b.noqueue })), key }); }
      if (op === "release") return Response.json(await spDO(env, { op: "sp_release", key: b.key, dropKey: !!b.dropKey, ...(b.via ? { via: b.via } : {}) }));
      if (op === "big") return Response.json(await spDO(env, { op: "sp_big" }));
      if (op === "drain") return Response.json(await storyDrain(env));
      return Response.json({ ok: false, err: "op?" }, { status: 400 }); }
    if (new URL(req.url).pathname === "/table2") { const q = new URL(req.url).searchParams;
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (env.TABLE_V2 !== "true" && q.get("dry") !== "1") return Response.json({ off: true });
      return Response.json(await table2Tick(env, { dry: q.get("dry") === "1" })); }
    if (new URL(req.url).pathname === "/cups") { const q = new URL(req.url).searchParams; // cups automation tick (X-Kahwa-Key or k=QUOTA_KEY); dry=1 never posts
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (q.get("act") === "1") return Response.json(await cxActive(env, Date.now()));
      return Response.json(await cupsTick(env, { dry: q.get("dry") !== "0", only: q.get("id") || null, force: true, now: +q.get("now") || 0 })); }
    if (new URL(req.url).pathname === "/ranking") { // FIFA ranking post (owner 2026-11-15): daily cron-job.org GET ?t=BULLETIN_TOKEN ; dry=1 builds without posting; check=1 reports current vs stored
      const q = new URL(req.url).searchParams;
      if (!env.BULLETIN_TOKEN || q.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 });
      if (q.get("check") === "1") { const d = await fifaRankingFetch(env); if (d.err) return Response.json({ ok: false, err: d.err }); const last = JSON.parse((await env.STATE.get("ranking:last")) || "null"); return Response.json({ ok: true, current: d.updated, next: d.next, stored: last, dup: !!(last && last.updated === d.updated.iso), top1: d.rows[0], alg: d.alg, src: d.via, card: rankingCardUrl(d.rows, d.updated) }); }
      if (q.get("seed") === "1") { const r = await rankingSeed(env, q.get("force") === "1"); return Response.json(r, { status: r.ok ? 200 : 409 }); } // one-time deploy step: seed ranking:last with the current official release (7 Oct) so the first cron run does not re-post it; re-seed needs force=1
      return Response.json(await rankingTick(env, { dry: q.get("dry") === "1" }));
    }
    if (new URL(req.url).pathname === "/bulletin" && req.method === "POST") { // daily video bulletin from GitHub Actions
      if (!env.BULLETIN_TOKEN || new URL(req.url).searchParams.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 });
      const b = await req.json().catch(() => null); if (!b || typeof b !== "object") return Response.json({ ok: false, err: "bad json" }, { status: 400 });
      const key = "bul:" + (b.date || new Date().toISOString().slice(0, 10));
      if (b.check) return Response.json({ dup: !!(await env.STATE.get(key)) });
      if (await env.STATE.get(key)) return Response.json({ dup: true, via: await env.STATE.get(key) });
      let via = "";
      b.message = tagify(b.message || "", [], "reel"); // video bulletin = reel: <= 3 tags (hashtag method v2)
      if (isBanned(b.message)) return Response.json({ via: "banned" }); // the one tagify call site with no downstream isBanned check: a banned term (e.g. in the body text, which tagify never filters) must never reach bufferPost/Make
      if (!b.dry) {
        const bp = await bufferPost(env, b.message, "", b.video);
        if (bp === true) via = "buffer"; // any chain provider published (Buffer/Zernio/WoopSocial/ShapelessAI/Hermoso); exact one in "provider"
        else if (bp) via = String(bp); // guard_block / quota_skip: nothing went out, not recorded as posted, no Make fallback
        else if (!env.MAKE_VIDEO) via = "fail:no-make-video"; // misconfigured webhook: report, never throw (the bulletin stays retryable: nothing recorded)
        else { try { const r = await fetch(env.MAKE_VIDEO, { method: "POST", signal: AbortSignal.timeout(30000), headers: { "content-type": "application/json" }, body: JSON.stringify({ video: b.video, title: b.title, message: b.message }) }); via = r.ok ? "make" : "fail:" + r.status; } catch (e) { via = "fail:" + String(e && e.name === "TimeoutError" ? "timeout" : e).slice(0, 60); } }
        if (via === "buffer" || via === "make") await env.STATE.put(key, via, { expirationTtl: 864000 });
      } else via = "dry";
      return Response.json({ via, provider: via === "buffer" ? LAST_VIA : via, berr: JSON.parse((await env.STATE.get("berr")) || "null") });
    }
    const im = new URL(req.url).pathname.match(/^\/img\/(goal|ft|ko|var|pen)\.jpg$/);
    if (im) {
      const buf = await env.STATE.get("img:" + im[1], "arrayBuffer");
      return buf ? new Response(buf, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } }) : new Response("no", { status: 404 });
    }
    if (new URL(req.url).pathname === "/health") { // 2026-10-27 forever: read-only publisher + state report for kahwa-watchdog (k=QUOTA_KEY)
      const q = new URL(req.url).searchParams;
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const T = (ms) => AbortSignal.timeout(ms), out = { t: new Date().toISOString() }, d = new Date().toISOString().slice(0, 10), mo = d.slice(0, 7);
      const J = async (k) => { try { return JSON.parse((await env.STATE.get(k)) || "null"); } catch { return await env.STATE.get(k); } };
      out.kv = { bok: await env.STATE.get("bok"), zok: await J("zok"), wok: await J("wok"), berr: await J("berr"), zerr: await J("zerr"), werr: await J("werr"), bskip: await env.STATE.get("bskip"), zskip: await env.STATE.get("zskip"), wskip: await env.STATE.get("wskip"), pday: await env.STATE.get("pday:" + d), bday: await env.STATE.get("bday:" + d), zday: await env.STATE.get("zday:" + d), count: await env.STATE.get("count:" + mo), count2: await env.STATE.get("count2:" + mo), guard: (await env.STATE.get("guard:log") || "").slice(0, 300), sok: await J("sok"), serr: await J("serr"), hok: await J("hok"), herr: await J("herr"), sskip: await env.STATE.get("sskip"), hskip: await env.STATE.get("hskip"), sday: await env.STATE.get("sday:" + d), hday: await env.STATE.get("hday:" + d) };
      try { if (env.BUFFER_KEY) { const r = await fetch("https://api.buffer.com", { method: "POST", signal: T(10000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: `query { channel(input:{id:${JSON.stringify(env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0")}}) { id isDisconnected isLocked } }` }) }); const j = await r.json().catch(() => null); out.buffer = { http: r.status, ch: j?.data?.channel || null, err: j?.errors ? JSON.stringify(j.errors).slice(0, 200) : null }; } else out.buffer = { err: "no key" }; } catch (e) { out.buffer = { err: String(e).slice(0, 200) }; }
      try { if (env.ZERNIO_KEY) { const r = await fetch("https://zernio.com/api/v1/accounts", { signal: T(10000), headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const j = await r.json().catch(() => null); const a = (j?.accounts || []).find((x) => x._id === (env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a")); out.zernio = { http: r.status, acct: a ? { isActive: a.isActive, enabled: a.enabled, needsReconnection: a.needsReconnection, platformStatus: a.platformStatus, reason: a.platformStatusReason, tokenExpiresAt: a.tokenExpiresAt, rateLimitedUntil: a.rateLimitedUntil } : null }; } else out.zernio = { err: "no key" }; } catch (e) { out.zernio = { err: String(e).slice(0, 200) }; }
      try { if (env.WOOP_KEY) { const r = await fetch(`https://api.woopsocial.com/v1/social-accounts?projectId=${env.WOOP_PROJECT || "188444136934735872"}`, { signal: T(10000), headers: { authorization: "Bearer " + env.WOOP_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const j = await r.json().catch(() => null); const a = (Array.isArray(j) ? j : j?.data || []).find((x) => x.id === (env.WOOP_ACCOUNT || "188444449943060480")); out.woop = { http: r.status, acct: a ? { status: a.status } : null }; } else out.woop = { err: "no key" }; } catch (e) { out.woop = { err: String(e).slice(0, 200) }; }
      try { Object.assign(out, await pubHealth(env)); } catch (e) { out.pubHealthErr = String(e).slice(0, 200); }
      out.kvUsage = await kvUsage(env); // self-measured KV ops today + watchdog ext + gateway reserve, pct per op type, throttle level (watchdog: alert 70 %)
      out.chain = { order: "buffer>zernio>woop>hermoso>shapeless>make", story: "zernio>buffer", on: { buffer: env.BUFFER_ON, zernio: env.ZERNIO_ON, woop: env.WOOP_ON, shapeless: env.SHAPELESS_ON, hermoso: env.HERMOSO_ON }, keys: { buffer: !!env.BUFFER_KEY, zernio: !!env.ZERNIO_KEY, woop: !!env.WOOP_KEY, shapeless: !!env.SHAPELESS_KEY, hermoso: !!env.HERMOSO_KEY } };
      return Response.json(out);
    }
    if (new URL(req.url).searchParams.get("sstat") === "1") { if (!env.QUOTA_KEY || (new URL(req.url).searchParams.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); return Response.json({ on: env.SHAPELESS_ON, hasKey: !!env.SHAPELESS_KEY, today: await env.STATE.get("sday:" + new Date().toISOString().slice(0, 10)), cap: env.SHAPELESS_DAILY || "10", lastOk: JSON.parse((await env.STATE.get("sok")) || "null"), lastErr: JSON.parse((await env.STATE.get("serr")) || "null"), skip: await env.STATE.get("sskip") }); }
    if (new URL(req.url).searchParams.get("hstat") === "1") { if (!env.QUOTA_KEY || (new URL(req.url).searchParams.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); return Response.json({ on: env.HERMOSO_ON, hasKey: !!env.HERMOSO_KEY, today: await env.STATE.get("hday:" + new Date().toISOString().slice(0, 10)), lastOk: JSON.parse((await env.STATE.get("hok")) || "null"), lastErr: JSON.parse((await env.STATE.get("herr")) || "null"), skip: await env.STATE.get("hskip") }); }
    { const pt = new URL(req.url).searchParams.get("ptest"); // publisher key tests (X-Kahwa-Key). ptest=read: read-only probes; ptest=sched: schedule a 2027 post on ShapelessAI + a 2027 DRAFT on Hermoso, read back, cancel (nothing public)
      if (pt) {
        if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
        if (pt === "read") return Response.json(await pubHealth(env));
        if (pt === "album") { // ShapelessAI multi-image check: upload 2 images, schedule a 2027 post, read back, cancel (nothing public)
          const out = {}, T = (ms) => AbortSignal.timeout(ms);
          try { const A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim() }; const keys = []; let n = 0; // auth inside try: a missing key reports {err} instead of 500ing
            for (const u of ["https://res.cloudinary.com/rilfrzt6/image/upload/v1793137639/kahwa_br/cch87v4pphilcvgj4fly.jpg", "https://res.cloudinary.com/rilfrzt6/image/upload/v1793137641/kahwa_br/ailqxoph34oxdpqf2asf.jpg"]) { n++;
              const m = await fetch(u); if (!m.ok) { out["fetch" + n] = m.status; continue; } // a failed image fetch is never uploaded as a "JPEG"
              const up = await fetch(`https://shapelessai.com/api/studio/attachments/albumtest-${Date.now().toString(36)}-${keys.length}.jpg`, { method: "PUT", headers: { ...A, "content-type": "image/jpeg" }, body: await m.arrayBuffer(), signal: T(60000) });
              const j = await up.json().catch(() => ({})); const mk = j?.attachment?.mediaKey; out["upload" + n] = mk ? up.status : "no-mediaKey:" + up.status; if (mk) keys.push(mk); }
            if (!keys.length) out.create = "skipped:no-media"; // no valid upload: never create a post with null media keys
            else { const r = await fetch("https://shapelessai.com/api/posts", { method: "POST", headers: { ...A, "content-type": "application/json" }, signal: T(30000), body: JSON.stringify({ connectionId: env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8", postText: "اختبار ألبوم غير منشور (2027) يلغى فورا", mediaKeys: keys, scheduledAt: new Date(Date.UTC(2027, 5, 1, 10)).toISOString() }) });
            const d = await r.json().catch(() => ({})); out.create = r.status; out.status = d.status; out.media = (d.mediaKeys || d.media || d.attachments || []).length; out.raw = JSON.stringify(d).slice(0, 400);
            if (d.id) { const x = await fetch("https://shapelessai.com/api/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.cancel = x.status; } }
          } catch (e) { out.err = String(e).slice(0, 200); }
          return Response.json(out);
        }
        if (pt === "sched") {
          const out = {}, T = (ms) => AbortSignal.timeout(ms), txt = "اختبار غير منشور (2027) يلغى فورا";
          try { const A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "content-type": "application/json" };
            const r = await fetch("https://shapelessai.com/api/posts", { method: "POST", headers: A, signal: T(30000), body: JSON.stringify({ connectionId: env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8", postText: txt, scheduledAt: "2027-06-01T10:00:00Z" }) });
            const d = await r.json().catch(() => ({})); out.shapeless = { create: r.status, status: d.status, err: d.error || null };
            if (d.id) { const x = await fetch("https://shapelessai.com/api/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.shapeless.cancel = x.status; const g = await fetch("https://shapelessai.com/api/posts/" + d.id, { headers: A, signal: T(15000) }); out.shapeless.after = g.status + " " + ((await g.json().catch(() => ({})))?.status || ""); }
          } catch (e) { out.shapeless = { err: String(e).slice(0, 200) }; }
          try { const A = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "content-type": "application/json" };
            const r = await fetch("https://app.hermoso.ai/v1/posts", { method: "POST", headers: A, signal: T(30000), body: JSON.stringify({ channels: ["facebook"], caption: txt, scheduled_at: "2027-06-01T10:00:00Z", visibility: "draft", targets: { pageId: env.HERMOSO_PAGE || "1376897938841799" } }) });
            const d = await r.json().catch(() => ({})); out.hermoso = { create: r.status, status: d.status, pageId: d?.targets?.pageId, err: d.error || null };
            if (d.id) { const x = await fetch("https://app.hermoso.ai/v1/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.hermoso.cancel = x.status + " " + JSON.stringify(await x.json().catch(() => ({}))).slice(0, 80); }
          } catch (e) { out.hermoso = { err: String(e).slice(0, 200) }; }
          return Response.json(out);
        }
      }
    }
    if (new URL(req.url).searchParams.get("feedplan") === "1") return Response.json(await fpReport(env)); // feed plan shadow report (read-only)
    if (new URL(req.url).searchParams.get("bstat") === "1") { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); return Response.json({ on: env.BUFFER_ON, today: await env.STATE.get("bday:" + new Date().toISOString().slice(0, 10)), lastOk: await env.STATE.get("bok"), lastErr: JSON.parse((await env.STATE.get("berr")) || "null"), skipToday: await env.STATE.get("bskip") }); }
    if (new URL(req.url).searchParams.get("zstat") === "1") { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); return Response.json({ on: env.ZERNIO_ON, hasKey: !!env.ZERNIO_KEY, today: await env.STATE.get("zday:" + new Date().toISOString().slice(0, 10)), lastOk: JSON.parse((await env.STATE.get("zok")) || "null"), lastErr: JSON.parse((await env.STATE.get("zerr")) || "null"), skip: await env.STATE.get("zskip"), livePostWired: FO_LIVE_POST_WIRED && env.FAILOVER_SHADOW === "false" && env.ENABLED === "true" }); } // failover indicator: true only when the live-post path is armed AND publishing is on
    if (new URL(req.url).searchParams.get("wstat") === "1") { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); return Response.json({ on: env.WOOP_ON, hasKey: !!env.WOOP_KEY, lastOk: JSON.parse((await env.STATE.get("wok")) || "null"), lastErr: JSON.parse((await env.STATE.get("werr")) || "null"), skip: await env.STATE.get("wskip") }); }
    if (new URL(req.url).searchParams.get("ztest") === "2") { // non-public create test: schedule a Zernio story for 2027, delete it (X-Kahwa-Key)
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (!env.ZERNIO_KEY) return Response.json({ err: "no ZERNIO_KEY" });
      const H = { "content-type": "application/json", authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" };
      try {
        const r = await fetch("https://zernio.com/api/v1/posts", { method: "POST", headers: H, body: JSON.stringify({ content: "TEST worker (scheduled 2027, deleted)", mediaItems: [{ type: "image", url: "https://res.cloudinary.com/rilfrzt6/image/upload/v1793057095/kahwa_br/qorfqtjbxomjkxl3dvsl.jpg" }], platforms: [{ platform: "facebook", accountId: env.ZERNIO_ACCOUNT, platformSpecificData: { contentType: "story" } }], scheduledFor: "2027-06-01T10:00:00Z" }) });
        const d = await r.json().catch(() => ({})); const id = d?.post?._id;
        let del = null, delErr = null;
        if (id) { try { del = (await fetch("https://zernio.com/api/v1/posts/" + id, { method: "DELETE", headers: H })).status; } catch (e) { delErr = String(e).slice(0, 200); } }
        return Response.json({ create: r.status, status: d?.post?.status, id, delete: del, ...(delErr ? { deleteErr: delErr } : {}) });
      } catch (e) { return Response.json({ err: String(e).slice(0, 200) }); }
    }
    if (new URL(req.url).searchParams.get("ztest") === "1") { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); if (!env.ZERNIO_KEY) return Response.json({ err: "no ZERNIO_KEY" }); const r = await fetch("https://zernio.com/api/v1/accounts", { headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const d = await r.json().catch(() => null); return Response.json({ status: r.status, accounts: (d?.accounts || []).map((a) => ({ id: a._id, platform: a.platform, name: a.username, active: a.isActive })) }); }
    if (new URL(req.url).searchParams.get("btest") === "1") { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); if (!env.BUFFER_KEY) return Response.json({ err: "no BUFFER_KEY" }); const r = await fetch("https://api.buffer.com", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: "query { account { id email organizations { id name } } }" }) }); return Response.json({ status: r.status, body: await r.json().catch(() => null) }); }
    const tq = new URL(req.url).searchParams.get("tr"); if (tq) return Response.json({ q: tq, team: tr(tq), player: pl(tq) }); // dictionary view only (no MT)
    if (new URL(req.url).searchParams.get("review") === "1") { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); return Response.json({ names: JSON.parse((await env.STATE.get("rev:names")) || "[]"), guard: JSON.parse((await env.STATE.get("guard:log")) || "[]") }); }
    const nq = new URL(req.url).searchParams.get("name"); // full resolution test (X-Kahwa-Key): ?name=X&kind=P|T&team=Y&nocache=1
    if (nq) { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const q = new URL(req.url).searchParams, kind = q.get("kind") === "T" ? "T" : "P", tn = kind + nq + (kind === "P" ? "@@" + (q.get("team") || "") : "");
      const r = await resolveNames([tn], q.get("nocache") === "1" ? { STATE: { get: async () => null, put: async () => {} } , VOICE: env.VOICE, VOICE_TOKEN: env.VOICE_TOKEN } : env);
      return Response.json({ q: nq, kind, a: r.got[tn], how: r.how[tn] }); }
    const job = new URL(req.url).searchParams.get("job");
    if (job === "table2") { const q = new URL(req.url).searchParams; return Response.json(await table2Tick(env, { dry: true, force: true, lg: q.get("lg") || "eng.1", kind: q.get("kind") || "round" })); }
    if (job) { const f = { fixtures: fixturesRun, lineup: lineupRun, kickoff: (e) => kickoffTick(e, true), standings: (e) => standingsRun(e, true, true), scorers: async (e) => { const o = [], lg = new URL(req.url).searchParams.get("lg"); for (const L of ESPN_LG.filter((x) => LG_LOGO[x.k] && (!lg || x.k === lg))) await scorersCard(e, L, true, o); return o; }, otd: onThisDayRun, cup: (e, d) => cupRun(e, d, new URL(req.url).searchParams.get("lg")), bracket: (e, d) => bracketRun(e, d, new URL(req.url).searchParams.get("lg"), +new URL(req.url).searchParams.get("y") || null) }[job]; if (f) return Response.json(await f(env, true)); }
    if (new URL(req.url).searchParams.get("yt") === "1") { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 }); return Response.json(await ytRun(env, true)); } // wg15-F04: the dry endpoint used to write live KV (see ytRun) — gate it like the neighbouring ?name= test endpoint
    const dry = new URL(req.url).searchParams.get("dry") === "1";
    if (dry) { const out = await run(env, true); const ko = await kickoffTick(env, true); const fo = await foEvaluate(env, true); return Response.json({ out, kickoff: ko, failover: fo }); } // dry-run shows the kickoff detector + failover liveness check (read-only)
    return Response.json(await run(env, dry));
  },
};
const fetchMain = GOALBOT._fetchMain; delete GOALBOT._fetchMain;
GOALBOT.fetch = async (req, env0, ctx0) => { try { return await fetchMain(req, env0); } finally { try { if (ctx0 && ctx0.waitUntil) ctx0.waitUntil(kvFlush(env0)); } catch {} } }; // KV guard v2: count fetch-path KV ops too
export default GOALBOT;
export const __foTest = { foCheck, foEvaluate, foRecord, foPost }; // test/diagnostic hook (tffh copy only): lets a node harness call the failover detector/poster with a mock env; the Worker runtime uses only the default export

// ===================== AUDIT 2026-10-28 (build_audit2.py) =====================
// (A) TOP / popular teams by TEAM IDENTITY (teamKey + dictionary Arabic name), never by substring.
//     Bug: TOP_RE "Atl[eé]tico" flagged every "Atlético X" (Copa del Rey minnows); popular() substring list ("atletico", "inter", "roma",
//     "paris", "newcastle", "arsenal") made Elche–Atlético Pinatarense and Mirandés–Atlético Tordesillas "popular" (both posted 27 Oct),
//     and "\bFrance\b" on the whole Bluesky line matched the league name "Coupe de France".
const TOP_TEAMS = ["Real Madrid", "Barcelona", "FC Barcelona", "Atlético Madrid", "Atletico Madrid", "Atlético de Madrid", "Atletico de Madrid", "Manchester City", "Man City",
  "Manchester United", "Man United", "Man Utd", "Liverpool", "Arsenal", "Chelsea", "Bayern Munich", "Bayern München", "Bayern Munchen", "FC Bayern", "Bayern",
  "Borussia Dortmund", "Dortmund", "Paris Saint-Germain", "Paris Saint Germain", "Paris SG", "PSG", "Inter", "Inter Milan", "Internazionale", "AC Milan",
  "Juventus", "Napoli", "SSC Napoli", "MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad", "JS Kabylie", "ES Setif", "ES Sétif",
  "Algeria", "Morocco", "Egypt", "Argentina", "Brazil", "France", "Spain", "England", "Portugal", "Germany", "Belgium", "Italy", "Croatia", "Türkiye", "Turkey", "Netherlands", "Denmark", "Switzerland", "Norway", "Austria", "Poland", "Sweden", "Serbia", "Ukraine", "Wales", "Scotland", "Czech Republic", "Czechia"];
const POP_TEAMS = [...TOP_TEAMS, "AS Roma", "Roma", "Marseille", "Olympique Marseille", "Olympique de Marseille", "Tottenham", "Tottenham Hotspur", "Spurs",
  "Newcastle", "Newcastle United"];
const ALG_MEGA = ["MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad", "JS Kabylie", "ES Setif", "ES Sétif", "Algeria"];
const keySet = (L) => new Set(L.map((x) => teamKey(x).k));
const TOP_K = keySet(TOP_TEAMS), POP_K = keySet(POP_TEAMS), ALGM_K = keySet(ALG_MEGA);
// Namesake guard (wg49-F01): teamKey drops NM_DROP tokens ("fc", "sc", ...) before the identity
// check, so "Barcelona SC" collapsed to "barcelona" and matched TOP (and tr() captioned it as
// FC Barcelona). A dropped token in the input is accepted only when a dictionary entry with the
// SAME core key carries it ("FC Bayern" attests "fc" for "bayern"); anything else ("sc" in
// "Barcelona SC", "fc" in "Liverpool FC" / "Arsenal FC" / "Milan FC") is a different club.
const keyDropMap = (L) => { const M = new Map(); for (const x of L) { const t = teamKey(x), core = new Set(t.k.split(" ").filter(Boolean)); if (!M.has(t.k)) M.set(t.k, new Set()); for (const y of t.raw.split(" ").filter(Boolean)) if (!core.has(y)) M.get(t.k).add(y); } return M; };
const TOP_DROP = keyDropMap(TOP_TEAMS), POP_DROP = keyDropMap(POP_TEAMS), ALGM_DROP = keyDropMap(ALG_MEGA);
let TOP_AR = null, POP_AR = null, ALGM_AR = null;
const arSet = (L) => new Set(L.map((x) => teamLookup(x)).filter(Boolean));
function teamIn(n, K, which) { // exact identity: normalized key, or the same dictionary Arabic name; women / youth / reserve sides never
  if (!n) return false; const t = teamKey(n); if (t.women || t.youth || !t.k) return false;
  if (/\b(ii|b|c|castilla|atletic|atletico b|next gen|primavera|reserves?|u\d\d)$/.test(t.k) && !K.has(t.k)) return false;
  if (K.has(t.k)) { const att = (which === "top" ? TOP_DROP : which === "pop" ? POP_DROP : ALGM_DROP).get(t.k) || new Set(), core = new Set(t.k.split(" "));
    if (t.raw.split(" ").every((x) => !x || core.has(x) || att.has(x))) return true;
    return false; } // namesake: an unattested dropped token distinguishes another club — and the Arabic-name check below collapses the same way, so never fall through to it
  if (which === "top") TOP_AR = TOP_AR || arSet(TOP_TEAMS); else if (which === "pop") POP_AR = POP_AR || arSet(POP_TEAMS); else ALGM_AR = ALGM_AR || arSet(ALG_MEGA);
  const a = teamLookup(n); return !!a && (which === "top" ? TOP_AR : which === "pop" ? POP_AR : ALGM_AR).has(a);
}
const isTopTeam = (n) => teamIn(n, TOP_K, "top");
const isTopMatch = (h, a) => isTopTeam(h) || isTopTeam(a);
const isPopTeam = (n) => teamIn(n, POP_K, "pop");
const isAlgMega = (n) => teamIn(n, ALGM_K, "alg");
// Bluesky first line -> TOP? (teams from parseScore; regex fallback only when the line cannot be parsed)
function topLine(line, card) {
  if (card && card.homeEn) return isTopMatch(card.homeEn, card.awayEn);
  const sc = parseScore(String(line || "").replace(/\s\((?!agg)[^)]*\)/g, ""));
  if (sc) return isTopMatch(sc.home, sc.away);
  return TOP_RE.test(String(line || ""));
}

// (C) daily cap counter: a reserved slot is given back when nothing went out (guard_block / dup_block / quota_skip / plan_block,
//     dup_event, Make cap). Before: pday:2026-10-27 read 27 with ~16 real posts (12 guard blocks + 4 dup events counted tonight).
let CAP_K = "";
async function capUndo(env) {
  const k = CAP_K; CAP_K = ""; if (!k) return;
  try { const n = parseInt((await env.STATE.get(k)) || "0"); if (n > 0) await env.STATE.put(k, String(n - 1), { expirationTtl: 172800 }); } catch {}
}

// (C) unknown competition names (Bluesky league strings) -> omitted instead of a Latin word that the guard blocks (lost post).
let LG_UNMAPPED = ""; const LG_SEEN = new Set();
const LG_MORE = { "League Cup": "كأس الرابطة الإنجليزية", "EFL Cup": "كأس الرابطة الإنجليزية", "Carabao Cup": "كأس الرابطة الإنجليزية", "FA Cup": "كأس الاتحاد الإنجليزي",
  "Community Shield": "درع المجتمع الإنجليزي", "FA Community Shield": "درع المجتمع الإنجليزي", "DFB Pokal": "كأس ألمانيا", "DFB-Pokal": "كأس ألمانيا",
  "DFL Supercup": "كأس السوبر الألماني", "DFL-Supercup": "كأس السوبر الألماني", "Super Cup": "", "Copa del Rey": "كأس ملك إسبانيا", "Supercopa": "كأس السوبر الإسباني",
  "Supercopa de Espana": "كأس السوبر الإسباني", "Supercopa de España": "كأس السوبر الإسباني", "Coppa Italia": "كأس إيطاليا", "Supercoppa": "كأس السوبر الإيطالي",
  "Supercoppa Italiana": "كأس السوبر الإيطالي", "Coupe de France": "كأس فرنسا", "Trophée des Champions": "كأس السوبر الفرنسي", "Trophee des Champions": "كأس السوبر الفرنسي",
  "UEFA Super Cup": "كأس السوبر الأوروبي", "CAF Super Cup": "كأس السوبر الإفريقي", "Algerian Cup": "كأس الجزائر", "Algerian Super Cup": "كأس السوبر الجزائري",
  "Gulf Cup of Nations": "كأس الخليج العربي", "Kirin Cup": "كأس كيرين", "CONCACAF Nations League": "دوري أمم الكونكاكاف", "UEFA Conference League": "دوري المؤتمر الأوروبي",
  "Club World Cup": "كأس العالم للأندية", "FIFA Club World Cup": "كأس العالم للأندية", "Intercontinental Cup": "كأس القارات للأندية", "FIFA Intercontinental Cup": "كأس القارات للأندية" };

// ===================== (B) FEED PLAN — SHADOW MODE (FEED_PLAN = false | shadow | true) =====================
// work/best-times/SPACING_ANALYSIS.md §4. Shadow = publishes exactly as today and logs what the rule WOULD do (hold / merge / supersede, when).
// Fixes of §3 are in the design: max hold never overrides quiet hours (1); albums are seen too (2: publishAlbum + send2); nothing is gated
// at publish time, the live version enqueues (3); per kind: cxqual/qualified/champion never (4); per-item ready time (5); reel times from the
// QuotaDO reel list = every reel publisher (6); release times aligned to the table2 tick :10/:25/:40/:55 (7); fixed TOP matching (8);
// mega windows from the 07:00 fixture fetch, not from lineup cards (9); Friday Jumu'ah hold (11); Ramadan flag KAHWA_RAMADAN (12); merge logged (13).
// State: STATE key fp:shadow {v:{last, q[]}, log[]} (DO store, one get + one put per flush), fp:day:<Algiers ymd> mega windows.
// Nothing here can stop or delay a post: it runs AFTER the tick (fpFlush), wrapped in try/catch.
const FP = { gap: 30, afterReel: 15, beforeReel: 10, slots: [11 * 60 + 35, 13 * 60], slotsFri: [11 * 60 + 35, 15 * 60], fixedReels: [9 * 60, 11 * 60 + 35, 13 * 60],
  fixedReelsFri: [9 * 60, 11 * 60 + 35, 15 * 60], maxHold: 60, maxHoldCupmap: 30, quiet: [30, 10 * 60 + 30], quietRamadan: [150, 10 * 60 + 30], friday: [12 * 60 + 20, 13 * 60 + 50],
  half1: [0, 47], half2: [62, 110], tickMod: 10 };
const FP_NU = new Set(["table2", "scorers", "cxgroup", "cxround", "round_album", "cupmap", "calalbum", "spotlight"]); // non-urgent kinds
const FP_LIVE_ONLY = new Set(["calalbum", "spotlight"]); // gateway albums: SchedDO places them; the rule only adds the mega-half check
const fpIsNU = (kind) => FP_NU.has(kind);
let FP_PENDING = [], FP_SUB = "";
const fpMin = (ms) => dzHM(ms);
const fpDow = (ms) => new Date(ms + 3600000).getUTCDay();
function fpQuiet(ms, ramadan) { const m = fpMin(ms), q = ramadan ? FP.quietRamadan : FP.quiet; return m >= q[0] && m < q[1]; }
function fpQuietEnd(ms, ramadan) { const q = ramadan ? FP.quietRamadan : FP.quiet, d = new Date(ms + 3600000); d.setUTCHours(Math.floor(q[1] / 60), q[1] % 60, 0, 0); return d.getTime() - 3600000; }
function fpMegaAt(ms, mega) { for (const e of mega || []) { const m = (ms - e.ko) / 60000; if ((m >= FP.half1[0] && m < FP.half1[1]) || (m >= FP.half2[0] && m < FP.half2[1])) return e; } return null; }
function fpReels(ms, lastReel) { // known reel times around ms: fixed slots of that Algiers day + the last real reel (QuotaDO)
  const fri = fpDow(ms) === 5, d0 = ms - fpMin(ms) * 60000 - (new Date(ms).getUTCSeconds() * 1000 + new Date(ms).getUTCMilliseconds());
  const L = (fri ? FP.fixedReelsFri : FP.fixedReels).map((m) => d0 + m * 60000); if (lastReel) L.push(lastReel); return L;
}
function fpAlign(ms, exact) { if (exact) return ms; let t = Math.ceil(ms / 60000) * 60000; while (new Date(t).getUTCMinutes() % 15 !== FP.tickMod) t += 60000; return t; }
function fpMegaFrom(events) { // events [{ko(ms), home, away, final?, lg?}] -> mega matches (§4.2): TOP-vs-TOP, any big Algerian club / Algeria NT, a final, Ahly-Zamalek / Raja-Wydad
  const out = [];
  for (const e of events || []) {
    if (!e || !e.ko || !e.home || !e.away || isBanned(`${e.home} ${e.away}`)) continue;
    let why = "";
    if (isTopTeam(e.home) && isTopTeam(e.away)) why = "top-vs-top";
    else if (isAlgMega(e.home) || isAlgMega(e.away)) why = "algeria";
    else if (e.final) why = "final";
    else { const a = [teamLookup(e.home), teamLookup(e.away)].sort().join("|"); if (a === ["الأهلي المصري", "الزمالك"].sort().join("|") || a === ["الرجاء", "الوداد"].sort().join("|")) why = "arab-derby"; }
    if (why) out.push({ ko: e.ko, h: e.home, a: e.away, why });
  }
  return out;
}
// one decision. item {key, kind, lg, ready}; v {last, q:[{key,kind,lg,ready,due}]}; ctx {mega[], lastReel, ramadan}
function fpPlan(item, v, ctx = {}) {
  const ready = item.ready, reasons = new Set(), live = FP_LIVE_ONLY.has(item.kind), exact = live;
  const maxHold = item.kind === "cupmap" ? FP.maxHoldCupmap : FP.maxHold;
  const q = (v.q || []).filter((x) => x.due > ready);
  if (item.kind === "table2" && /prov/.test(item.sub || "") && q.some((x) => x.lg === item.lg && x.kind === "round_album")) return { due: null, reasons: ["superseded"], supersede: q.find((x) => x.lg === item.lg && x.kind === "round_album").key };
  if (!live) { const m = q.find((x) => !FP_LIVE_ONLY.has(x.kind) && x.kind !== "cupmap"); if (m && item.kind !== "cupmap") return { due: m.due, reasons: ["merge"], merge: m.key, delay: Math.round((m.due - ready) / 60000) }; }
  let t = fpAlign(ready, exact), maxRel = false;
  for (let i = 0; i < 400; i++) {
    if (fpQuiet(t, ctx.ramadan)) { reasons.add("quiet"); t = fpAlign(fpQuietEnd(t, ctx.ramadan), exact); continue; } // quiet hours always win (even over max hold)
    { const mF = fpMin(t); if (fpDow(t) === 5 && mF >= FP.friday[0] && mF < FP.friday[1]) { reasons.add("friday"); t = fpAlign(t + (FP.friday[1] - mF) * 60000, exact); continue; } } // Jumu'ah: like quiet hours, never released early
    if (t - ready >= maxHold * 60000) { if (reasons.size && !reasons.has("quiet") && !reasons.has("friday")) { maxRel = true; reasons.add("maxhold_release"); } break; }
    let block = "";
    const mg = fpMegaAt(t, ctx.mega);
    if (mg) block = "mega:" + mg.h + " - " + mg.a;
    else if (!live) {
      const m = fpMin(t), fri = fpDow(t) === 5;
      if (v.last && t - v.last < FP.gap * 60000 && t >= v.last) block = "gap";
      else if (fpReels(t, ctx.lastReel).some((r) => r <= t && t - r < FP.afterReel * 60000)) block = "after_reel";
      else if ((fri ? FP.slotsFri : FP.slots).some((s) => m >= s - FP.beforeReel && m < s)) block = "before_reel";
    }
    if (!block) break;
    reasons.add(block.startsWith("mega") ? "mega" : block); if (block.startsWith("mega")) reasons.add(block);
    t = exact ? t + 5 * 60000 : fpAlign(t + 60000, false);
  }
  return { due: t, reasons: [...reasons], delay: Math.round((t - ready) / 60000), maxRelease: maxRel };
}
function fpNote(kind, key, extra = {}) { if (FP_PENDING.length < 30) FP_PENDING.push({ kind, key: String(key || "").slice(0, 80), ready: Date.now(), ...extra }); }
async function fpFlush(env) { // after the tick: decide + log every pending non-urgent post (shadow), never throws
  if (env.FEED_PLAN !== "shadow" && env.FEED_PLAN !== "true") { FP_PENDING = []; return null; }
  const P = FP_PENDING.splice(0); if (!P.length) return null;
  try {
    const S = JSON.parse((await env.STATE.get("fp:shadow")) || "null") || { v: { last: 0, q: [] }, log: [] };
    const day = JSON.parse((await env.STATE.get("fp:day:" + t2ymdDZ(P[0].ready))) || "null");
    let lastReel = 0; try { const r = await quotaDO(env, { op: "status", kind: "reel", prefix: "q24:", max: QUOTA_MAX }); lastReel = r.last || 0; } catch {}
    const ctx = { mega: day ? day.mega : [], lastReel, ramadan: env.KAHWA_RAMADAN === "true" };
    for (const it of P) {
      S.v.q = (S.v.q || []).filter((x) => x.due > it.ready - 6 * 3600000);
      const d = fpPlan(it, S.v, ctx);
      if (d.due && !d.merge) { if (!FP_LIVE_ONLY.has(it.kind)) S.v.last = Math.max(S.v.last || 0, d.due); S.v.q.push({ key: it.key, kind: it.kind, lg: it.lg || "", ready: it.ready, due: d.due }); }
      S.log.unshift({ t: new Date(it.ready).toISOString(), kind: it.kind, sub: it.sub || "", lg: it.lg || "", key: it.key, act: d.supersede ? "would_drop" : d.merge ? "would_merge" : d.delay > 0 ? "would_hold" : "same",
        due: d.due ? new Date(d.due).toISOString() : null, delay: d.delay || 0, why: d.reasons, merge: d.merge || null, supersede: d.supersede || null, fixtures: !!day });
    }
    S.v.q = S.v.q.slice(-20); S.log = S.log.slice(0, 300);
    await env.STATE.put("fp:shadow", JSON.stringify(S), { expirationTtl: 30 * 86400 });
    return S.log.slice(0, P.length);
  } catch (e) { return { err: String(e).slice(0, 120) }; }
}
async function fpDaily(env, now = Date.now()) { // 07:00 Algiers: today's fixtures -> mega windows (fp:day) + big-match day for the story plan
  const ymdDZ = t2ymdDZ(now), ev = [];
  const L = [...ESPN_LG.filter((x) => !x.src).map((x) => x.k), "esp.copa_del_rey", "eng.league_cup", "eng.fa", "ger.dfb_pokal", "ita.coppa_italia", "fra.coupe_de_france", "fifa.friendly", "fifa.worldq.caf", "caf.nations"];
  for (const lg of L) {
    try { const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${ymdDZ}`, EH)).json();
      for (const e of j.events || []) { const cs = e.competitions?.[0]?.competitors || [], h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
        const ko = Date.parse(e.date); if (t2ymdDZ(ko) !== ymdDZ) continue;
        const slug = String(e.season?.slug || e.competitions?.[0]?.type?.slug || "");
        ev.push({ ko, home: h?.team?.displayName, away: a?.team?.displayName, lg, final: /^finals?$/.test(slug) || CUP_FINAL_RE.test(slug) }); } } catch {}
  }
  try { for (const e of await tsdbEvents(env, ymd(new Date(now)), 3600)) if (e.home && e.away && e.date) ev.push({ ko: Date.parse(e.date), home: e.home, away: e.away, lg: "alg" }); } catch {}
  const mega = fpMegaFrom(ev), big = ev.some((e) => isTopMatch(e.home, e.away));
  if (big) await spBig(env);
  await env.STATE.put("fp:day:" + ymdDZ, JSON.stringify({ t: new Date(now).toISOString(), n: ev.length, big, mega }), { expirationTtl: 3 * 86400 });
  return { n: ev.length, big, mega };
}
async function fpReport(env) {
  const S = JSON.parse((await env.STATE.get("fp:shadow")) || "null") || { log: [] };
  const today = t2ymdDZ(Date.now()), day = JSON.parse((await env.STATE.get("fp:day:" + today)) || "null");
  const byDay = {};
  for (const l of S.log || []) { const d = t2ymdDZ(Date.parse(l.t)); const b = byDay[d] || (byDay[d] = { items: 0, held: 0, held45: 0, merged: 0, dropped: 0, maxDelay: 0, actualInQuiet: 0, megaHolds: 0 });
    b.items++; if (l.act === "would_hold") b.held++; if (l.delay > 45) b.held45++; if (l.act === "would_merge") b.merged++; if (l.act === "would_drop") b.dropped++;
    b.maxDelay = Math.max(b.maxDelay, l.delay || 0); if ((l.why || []).includes("quiet")) b.actualInQuiet++; if ((l.why || []).includes("mega")) b.megaHolds++; }
  return { mode: env.FEED_PLAN || "false", params: FP, nonUrgentKinds: [...FP_NU], today: { ymd: today, fixtures: day ? { n: day.n, big: day.big, mega: (day.mega || []).map((m) => ({ ko: new Date(m.ko).toISOString(), m: m.h + " - " + m.a, why: m.why })) } : null },
    passCriteria: "0 urgent affected (urgent never logged) · <=1 item/day held >45 min · 0 would-be posts in quiet hours (by construction) · 0 cap drops caused by the hold",
    byDay, queue: (S.v && S.v.q) || [], log: (S.log || []).slice(0, 80) };
}

export const setReach = (v) => { REACH_ON = !!v; };
export { tgNorm, tgChoose, tgRetag, tgSplit, tgIndex, tagsValidate, tagsSelftest, tagsLoad, tagsRoute, tagsState, tagsReset, tagsSet, TAGS_SEED, TG_LATIN_ALLOW, kvbReset, hasBait, reachClean, kvFlush, kvCacheClear, KV_LIMITS, KV_GW_RESERVE, CAF_LG, CAF_LG_NAMES, CAF_LOGO_KEYS, CAF_OFFICIAL, cafEmbL, cafMarkL, cafLayerId, cxLogoL, xl, xurlBig, csz, isTopTeam, isTopMatch, isPopTeam, topLine, popular, leagueAr, capUndo, fpPlan, fpMegaFrom, fpFlush, fpNote, fpDaily, fpReport, fpQuiet, fpAlign, fpIsNU, FP, TOP_RE, send2, publishAlbum, albDrain, albQueue, holdUntil, capAllowed, dayCap, threeClockOk, luKey, t2RoundAlbum, scorersCapture, dzHM, asList, crestFor, crestMatch, crestList, crestTsdb, cardCrests, crestLayers, NAT_ISO, sha16, claimOnce, unclaim, evKey, zernioFind, ytRun, fixturesRun, lineupRun, standingsRun, onThisDayRun, spHandle, spDecide, spFresh, postStory, storyDrain, ftStar, playerPk, ppLayers, portraitFor, getLastSc, SP, spDO, isBanned, uaeOk, uaeLive, wrapState, kcHandle, kvUsage, KV_ONLY, _setBanUae, run, bufferPost, bufferPost0, zernioPost, woopPost, shapelessPost, hermosoPost, classifyFbErr, pubHealth, cxSetBudget, cxTsdbCrest, cupsTick, cxActive, cxGroupTick, cxRoundTick, cxFinalTick, cxFinalPost, cxRoundTies, cxMatchCard, cxMatchLayers, cxStandings, cxCards, cxGroupLayers, cxChain, cxNames, cxWikiBoxes, cxClinched, cxCrestPrep, cxPrep, cxComps, CX_GROUPS, CX_ROUNDS, CX_FINALS, CUPS_WIN, parseBracket, bracketRun, cupDay, cupRun, cupNote, cupSide, roundAr, table2Tick, t2Form, t2Standings, t2Layers, t2Render, t2Caption, T2_COMPS, teamKey, teamQual, playerKey, toArabic, resolve, resolveCheap, cardUrl, scorersBlock, espnIdFor, espnScorersFallback, parseScore, tr, pl, teamLookup, playerLookup, guardText, guardImageUrl, translitName, phonOK, resolveNames, tagify, bigTeam, coachOf, groupedLines, POSRANK, POSGRP_AR, koDtLine, espnStatsFor, statsCardUrl, fifaRankingFetch, fifaRankingFetchFifa, fifaRankingFetchWiki, fifaIsoDate, fotmobReferee, refereeLine, rankingCardUrl, rankingCaption, rankingTick, rankingSeed, fifaRowAr, fifaDateStr, kickoffTick, koDecide, koGatePass, koCaption, koFetchDay, koKey, koPublish, f_isRepost };
export const getCard = () => CARD;
export const setClaimCrit = (v) => { CLAIM_CRIT = !!v; };
export const getKvLvl = () => KV_LVL;
export const getLastVia = () => LAST_VIA;
export const getLast = () => LAST_SC;

// UAE toggle wrappers: the relaxation decision travels as an explicit per-call argument, never
// in module state — two concurrent requests in one isolate cannot observe each other's flag.
async function run(...a) { return run__0(...a); }
async function cupRun(...a) { return cupRun__0(...a); }
async function bracketRun(...a) { return bracketRun__0(...a); }
async function cxGroupTick(env, C, ...a) { return cxGroupTick__0(env, C, ...a, uaeOk(env, C && (C.id || C.lg))); }
async function cxCupJob(env, j, ...a) { return cxCupJob__0(env, j, ...a, uaeOk(env, j && j.C && j.C.k)); }
