/**
 * ============================================================================
 * VALO BIKE — CHATBOT CONVERSATIONNEL WHATSAPP IA (ByStram)
 * Concessions Laurent Lachkar : Nice • Cannes • Saint-Laurent-du-Var
 * ============================================================================
 * Ce que fait ce chatbot :
 * 1. Conversation naturelle avec mémoire (30 min par vendeur) :
 *    - Vous pouvez poser des questions libres : "Combien je reprends une
 *      Triumph Bonneville de 2009 avec 20 000 km ?"
 *    - S'il manque l'année, le kilométrage ou les packs, le chatbot vous pose
 *      la question avant de chiffrer.
 *    - Vous pouvez enchaîner les questions : "Et si on ajoute 250 € de
 *      révision ?", "Et avec tous les packs BMW ?", "Quel est le plafond max ?".
 * 2. Cotation marché réelle (Leboncoin France hors véhicules accidentés/RSV/HS)
 *    + Calibration 2015–2026 + Barème Commercial Laurent Lachkar (16 paliers).
 * 3. Zéro dépendance externe (Node.js 18+ natif).
 *
 * Variables d'environnement :
 * - PORT               : Port HTTP (ex: 3000)
 * - WHATSAPP_TOKEN     : Jeton d'accès Meta WhatsApp Cloud API
 * - PHONE_NUMBER_ID    : ID du numéro WhatsApp Business dans Meta
 * - VERIFY_TOKEN       : Jeton de vérification Webhook (ex: "lachkar_reprise_2026")
 * - GEMINI_API_KEY     : Clé API Gemini (active le cerveau conversationnel + recherche LBC en direct)
 * - ALLOWED_NUMBERS    : Numéros autorisés séparés par virgule (ex: "33612345678,33698765432")
 *                        -> Indispensable si branché sur le fixe du magasin pour ignorer les clients.
 * ============================================================================
 */

const http = require("http");
const url = require("url");

const PORT = Number(process.env.PORT) || 3000;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || "";
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || "";
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || "lachkar_reprise_2026";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GRAPH_API_VERSION = "v21.0";

const ALLOWED_NUMBERS = (process.env.ALLOWED_NUMBERS || "")
    .split(",")
    .map((n) => n.replace(/\D/g, ""))
    .filter(Boolean);

const processedMessageIds = new Set();

// Mémoire conversationnelle par numéro de vendeur (expiration après 30 minutes d'inactivité)
const conversationSessions = new Map();
const SESSION_TTL_MS = 30 * 60 * 1000;

/* ============================================================================
1. RÉFÉRENTIEL MARCHÉ CALIBRÉ (BAS DE MARCHÉ SAIN HORS ACCIDENTÉS)
   Format : [Marque, Modèle, AnnéeRef, KmRef, MoyenneBasLBC, MédianeLBC]
============================================================================ */
const INTERNAL_BENCHMARKS = [
    ["Piaggio", "MP3 530 Exclusive", 2024, 6500, 8600, 9400],
    ["Piaggio", "MP3 500 HPE", 2021, 16000, 5200, 5900],
    ["Piaggio", "MP3 500 Sport", 2019, 24000, 3900, 4500],
    ["Piaggio", "MP3 400 HPE", 2022, 14000, 5400, 6100],
    ["Piaggio", "MP3 350", 2020, 18000, 3900, 4500],
    ["Piaggio", "MP3 300 HPE", 2022, 14000, 3950, 4550],
    ["Piaggio", "MP3 300 LT", 2016, 28000, 2400, 2900],
    ["Piaggio", "Beverly 400", 2022, 12000, 4100, 4700],
    ["Piaggio", "Beverly 300", 2021, 15000, 3100, 3600],
    ["Piaggio", "Medley 125", 2022, 11000, 2050, 2450],
    ["Piaggio", "Liberty 125", 2022, 10000, 1750, 2100],
    ["Vespa", "GTS 310", 2025, 3500, 5800, 6350],
    ["Vespa", "GTS 300", 2022, 11000, 4400, 5000],
    ["Vespa", "GTS 300", 2015, 22000, 2900, 3400],
    ["Vespa", "GTS 125", 2022, 10000, 3700, 4300],
    ["Vespa", "Primavera 125", 2022, 9500, 2800, 3300],
    ["Vespa", "Sprint 125", 2022, 10000, 2950, 3450],
    ["Vespa", "PX 125", 2014, 15000, 2800, 3300],
    ["Aprilia", "RS 660", 2022, 12000, 7500, 8300],
    ["Aprilia", "Tuono 660", 2022, 11500, 7000, 7800],
    ["Aprilia", "Tuono V4", 2021, 16000, 11200, 12600],
    ["Aprilia", "SR GT 125", 2023, 8500, 2500, 2950],
    ["Moto Guzzi", "V7 Stone", 2022, 11000, 6100, 6900],
    ["Moto Guzzi", "V7 Classic", 2012, 22000, 4100, 4700],
    ["Moto Guzzi", "V85 TT", 2021, 16000, 7400, 8300],
    ["Moto Guzzi", "Stelvio", 2024, 6000, 12500, 13800],
    ["Honda", "Forza 125", 2022, 14000, 3700, 4200],
    ["Honda", "Forza 350", 2022, 13000, 4400, 5000],
    ["Honda", "Forza 750", 2022, 15000, 8100, 9000],
    ["Honda", "X-ADV 750", 2021, 18000, 8200, 9100],
    ["Honda", "PCX 125", 2022, 13000, 2300, 2700],
    ["Honda", "SH 350", 2022, 12000, 3950, 4500],
    ["Honda", "CB750 Hornet", 2023, 9500, 5500, 6200],
    ["Honda", "CB500F", 2019, 18000, 3900, 4450],
    ["Honda", "Africa Twin 1100", 2021, 20000, 10200, 11400],
    ["Yamaha", "T-MAX 560", 2020, 35000, 6650, 7400],
    ["Yamaha", "T-MAX 560", 2022, 18000, 8900, 9900],
    ["Yamaha", "T-MAX 530", 2020, 35000, 6450, 7150],
    ["Yamaha", "T-MAX 530", 2015, 32000, 4900, 5600],
    ["Yamaha", "X-MAX 125", 2022, 14000, 3600, 4100],
    ["Yamaha", "X-MAX 300", 2022, 14000, 4350, 4950],
    ["Yamaha", "MT-07", 2022, 13000, 5300, 6000],
    ["Yamaha", "MT-09", 2022, 13000, 7400, 8300],
    ["Yamaha", "Ténéré 700", 2022, 14000, 7900, 8800],
    ["Ducati", "Monster 821", 2019, 18000, 6400, 7200],
    ["Ducati", "Monster 937", 2022, 12000, 8200, 9100],
    ["Ducati", "Scrambler 800", 2018, 16000, 5600, 6300],
    ["Ducati", "Multistrada V4", 2022, 16000, 15800, 17500],
    ["BMW", "C 400 GT", 2022, 12000, 5400, 6100],
    ["BMW", "R 1300 GS", 2024, 9000, 17800, 19500],
    ["BMW", "R 1250 GS", 2021, 22000, 13500, 15000],
    ["BMW", "R 1200 GS", 2013, 45000, 7200, 8200],
    ["BMW", "R nineT", 2017, 18000, 8600, 9600],
    ["BMW", "F 900 R", 2022, 13000, 6200, 7000],
    ["Triumph", "Bonneville", 2010, 22000, 4450, 5050],
    ["Triumph", "Bonneville T100", 2014, 20000, 5300, 6000],
    ["Triumph", "Bonneville T120", 2019, 16000, 8200, 9200],
    ["Triumph", "Street Twin 900", 2018, 16000, 6100, 6900],
    ["Triumph", "Street Triple 765", 2022, 13000, 7400, 8300],
    ["Triumph", "Tiger 900", 2022, 15000, 9200, 10200],
    ["Kawasaki", "Z900", 2022, 14000, 6700, 7500],
    ["Kawasaki", "Z900RS", 2020, 14000, 8400, 9400],
    ["Kawasaki", "Z750", 2010, 30000, 3300, 3850],
    ["Kawasaki", "Z650", 2022, 14000, 4900, 5500],
    ["Kawasaki", "W800", 2014, 18000, 4800, 5500],
    ["Suzuki", "Burgman 400", 2022, 13000, 4700, 5350],
    ["Suzuki", "SV 650", 2022, 13000, 4700, 5300],
    ["Suzuki", "V-Strom 650", 2017, 22000, 4600, 5250],
    ["Kymco", "AK 550", 2021, 16000, 5200, 5900],
    ["Kymco", "CV3 550", 2023, 9000, 7600, 8500],
    ["Peugeot", "Metropolis 400", 2022, 13000, 4900, 5600]
];

/* ============================================================================
2. BARÈME COMMERCIAL LAURENT LACHKAR (16 PALIERS)
============================================================================ */
const BAREME_LAURENT_LACHKAR = [
    [1700, 700],
    [2300, 800],
    [2850, 850],
    [3400, 900],
    [4000, 1000],
    [4550, 1050],
    [5100, 1100],
    [5650, 1150],
    [6200, 1200],
    [7350, 1350],
    [8500, 1500],
    [9650, 1650],
    [10800, 1800],
    [12000, 2000],
    [14300, 2300],
    [17700, 2700]
];

function formatEuro(val) {
    const num = Math.round(Number(val) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " €";
}

function formatKm(val) {
    const num = Math.round(Number(val) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

function getSession(phone) {
    const now = Date.now();
    const existing = conversationSessions.get(phone);
    if (existing && now - existing.updatedAt < SESSION_TTL_MS) {
        existing.updatedAt = now;
        return existing;
    }
    const fresh = {
        updatedAt: now,
        history: [], // { role: 'user'|'model', text: '...' }
        vehicleState: {
            marque: "",
            modele: "",
            annee: null,
            km: null,
            packs: [],
            frais: [],
            customMarginPct: null,
            customResalePrice: null
        }
    };
    conversationSessions.set(phone, fresh);
    return fresh;
}

/* ============================================================================
3. MOTEUR DE CALCUL FINANCIER & COTATION MARCHÉ
============================================================================ */
function normalizeTokens(str) {
    return (str || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[-_/]/g, " ")
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
}

function findClosestBenchmark(marque, modele) {
    const mLow = (marque || "").toLowerCase();
    const modTokens = normalizeTokens(modele);
    let bestMatch = null;
    let bestScore = 0;

    for (const row of INTERNAL_BENCHMARKS) {
        const bMarque = row[0].toLowerCase();
        if (bMarque !== mLow && !bMarque.includes(mLow) && !mLow.includes(bMarque)) continue;

        const bTokens = normalizeTokens(row[1]);
        let overlap = 0;
        for (const t of modTokens) {
            if (bTokens.includes(t)) overlap += 2;
            else if (bTokens.some((bt) => bt.startsWith(t) || t.startsWith(bt))) overlap += 1;
        }
        const queryCc = modTokens.find((t) => /^\d{2,4}$/.test(t));
        const benchCc = bTokens.find((t) => /^\d{2,4}$/.test(t));
        if (queryCc && benchCc && queryCc === benchCc) overlap += 3;

        if (overlap > bestScore) {
            bestScore = overlap;
            bestMatch = row;
        }
    }
    return bestScore >= 2 ? bestMatch : null;
}

function inferDisplacementFloor(marque, modele, targetYear) {
    const full = `${marque} ${modele}`.toLowerCase();
    const isClassic = /(bonneville|t100|t120|thruxton|scrambler|w800|v7|ninet|nine t|sportster|interceptor|xsr|z900rs|px\s*125|vespa)/i.test(full);
    const ccMatch = full.match(/\b(50|125|200|250|300|310|350|400|450|500|530|550|560|600|650|660|675|696|700|750|765|800|821|850|883|900|937|950|1000|1100|1200|1250|1300)\b/);
    const cc = ccMatch ? parseInt(ccMatch[1], 10) : 0;

    if (isClassic) {
        if (cc === 125) return 2200;
        if (cc >= 1100) return 5800;
        return 4200;
    }
    if (cc > 0 && cc <= 125) return targetYear <= 2014 ? 1250 : 1650;
    if (cc > 125 && cc <= 400) return targetYear <= 2014 ? 1950 : 2500;
    if (cc > 400 && cc <= 750) return targetYear <= 2014 ? 2600 : 3400;
    if (cc > 750) return targetYear <= 2014 ? 3300 : 4400;
    return targetYear <= 2014 ? 2400 : 3000;
}

function computeLocalLowBaseline(marque, modele, annee, km) {
    const targetYear = Math.max(1995, Math.min(2026, Number(annee) || 2021));
    const targetKm = Math.max(0, Number(km) || 15000);
    const match = findClosestBenchmark(marque, modele);
    const floorPrice = inferDisplacementFloor(marque, modele, targetYear);

    const refYear = match ? match[2] : 2019;
    const refKm = match ? match[3] : 18000;
    let baseLow = match ? match[4] : Math.max(floorPrice + 1200, 4800);

    const yearDiff = targetYear - refYear;
    if (yearDiff < 0) {
        const yearsBack = Math.abs(yearDiff);
        for (let y = 1; y <= yearsBack; y++) {
            const ageIn2026 = 2026 - (refYear - y);
            let rate = 0.06;
            if (ageIn2026 > 12) rate = 0.012;
            else if (ageIn2026 > 8) rate = 0.025;
            else if (ageIn2026 > 5) rate = 0.045;
            baseLow *= (1 - rate);
        }
    } else if (yearDiff > 0) {
        baseLow *= Math.pow(1.055, yearDiff);
    }

    const kmDiff = targetKm - refKm;
    const kmRate = Math.max(0.018, Math.min(0.045, baseLow * 0.000004));
    baseLow -= (kmDiff * kmRate);

    const ageTotal = Math.max(1, 2026 - targetYear);
    if (ageTotal >= 8 && targetKm < ageTotal * 3200 * 0.65) baseLow *= 1.06;
    if (targetKm >= 40000 && refKm < 30000) baseLow *= 0.94;

    baseLow = Math.max(floorPrice, baseLow);
    const moyBas = Math.max(850, Math.round(baseLow / 50) * 50);
    const prixMin = Math.max(700, Math.round((moyBas * 0.94) / 50) * 50);
    const prixMedian = Math.round((moyBas * 1.13) / 50) * 50;

    return { prixMin, moyBas, prixMedian };
}

function computeBaremeMargin(resalePrice) {
    if (resalePrice <= 0) return 0;
    const first = BAREME_LAURENT_LACHKAR[0];
    if (resalePrice <= first[0]) {
        return Math.round((resalePrice * (first[1] / first[0])) / 10) * 10;
    }
    for (let i = 0; i < BAREME_LAURENT_LACHKAR.length - 1; i++) {
        const [r0, m0] = BAREME_LAURENT_LACHKAR[i];
        const [r1, m1] = BAREME_LAURENT_LACHKAR[i + 1];
        if (resalePrice >= r0 && resalePrice <= r1) {
            const t = (resalePrice - r0) / (r1 - r0);
            return Math.round((m0 + t * (m1 - m0)) / 10) * 10;
        }
    }
    const last = BAREME_LAURENT_LACHKAR[BAREME_LAURENT_LACHKAR.length - 1];
    return Math.round((resalePrice * (last[1] / last[0])) / 10) * 10;
}

function buildLeboncoinUrl(v) {
    const queryStr = `${v.marque} ${v.modele}`.trim();
    const yr = Number(v.annee) || 2021;
    const km = Number(v.km) || 15000;
    const yMin = Math.max(1990, yr - 1);
    const yMax = Math.min(2026, yr + 1);
    const kMin = Math.max(0, Math.round((km - 10000) / 1000) * 1000);
    const kMax = Math.round((km + 10000) / 1000) * 1000;

    return `https://www.leboncoin.fr/recherche?category=3&search_in=subject&sort=price&order=asc&text=${encodeURIComponent(queryStr)}&regdate=${yMin}-${yMax}&mileage=${kMin}-${kMax}`;
}

/* ============================================================================
4. CERVEAU CONVERSATIONNEL IA (GEMINI + GOOGLE SEARCH LEBONCOIN)
============================================================================ */
async function askConversationalBot(session, userMessage) {
    if (!GEMINI_API_KEY) {
        return fallbackConversationalEngine(session, userMessage);
    }

    const recentHistory = session.history
        .slice(-8)
        .map((m) => `${m.role === "user" ? "Vendeur" : "Assistant"}: ${m.text}`)
        .join("\n");

    const currentStateJson = JSON.stringify(session.vehicleState);

    const systemInstruction = `Tu es *Valo Bike*, l'Assistant Chatbot Reprise VO officiel des concessions moto & scooter *Laurent Lachkar* (Nice, Cannes, Saint-Laurent-du-Var), conçu par *ByStram*.
Tu dialogues directement sur WhatsApp avec les commerciaux et acheteurs de la concession.

TON RÔLE :
1. Comprendre la demande en langage naturel et maintenir le fil de la conversation (si le vendeur modifie un paramètre comme "et avec 250 € de révision ?", "et s'il a le pack touring ?", "et à 20% de marge ?", tu gardes le véhicule en cours en mémoire).
2. Si le vendeur donne un modèle sans année ni kilométrage (ex: "Combien vaut une BMW R 1300 GS ?"), tu peux soit poser une question courte et naturelle pour préciser l'année/km/packs, soit donner une première fourchette tout en demandant l'année et le kilométrage exacts pour affiner.
3. Quand tu as les infos du véhicule, utilise Google Search sur \`site:leboncoin.fr\` pour relever les vrais prix actuels en France de véhicules SAINS et ROULANTS (EXCLURE IMPÉRATIVEMENT les véhicules accidentés, RSV, VEI, épaves, pour pièces ou moteur HS).
4. Valorise les packs constructeur (ex: sur BMW R 1300 GS / R 1250 GS : Pack Confort +650 €, Pack Touring +850 €, Pack Dynamique +950 €, Pack Innovation +750 €, Valises +650 €, Sans pack -1200 € ; Yamaha Tech MAX +900 € ; Honda DCT +750 €).
5. Déduis les consommables mentionnés (Révision 180 €, Pneu AV 130 €, Pneu AR 160 €, Freins 120 €, Courroie/Transmission 240 €, Carrosserie 250 €, Clé Master 150 €, CT 75 €).

RÉPONDS UNIQUEMENT EN JSON VALIDE AVEC CETTE STRUCTURE :
{
  "intent": "ask_clarification" | "quote" | "general_question",
  "reply_intro": "Phrase naturelle et chaleureuse de réponse à la question du vendeur",
  "vehicle": {
    "marque": "Honda",
    "modele": "Forza 125",
    "annee": 2022,
    "km": 12000,
    "packs": [{"label": "Pack Touring", "delta": 850}],
    "frais": [{"label": "Pneu arrière", "amount": 160}],
    "customMarginPct": null,
    "customResalePrice": null
  },
  "market_lbc": {
    "prix_min": 3500,
    "prix_moyenne_bas": 3700,
    "prix_median": 4200
  }
}`;

    const prompt = `CONTEXTE VÉHICULE EN MÉMOIRE :
${currentStateJson}

HISTORIQUE RÉCENT DE LA CONVERSATION :
${recentHistory || "(Nouvelle conversation)"}

NOUVEAU MESSAGE DU VENDEUR :
"${userMessage}"`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 11000);

    try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${GEMINI_API_KEY}`;
        const resp = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                tools: [{ google_search: {} }],
                systemInstruction: { parts: [{ text: systemInstruction }] }
            }),
            signal: controller.signal
        });
        clearTimeout(timeout);

        if (!resp.ok) return fallbackConversationalEngine(session, userMessage);

        const data = await resp.json();
        const raw = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("\n");
        const start = raw.indexOf("{");
        const end = raw.lastIndexOf("}");
        if (start === -1 || end <= start) {
            return fallbackConversationalEngine(session, userMessage);
        }

        const aiData = JSON.parse(raw.slice(start, end + 1));
        if (aiData.vehicle && (aiData.vehicle.marque || aiData.vehicle.modele)) {
            session.vehicleState = {
                marque: aiData.vehicle.marque || session.vehicleState.marque,
                modele: aiData.vehicle.modele || session.vehicleState.modele,
                annee: aiData.vehicle.annee || session.vehicleState.annee,
                km: aiData.vehicle.km !== null && aiData.vehicle.km !== undefined ? aiData.vehicle.km : session.vehicleState.km,
                packs: Array.isArray(aiData.vehicle.packs) ? aiData.vehicle.packs : [],
                frais: Array.isArray(aiData.vehicle.frais) ? aiData.vehicle.frais : [],
                customMarginPct: aiData.vehicle.customMarginPct || null,
                customResalePrice: aiData.vehicle.customResalePrice || null
            };
        }

        if (aiData.intent === "ask_clarification" || aiData.intent === "general_question") {
            return aiData.reply_intro || "Pouvez-vous me préciser la marque, le modèle, l'année et le kilométrage du véhicule ?";
        }

        return buildFormattedQuoteFromState(session.vehicleState, aiData.market_lbc, aiData.reply_intro);
    } catch (e) {
        clearTimeout(timeout);
        return fallbackConversationalEngine(session, userMessage);
    }
}

/* ============================================================================
5. MOTEUR CONVERSATIONNEL LOCAL DE SECOURS (SANS CLÉ API)
============================================================================ */
function fallbackConversationalEngine(session, userMessage) {
    const text = (userMessage || "").trim();

    if (/^(reset|nouveau|effacer|annuler)$/i.test(text)) {
        session.vehicleState = { marque: "", modele: "", annee: null, km: null, packs: [], frais: [], customMarginPct: null, customResalePrice: null };
        return "Conversation réinitialisée ! Quel véhicule souhaitez-vous estimer ?";
    }

    if (/^(bonjour|salut|hello|aide|help|menu)\b/i.test(text) && text.length < 25) {
        return [
            "*-- VALO BIKE --*",
            "Assistant reprise VO Laurent Lachkar.",
            "──────────────",
            "Posez directement votre question, par exemple :",
            "• _Combien je reprends un Honda Forza 125 de 2022 avec 12 000 km ?_",
            "• _Cote d'une BMW R 1300 GS 2024 9000 km full packs_",
            "• Puis précisez : _« Et avec un pneu arrière et une révision ? »_"
        ].join("\n");
    }

    const v = session.vehicleState;

    // Détection année & km
    const yearMatch = text.match(/\b(199[5-9]|20[0-2][0-9])\b/);
    if (yearMatch) v.annee = parseInt(yearMatch[1], 10);

    const kmMatch = text.match(/(\d{1,3}(?:[\s.,]\d{3})+|\d{2,6})\s*(?:km|kms|bornes|kilom[èe]tres?)\b/i) || text.match(/\b(\d{1,3})\s*k\b/i);
    if (kmMatch) {
        v.km = /k$/i.test(kmMatch[0]) ? parseInt(kmMatch[1], 10) * 1000 : parseInt(kmMatch[1].replace(/[\s.,]/g, ""), 10);
    }

    // Détection marge personnalisée ("marge 20%", "à 20%")
    const marginMatch = text.match(/marge\s*(?:de\s*|[àa]\s*)?(\d{1,2})\s*%/i);
    if (marginMatch) v.customMarginPct = parseInt(marginMatch[1], 10);

    // Détection packs
    const isBmwGs = /\b(bmw|gs|1300|1250|1200)\b/i.test(text + " " + v.marque + " " + v.modele);
    if (/full\s*packs?|tous\s*(?:les\s*)?packs/i.test(text)) {
        v.packs = isBmwGs
            ? [{ label: "Pack Confort", delta: 650 }, { label: "Pack Touring", delta: 850 }, { label: "Pack Dynamique", delta: 950 }, { label: "Pack Innovation", delta: 750 }]
            : [{ label: "Full Packs", delta: 1200 }];
    } else {
        if (/pack\s*confort/i.test(text) && !v.packs.some((p) => p.label === "Pack Confort")) v.packs.push({ label: "Pack Confort", delta: isBmwGs ? 650 : 500 });
        if (/pack\s*touring/i.test(text) && !v.packs.some((p) => p.label === "Pack Touring")) v.packs.push({ label: "Pack Touring", delta: isBmwGs ? 850 : 650 });
        if (/pack\s*dynamique/i.test(text) && !v.packs.some((p) => p.label === "Pack Dynamique")) v.packs.push({ label: "Pack Dynamique", delta: isBmwGs ? 950 : 700 });
        if (/pack\s*innovation/i.test(text) && !v.packs.some((p) => p.label === "Pack Innovation")) v.packs.push({ label: "Pack Innovation", delta: 750 });
        if (/sans\s*pack/i.test(text)) v.packs = [{ label: "Sans pack", delta: isBmwGs ? -1200 : -500 }];
    }

    // Détection frais
    if (/r[ée]vision|vidange/i.test(text) && !v.frais.some((f) => f.label === "Révision")) v.frais.push({ label: "Révision", amount: 180 });
    if (/pneu\s*(arri[èe]re|ar)/i.test(text) && !v.frais.some((f) => f.label === "Pneu arrière")) v.frais.push({ label: "Pneu arrière", amount: 160 });
    if (/pneu\s*(avant|av)/i.test(text) && !v.frais.some((f) => f.label === "Pneu avant")) v.frais.push({ label: "Pneu avant", amount: 130 });
    if (/freins?|plaquettes?/i.test(text) && !v.frais.some((f) => f.label === "Freins")) v.frais.push({ label: "Freins", amount: 120 });
    if (/courroie|transmission/i.test(text) && !v.frais.some((f) => f.label === "Transmission")) v.frais.push({ label: "Transmission", amount: 240 });

    // Détection marque / modèle si nouveau véhicule mentionné
    const knownBrands = ["Piaggio", "Vespa", "Yamaha", "Honda", "BMW", "Triumph", "Ducati", "Moto Guzzi", "Aprilia", "Kawasaki", "Suzuki", "Kymco", "Peugeot"];
    for (const b of knownBrands) {
        const rx = new RegExp("\\b" + b.replace(/\s+/g, "\\s+") + "\\b", "i");
        if (rx.test(text)) {
            if (v.marque && v.marque.toLowerCase() !== b.toLowerCase()) {
                // Nouveau véhicule détecté : réinitialiser les anciens packs/frais
                v.packs = [];
                v.frais = [];
                v.customMarginPct = null;
                v.annee = yearMatch ? parseInt(yearMatch[1], 10) : null;
                v.km = kmMatch ? v.km : null;
            }
            v.marque = b;
            const afterBrand = text.split(rx)[1] || "";
            const cleanedMod = afterBrand
                .replace(/\b(199[5-9]|20[0-2][0-9])\b/g, " ")
                .replace(/(\d{1,3}(?:[\s.,]\d{3})+|\d{2,6})\s*(?:km|kms|bornes|kilom[èe]tres?)\b/gi, " ")
                .replace(/\b(de|du|avec|sans|environ|combien|reprise|cote|vaut|full|packs?|pneu|r[ée]vision)\b/gi, " ")
                .replace(/[?.,!]/g, " ")
                .replace(/\s+/g, " ")
                .trim();
            if (cleanedMod) v.modele = cleanedMod;
            break;
        }
    }

    if (!v.marque && !v.modele) {
        return "Quel véhicule souhaitez-vous estimer ? (Indiquez la *marque*, le *modèle*, l'année et le *kilométrage*).";
    }

    if (!v.annee || v.km === null) {
        const missing = [];
        if (!v.annee) missing.push("l'année");
        if (v.km === null) missing.push("le *kilométrage*");
        return `Noté pour *${v.marque} ${v.modele}* ! Pouvez-vous me préciser ${missing.join(" et ")} pour vous donner le prix exact ?`;
    }

    return buildFormattedQuoteFromState(v, null, "");
}

function buildFormattedQuoteFromState(v, aiMarket, introText) {
    const baseline = computeLocalLowBaseline(v.marque, v.modele, v.annee, v.km);
    const floorPrice = inferDisplacementFloor(v.marque, v.modele, v.annee);
    const packsDelta = (v.packs || []).reduce((s, p) => s + (Number(p.delta) || 0), 0);
    const totalFrais = (v.frais || []).reduce((s, f) => s + (Number(f.amount) || 0), 0);

    let moyBas = baseline.moyBas;
    let prixMin = baseline.prixMin;

    if (aiMarket && typeof aiMarket.prix_moyenne_bas === "number" && aiMarket.prix_moyenne_bas >= floorPrice * 0.72) {
        moyBas = Math.round(aiMarket.prix_moyenne_bas / 10) * 10;
        prixMin = typeof aiMarket.prix_min === "number" && aiMarket.prix_min >= floorPrice * 0.65
            ? Math.min(moyBas, Math.round(aiMarket.prix_min / 10) * 10)
            : Math.round((moyBas * 0.94) / 10) * 10;
    }

    const targetResale = v.customResalePrice
        ? Math.round(v.customResalePrice)
        : Math.max(300, Math.round(moyBas + packsDelta));

    let marginEuro = 0;
    let marginLabel = "";
    if (v.customMarginPct && v.customMarginPct > 0) {
        marginEuro = Math.round(targetResale * (v.customMarginPct / 100));
        marginLabel = `Marge perso (${v.customMarginPct} %)`;
    } else {
        marginEuro = computeBaremeMargin(targetResale);
        const pct = targetResale > 0 ? Math.round((marginEuro / targetResale) * 1000) / 10 : 0;
        marginLabel = `Marge barème (${pct.toString().replace(".", ",")} %)`;
    }

    const netClient = Math.max(0, Math.round(targetResale - marginEuro - totalFrais));
    const openOffer = Math.max(0, Math.round((netClient - 250) / 10) * 10);
    const bonusEffort = targetResale >= 9000 ? 350 : (targetResale >= 4500 ? 250 : 150);
    const maxOffer = Math.round((netClient + bonusEffort) / 10) * 10;

    const lines = [];
    if (introText) lines.push(introText, "");

    lines.push(
        `*-- ${v.marque.toUpperCase()} ${v.modele.toUpperCase()} --*`,
        `${v.annee} · ${formatKm(v.km)} km`,
        `──────────────`,
        `*ANALYSE MARCHÉ*`,
        `• Bas LBC sain : ${formatEuro(prixMin)} – ${formatEuro(moyBas)}`
    );

    if (v.packs && v.packs.length > 0) {
        const sign = packsDelta >= 0 ? "+" : "-";
        lines.push(`• Packs (${v.packs.map((p) => p.label).join(", ")}) : ${sign}${formatEuro(Math.abs(packsDelta))}`);
    }

    lines.push(
        `• Revente cible : *${formatEuro(targetResale)}*`,
        `• ${marginLabel} : - ${formatEuro(marginEuro)}`
    );

    if (totalFrais > 0) {
        lines.push(`• Frais (${v.frais.map((f) => f.label).join(", ")}) : - ${formatEuro(totalFrais)}`);
    }

    lines.push(
        `──────────────`,
        `💰 *REPRISE NETTE : ${formatEuro(netClient)}*`,
        `▸ Ouverture : ${formatEuro(openOffer)}`,
        `▸ Plafond : ${formatEuro(maxOffer)}`,
        ``,
        `🔗 _Annonces Leboncoin_`,
        buildLeboncoinUrl(v),
        ``,
        `_Écris un ajustement (« +250 € révision ») ou « nouveau »_`
    );

    return lines.join("\n");
}

/* ============================================================================
6. ENVOI VIA L'API OFFICIELLE META WHATSAPP BUSINESS CLOUD
============================================================================ */
async function sendMetaWhatsAppMessage(toPhone, textBody) {
    if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) {
        console.warn("[Simulation - Clés Meta manquantes]\n" + textBody);
        return;
    }

    const endpoint = `https://graph.facebook.com/${GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/messages`;
    const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${WHATSAPP_TOKEN}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: toPhone,
            type: "text",
            text: {
                preview_url: false,
                body: textBody
            }
        })
    });

    if (!resp.ok) {
        const errText = await resp.text();
        console.error(`[Erreur Meta Graph API ${resp.status}]`, errText);
    }
}

async function markMessageAsRead(messageId) {
    if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID || !messageId) return;
    try {
        const endpoint = `https://graph.facebook.com/${GRAPH_API_VERSION}/${PHONE_NUMBER_ID}/messages`;
        await fetch(endpoint, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${WHATSAPP_TOKEN}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                messaging_product: "whatsapp",
                status: "read",
                message_id: messageId
            })
        });
    } catch (e) {}
}

/* ============================================================================
   6B. TÉLÉCHARGEMENT & TRANSCRIPTION DES MESSAGES VOCAUX WHATSAPP VIA GEMINI
============================================================================ */
async function downloadWhatsAppAudio(mediaId) {
    if (!WHATSAPP_TOKEN || !mediaId) return null;
    try {
        // 1. Récupération de l'URL de téléchargement sécurisée du média auprès de Meta
        const metaResp = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${mediaId}`, {
            headers: { "Authorization": `Bearer ${WHATSAPP_TOKEN}` }
        });
        if (!metaResp.ok) return null;
        const metaJson = await metaResp.json();
        if (!metaJson.url) return null;

        // 2. Téléchargement du fichier audio binaire (.ogg / opus)
        const fileResp = await fetch(metaJson.url, {
            headers: { "Authorization": `Bearer ${WHATSAPP_TOKEN}` }
        });
        if (!fileResp.ok) return null;

        const arrayBuffer = await fileResp.arrayBuffer();
        const base64Audio = Buffer.from(arrayBuffer).toString("base64");
        const mimeType = (metaJson.mime_type || "audio/ogg").split(";")[0].trim();

        return { base64Audio, mimeType };
    } catch (err) {
        console.error("[Erreur téléchargement vocal Meta]", err.message);
        return null;
    }
}

async function transcribeWhatsAppVoice(mediaId) {
    if (!GEMINI_API_KEY) return null;
    const audioData = await downloadWhatsAppAudio(mediaId);
    if (!audioData) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${GEMINI_API_KEY}`;
        const resp = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                contents: [{
                    parts: [
                        {
                            text: "Transcris mot pour mot en français ce message vocal d'un vendeur moto/scooter qui demande une cotation de reprise (marque, modèle, année, kilométrage, packs, frais). Renvoie uniquement la transcription brute, sans commentaire."
                        },
                        {
                            inline_data: {
                                mime_type: audioData.mimeType,
                                data: audioData.base64Audio
                            }
                        }
                    ]
                }]
            }),
            signal: controller.signal
        });
        clearTimeout(timeout);

        if (!resp.ok) return null;
        const data = await resp.json();
        const transcript = (data?.candidates?.[0]?.content?.parts || [])
            .map((p) => p.text || "")
            .join(" ")
            .trim();
        return transcript || null;
    } catch (err) {
        clearTimeout(timeout);
        console.error("[Erreur transcription Gemini]", err.message);
        return null;
    }
}

async function handleIncomingMessage(msg) {
    const msgId = msg?.id;
    const fromPhone = (msg?.from || "").replace(/\D/g, "");
    const msgType = msg?.type;

    if (!msgId || !fromPhone) return;
    if (processedMessageIds.has(msgId)) return;
    processedMessageIds.add(msgId);
    if (processedMessageIds.size > 1000) {
        const oldest = processedMessageIds.values().next().value;
        processedMessageIds.delete(oldest);
    }

    if (ALLOWED_NUMBERS.length > 0 && !ALLOWED_NUMBERS.includes(fromPhone)) {
        return;
    }

    await markMessageAsRead(msgId);

    let textBody = "";
    let isVoice = false;

    if (msgType === "text") {
        textBody = (msg?.text?.body || "").trim();
    } else if (msgType === "audio") {
        isVoice = true;
        if (!GEMINI_API_KEY) {
            await sendMetaWhatsAppMessage(
                fromPhone,
                "Pour utiliser les messages vocaux, ajoutez la variable *GEMINI_API_KEY* dans Render (aistudio.google.com)."
            );
            return;
        }
        const mediaId = msg?.audio?.id;
        const transcript = await transcribeWhatsAppVoice(mediaId);
        if (!transcript) {
            await sendMetaWhatsAppMessage(
                fromPhone,
                "Désolé, je n'ai pas réussi à entendre ce message vocal. Pouvez-vous répéter ou l'écrire ?"
            );
            return;
        }
        textBody = transcript;
    }

    if (!textBody) return;

    const session = getSession(fromPhone);
    const reply = await askConversationalBot(session, textBody);

    session.history.push({ role: "user", text: textBody });
    session.history.push({ role: "model", text: reply });
    if (session.history.length > 12) {
        session.history = session.history.slice(-12);
    }

    const finalReply = isVoice
        ? `🎙️ _« ${textBody} »_\n\n${reply}`
        : reply;

    await sendMetaWhatsAppMessage(fromPhone, finalReply);
}

/* ============================================================================
7. SERVEUR HTTP WEBHOOK
============================================================================ */
const server = http.createServer((req, res) => {
    const parsedUrl = url.parse(req.url, true);
// CORS : autorise valobike.fr à appeler l'API
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
    }

    // Route en direct : les 5 vraies annonces Leboncoin les moins chères
    if (req.method === "GET" && parsedUrl.pathname === "/api/lbc") {
        const marque = (parsedUrl.query.marque || "").trim();
        const modele = (parsedUrl.query.modele || "").trim();
        const annee = parseInt(parsedUrl.query.annee, 10) || 2022;
        const km = parseInt(parsedUrl.query.km, 10) || 15000;

        if (!marque || !modele) {
            res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ads: [], error: "Marque ou modèle manquant" }));
            return;
        }

        if (!GEMINI_API_KEY) {
            res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ads: [], error: "GEMINI_API_KEY manquante sur Render" }));
            return;
        }

        const prompt = `Cherche sur site:leboncoin.fr/ad/motos les 5 annonces ACTIVES et SAINES les moins chères en France pour :
- Véhicule : ${marque} ${modele}
- Année : entre ${annee - 1} et ${annee + 1}
- Kilométrage : entre ${Math.max(0, km - 5000)} km et ${km + 5000} km

EXCLUS absolument les accidentés, RSV, VEI, épaves, pour pièces ou moteur HS.
Réponds UNIQUEMENT en JSON valide (aucun texte autour) avec cette structure exacte :
{
  "ads": [
    {
      "titre": "${marque} ${modele}",
      "annee": ${annee},
      "km": ${km},
      "prix": 3500,
      "url": "https://www.leboncoin.fr/ad/motos/..."
    }
  ]
}`;

        (async () => {
            try {
                const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${GEMINI_API_KEY}`;
                const resp = await fetch(endpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: prompt }] }],
                        tools: [{ google_search: {} }]
                    })
                });
                const data = await resp.json();
                const raw = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("\n");
                const start = raw.indexOf("{");
                const end = raw.lastIndexOf("}");
                if (start === -1 || end <= start) throw new Error("Pas de JSON retourné");

                const parsed = JSON.parse(raw.slice(start, end + 1));
                const ads = (Array.isArray(parsed.ads) ? parsed.ads : [])
                    .filter((a) => a && Number(a.prix) > 0 && a.url)
                    .sort((a, b) => Number(a.prix) - Number(b.prix))
                    .slice(0, 5);

                res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ads }));
            } catch (err) {
                res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ads: [], error: err.message }));
            }
        })();
        return;
    }
    if (req.method === "GET" && parsedUrl.pathname === "/") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({
            status: "online",
            service: "Valo Bike — Chatbot WhatsApp IA Reprise (Laurent Lachkar)",
            author: "ByStram"
        }));
        return;
    }

    if (req.method === "GET" && parsedUrl.pathname === "/webhook") {
        const mode = parsedUrl.query["hub.mode"];
        const token = parsedUrl.query["hub.verify_token"];
        const challenge = parsedUrl.query["hub.challenge"];

        if (mode === "subscribe" && token === VERIFY_TOKEN) {
            res.writeHead(200, { "Content-Type": "text/plain" });
            res.end(challenge);
        } else {
            res.writeHead(403, { "Content-Type": "text/plain" });
            res.end("Token invalide");
        }
        return;
    }

    if (req.method === "POST" && parsedUrl.pathname === "/webhook") {
        let rawBody = "";
        req.on("data", (chunk) => { rawBody += chunk.toString("utf8"); });
        req.on("end", () => {
            res.writeHead(200, { "Content-Type": "text/plain" });
            res.end("EVENT_RECEIVED");

            try {
                const payload = JSON.parse(rawBody);
                if (payload.object !== "whatsapp_business_account") return;

                const entries = payload.entry || [];
                for (const entry of entries) {
                    const changes = entry.changes || [];
                    for (const change of changes) {
                        const messages = change?.value?.messages || [];
                        for (const msg of messages) {
                            if (msg.type === "text" || msg.type === "audio") {
                                handleIncomingMessage(msg).catch((err) => {
                                    console.error("Erreur chatbot :", err);
                                });
                            }
                        }
                    }
                }
            } catch (err) {
                console.error("Payload Webhook invalide :", err.message);
            }
        });
        return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
});

server.listen(PORT, () => {
    console.log("==================================================================");
    console.log("  VALO BIKE — CHATBOT WHATSAPP IA REPRISE (ByStram)");
    console.log("  Port actif : " + PORT);
    console.log("==================================================================");
});
