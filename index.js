require('dotenv').config();
const express = require('express');
const cron    = require('node-cron');
const axios   = require('axios');
const { google } = require('googleapis');

const app = express();
app.use(express.json());

// ─── Root & Health ─────────────────────────────────────
app.get('/',       (req, res) => res.send('🚀 FitQuest Bot is running!'));
app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date() }));

// ─── Config ────────────────────────────────────────────
const TOKEN      = process.env.META_TOKEN;
const PHONE_ID   = process.env.META_PHONE_ID;
const VERIFY     = process.env.VERIFY_TOKEN;
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const SHEET_ID   = process.env.GOOGLE_SHEET_ID;
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`;

// ─── YOUR details — replace with your real name & number ─
// Number format: 91 + your 10-digit mobile (no + sign)
// Example: +91 98001 23456 → 919800123456
const MEMBERS = [
  { name: 'Pratik', number: '919XXXXXXXXX' },  // ← YOUR number here
];

// Your name shortcut for cleaner code
const MY_NUMBER = MEMBERS[0].number;
const MY_NAME   = MEMBERS[0].name;

// ─── In-memory cache (Google Sheets is source of truth) ─
// Refreshed from Sheets on every incoming message (max once per 60s)
// Format: { "919XXX": { name, xp, strength, cardio, diet, nosmoke, steps, date } }
let todayCache = {};
let lastCacheRefresh = 0;

// ─── Google Sheets Auth ────────────────────────────────
function getSheetsClient() {
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  return google.sheets({ version: 'v4', auth });
}

// ─── IST Time Helpers ──────────────────────────────────
function getTodayIST() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const ist = new Date(utc + 5.5 * 3600000);
  return ist.toISOString().split('T')[0]; // "2024-03-15"
}

function getISTHour() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const ist = new Date(utc + 5.5 * 3600000);
  return ist.getHours();
}

function getISTDateString() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const ist = new Date(utc + 5.5 * 3600000);
  return ist.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
}

function isLoggingWindow() {
  const h = getISTHour();
  return h >= 20 && h <= 23;
}

// ─── Google Sheets: Read today's logs into cache ───────
async function readTodayFromSheet() {
  try {
    const sheets = getSheetsClient();
    const today  = getTodayIST();

    // Sheet columns: Date | Number | Name | Strength | Cardio | Diet | NoSmoke | Steps | XP
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: 'DailyLog!A:I',
    });

    const rows  = res.data.values || [];
    const cache = {};

    rows.forEach(row => {
      if (row[0] === today) {
        cache[row[1]] = {
          date:     row[0],
          number:   row[1],
          name:     row[2],
          strength: row[3] === 'TRUE',
          cardio:   row[4] === 'TRUE',
          diet:     row[5] === 'TRUE',
          nosmoke:  row[6] === 'TRUE',
          steps:    row[7] === 'TRUE',
          xp:       parseInt(row[8]) || 0,
        };
      }
    });

    todayCache = cache;
    lastCacheRefresh = Date.now();
    console.log(`📊 Cache refreshed — ${Object.keys(cache).length} logs today`);
    return cache;
  } catch (err) {
    console.error('❌ Sheet read error:', err.message);
    return todayCache;
  }
}

// ─── Google Sheets: Write/update a member's log ────────
async function writeLogToSheet(number, name, activities, xp) {
  try {
    const sheets = getSheetsClient();
    const today  = getTodayIST();

    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: 'DailyLog!A:I',
    });

    const rows = res.data.values || [];
    let rowIndex = -1;

    rows.forEach((row, i) => {
      if (row[0] === today && row[1] === number) {
        rowIndex = i + 1; // 1-indexed
      }
    });

    const rowData = [
      today, number, name,
      activities.strength ? 'TRUE' : 'FALSE',
      activities.cardio   ? 'TRUE' : 'FALSE',
      activities.diet     ? 'TRUE' : 'FALSE',
      activities.nosmoke  ? 'TRUE' : 'FALSE',
      activities.steps    ? 'TRUE' : 'FALSE',
      xp,
    ];

    if (rowIndex > 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: SHEET_ID,
        range: `DailyLog!A${rowIndex}:I${rowIndex}`,
        valueInputOption: 'RAW',
        requestBody: { values: [rowData] },
      });
      console.log(`✏️ Updated row for ${name}`);
    } else {
      await sheets.spreadsheets.values.append({
        spreadsheetId: SHEET_ID,
        range: 'DailyLog!A:I',
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: [rowData] },
      });
      console.log(`➕ New row for ${name}`);
    }

    // Update in-memory cache immediately
    todayCache[number] = { date: today, number, name, ...activities, xp };

  } catch (err) {
    console.error('❌ Sheet write error:', err.message);
    // Still update cache even if Sheets fails
    todayCache[number] = { date: getTodayIST(), number, name, ...activities, xp };
  }
}

// ─── Google Sheets: Get 14-day sprint totals ───────────
async function getSprintData() {
  try {
    const sheets = getSheetsClient();
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: 'DailyLog!A:I',
    });

    const rows   = res.data.values || [];
    const today  = new Date(getTodayIST());
    const cutoff = new Date(today);
    cutoff.setDate(cutoff.getDate() - 14);

    const totals = {};
    MEMBERS.forEach(m => {
      totals[m.number] = { name: m.name, totalXP: 0, daysLogged: 0 };
    });

    rows.forEach(row => {
      if (!row[0]) return;
      const rowDate = new Date(row[0]);
      if (rowDate >= cutoff && rowDate <= today && totals[row[1]]) {
        totals[row[1]].totalXP   += parseInt(row[8]) || 0;
        totals[row[1]].daysLogged += 1;
      }
    });

    return Object.values(totals).sort((a, b) => b.totalXP - a.totalXP);
  } catch (err) {
    console.error('❌ Sprint data error:', err.message);
    return [];
  }
}

// ─── Helper: Send WhatsApp message ─────────────────────
async function sendMessage(to, text) {
  try {
    await axios.post(
      `https://graph.facebook.com/v19.0/${PHONE_ID}/messages`,
      { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } },
      { headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' } }
    );
    console.log(`✅ Sent to ${to}`);
  } catch (err) {
    console.error(`❌ Send failed:`, err.response?.data || err.message);
  }
}

// ─── Helper: Call Gemini ────────────────────────────────
async function callGemini(prompt) {
  try {
    const res = await axios.post(GEMINI_URL, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 600, temperature: 0.8 },
    });
    return res.data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
  } catch (err) {
    console.error('❌ Gemini error:', err.response?.data?.error?.message || err.message);
    return null;
  }
}

// Detailed Gemini call — higher token limit for full fitness answers
async function callGeminiDetailed(prompt) {
  try {
    const res = await axios.post(GEMINI_URL, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 1500, temperature: 0.8 },
    });
    return res.data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
  } catch (err) {
    console.error('❌ Gemini detailed error:', err.response?.data?.error?.message || err.message);
    return null;
  }
}

// ─── Helper: Parse activities from message ─────────────
function parseActivities(text) {
  const t = text.toLowerCase();
  return {
    strength: t.includes('strength') || t.includes('weights') || t.includes('gym')      || t.includes('💪'),
    cardio:   t.includes('cardio')   || t.includes('run')     || t.includes('running')   || t.includes('🏃'),
    diet:     t.includes('diet')     || t.includes('ate well')|| t.includes('ate clean') || t.includes('🥗'),
    nosmoke:  t.includes('smoke')    || t.includes('nosmoke') || t.includes('no smoke')  || t.includes('🚭'),
    steps:    t.includes('steps')    || t.includes('walk')    || t.includes('walked')    || t.includes('👣'),
  };
}

function calcXP(a) {
  return (a.strength?25:0)+(a.cardio?25:0)+(a.diet?20:0)+(a.nosmoke?20:0)+(a.steps?10:0);
}

// ─── Helper: Classify message intent via Gemini ────────
// Returns: "LOG" | "STATUS" | "LEADERBOARD" | "FITNESS_Q" | "CAPABILITIES" | "CASUAL" | "UNRELATED"
async function classifyIntent(text, name, existingLog) {
  const logContext = existingLog
    ? `${name} has already logged today: ${existingLog.xp}/100 XP.`
    : `${name} has NOT logged today yet.`;

  const result = await callGemini(
    `You are classifying a WhatsApp message for a fitness tracking bot.\n` +
    `Member: ${name}. Context: ${logContext}\n` +
    `Message: "${text}"\n\n` +
    `Reply with EXACTLY one of these labels — nothing else:\n` +
    `LOG        → message contains fitness activities to record (strength/cardio/diet/nosmoke/steps keywords)\n` +
    `STATUS     → asking about their own logged activities, XP, score, streak today\n` +
    `LEADERBOARD → asking about their own rankings, total score, progress over time\n` +
    `FITNESS_Q  → genuine fitness/diet/nutrition/workout question (not about logging)\n` +
    `CAPABILITIES → asking what the bot can do, its features, how it works\n` +
    `CASUAL     → casual chat, greetings, reactions, short replies like "ok", "thanks", "now what", "yes", "no"\n` +
    `UNRELATED  → topic completely unrelated to fitness (politics, movies, etc)\n\n` +
    `Reply with ONE word only.`
  );

  const label = (result || '').trim().toUpperCase().split(/\s/)[0];
  const valid  = ['LOG','STATUS','LEADERBOARD','FITNESS_Q','CAPABILITIES','CASUAL','UNRELATED'];
  return valid.includes(label) ? label : 'CASUAL';
}

// ─── Helper: Build activity labels summary ─────────────
function activitySummary(log) {
  const labels = { strength:'💪 Strength', cardio:'🏃 Cardio', diet:'🥗 Diet', nosmoke:'🚭 No Smoking', steps:'👣 Steps' };
  const done   = Object.entries(labels).filter(([k])=>log[k]).map(([,v])=>v).join('\n  ');
  const missed = Object.entries(labels).filter(([k])=>!log[k]).map(([,v])=>v).join('\n  ');
  return { done, missed };
}

// ─── Helper: Confirmation message after logging ────────
function buildConfirmMsg(name, activities, xp) {
  const labels = { strength:'💪 Strength Training', cardio:'🏃 Cardio', diet:'🥗 Healthy Diet', nosmoke:'🚭 No Smoking', steps:'👣 Steps (8k+)' };
  const done   = Object.entries(labels).filter(([k])=>activities[k]).map(([,v])=>v).join('\n  ');
  const missed = Object.entries(labels).filter(([k])=>!activities[k]).map(([,v])=>v).join('\n  ');
  const note   = xp===100?'🏆 PERFECT DAY! Beast mode!':xp>=70?'💪 Great effort today!':xp>=45?'👍 Good start, push harder tomorrow!':'⚡ Every point counts. Show up stronger!';
  return (
    `✅ *${name}, you're logged for today!*\n\n` +
    `*Completed:*\n  ${done}\n\n` +
    (missed ? `*Missed:*\n  ${missed}\n\n` : '') +
    `*XP Earned: ${xp}/100* 🔥\n\n${note}`
  );
}

// ─── WEBHOOK: Meta verification ────────────────────────
app.get('/webhook', (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (mode === 'subscribe' && token === VERIFY) {
    console.log('✅ Webhook verified!');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

// ─── WEBHOOK: Receive messages ──────────────────────────
app.post('/webhook', async (req, res) => {
  res.sendStatus(200); // Always respond to Meta immediately

  const body = req.body;
  if (body.object !== 'whatsapp_business_account') return;

  const entry   = body.entry?.[0]?.changes?.[0]?.value;
  const message = entry?.messages?.[0];
  if (!message || message.type !== 'text') return;

  const from = message.from;
  const text = message.text.body.trim();
  console.log(`📩 From ${from}: ${text}`);

  const member = MEMBERS.find(m => m.number === from);
  const name   = member ? member.name : 'Friend';

  // Refresh cache from Google Sheets if older than 60 seconds
  if (Date.now() - lastCacheRefresh > 60000) {
    await readTodayFromSheet();
  }

  const existingLog = todayCache[from] || null;

  // ── Classify what the user actually wants ───────────────
  let intent = await classifyIntent(text, name, existingLog);

  // Fallback keyword check if Gemini classify fails or returns unexpected value
  if (!intent || intent === 'CASUAL') {
    const tl = text.toLowerCase().trim();
    // Short words / reactions that are definitely casual
    const definitelyCasual = ['ok','okay','thanks','thank you','got it','nice','cool',
      'great','wow','hmm','yes','no','yep','nope','hi','hello','hey','now what',
      'what now','and then','next','then what','alright','sure'];
    if (definitelyCasual.some(w => tl === w || tl === w + '!' || tl === w + '?')) {
      intent = 'CASUAL';
    } else if (tl.includes('leaderboard') || tl.includes('who is winning') || tl.includes('rankings') || tl.includes('standings')) {
      intent = 'LEADERBOARD';
    } else if (tl.includes('have i logged') || tl.includes('did i log') || tl.includes('my score') || tl.includes('my xp') || tl.includes('my status') || tl.includes('what did i')) {
      intent = 'STATUS';
    } else if (tl.includes('what can you do') || tl.includes('your capabilities') || tl.includes('how do you work') || tl.includes('what do you do') || tl.includes('help me understand')) {
      intent = 'CAPABILITIES';
    }
  }

  console.log(`🧠 Intent: ${intent} | From: ${name} | Text: ${text}`);

  // ── LEADERBOARD → redirect to personal status (solo mode) ────
  if (intent === 'LEADERBOARD') {
    // Solo mode — no group leaderboard, show personal stats instead
    await readTodayFromSheet();
    const freshLog = todayCache[from];
    if (freshLog) {
      const { done, missed } = activitySummary(freshLog);
      await sendMessage(from,
        `🏆 *${name}'s Stats — Today*\n\n` +
        `*Completed:*\n  ${done || 'Nothing yet'}\n\n` +
        (missed ? `*Still pending:*\n  ${missed}\n\n` : '') +
        `*XP Today: ${freshLog.xp}/100* 🔥\n\n` +
        (missed ? `_Still time to log more before midnight!_` : `_Perfect day! 100/100_ 🏆`)
      );
    } else {
      await sendMessage(from,
        `📋 *${name}'s Stats — Today*\n\nNo activities logged yet today.\n\n` +
        (isLoggingWindow()
          ? `Reply with: 💪 strength  🏃 cardio  🥗 diet  🚭 nosmoke  👣 steps`
          : `Daily poll opens at *8 PM IST* every evening.`)
      );
    }
    return;
  }

  // ── PERSONAL STATUS ──────────────────────────────────────
  if (intent === 'STATUS') {
    await readTodayFromSheet();
    const freshLog = todayCache[from];
    if (freshLog) {
      const { done, missed } = activitySummary(freshLog);
      await sendMessage(from,
        `📋 *${name}'s Log — Today*\n\n` +
        `*Completed:*\n  ${done || 'Nothing yet'}\n\n` +
        (missed ? `*Still pending:*\n  ${missed}\n\n` : '') +
        `*Total XP: ${freshLog.xp}/100* 🔥\n\n` +
        (missed
          ? `_You can still add more before midnight!\nJust reply with the activity names._`
          : `_Perfect day! Nothing left to log_ 🏆`)
      );
    } else {
      await sendMessage(from,
        `📋 *${name}'s Log — Today*\n\n` +
        `You haven't logged any activities yet today.\n\n` +
        (isLoggingWindow()
          ? `It's the logging window! Reply with:\n💪 strength  🏃 cardio  🥗 diet  🚭 nosmoke  👣 steps`
          : `The daily poll opens at *8 PM IST*. Come back then!`)
      );
    }
    return;
  }

  // ── LOG ACTIVITIES ───────────────────────────────────────
  if (intent === 'LOG') {
    if (!isLoggingWindow()) {
      await sendMessage(from,
        `⏰ *Hey ${name}!*\n\nActivity logging opens at *8 PM IST* every evening.\n\n` +
        `Come back then to log your activities and earn XP! 💪`
      );
      return;
    }

    const activities = parseActivities(text);
    const xp         = calcXP(activities);

    if (xp > 0) {
      if (existingLog) {
        const merged = {
          strength: existingLog.strength || activities.strength,
          cardio:   existingLog.cardio   || activities.cardio,
          diet:     existingLog.diet     || activities.diet,
          nosmoke:  existingLog.nosmoke  || activities.nosmoke,
          steps:    existingLog.steps    || activities.steps,
        };
        const newXP = calcXP(merged);
        await writeLogToSheet(from, name, merged, newXP);
        await sendMessage(from, buildConfirmMsg(name, merged, newXP));
      } else {
        await writeLogToSheet(from, name, activities, xp);
        await sendMessage(from, buildConfirmMsg(name, activities, xp));
      }
    } else {
      // Gemini said LOG but no keywords matched — prompt them
      await sendMessage(from,
        `👋 *Hey ${name}!* What did you do today?\n\n` +
        `💪 *strength*  — +25 XP\n` +
        `🏃 *cardio*    — +25 XP\n` +
        `🥗 *diet*      — +20 XP\n` +
        `🚭 *nosmoke*   — +20 XP\n` +
        `👣 *steps*     — +10 XP\n\n` +
        `_Example: "strength cardio diet"_`
      );
    }
    return;
  }

  // ── CAPABILITIES ─────────────────────────────────────────
  if (intent === 'CAPABILITIES') {
    const logStatus = existingLog
      ? `You've already logged today with ${existingLog.xp}/100 XP 🔥`
      : `You haven't logged today yet — the poll opens at 8 PM IST.`;

    await sendMessage(from,
      `🏋️ *FitCoach — What I Can Do*\n\n` +
      `📋 *Log Activities* (8 PM – midnight IST)\n` +
      `   Just reply with: strength, cardio, diet, nosmoke, steps\n\n` +
      `📊 *Check Your Score*\n` +
      `   Ask: _"have I logged today?"_ or _"what's my XP?"_\n\n` +
      `📈 *Your Progress*\n` +
      `   Ask: _"show my stats"_ or _"what is my streak?"_\n\n` +
      `💡 *Fitness Coaching*\n` +
      `   Ask any workout, diet or nutrition question\n\n` +
      `⏰ *Daily Schedule*\n` +
      `   8 PM → Activity poll\n` +
      `   10 PM → Reminder for non-loggers\n` +
      `   12 AM → AI summary with roast 😄\n` +
      `   Every 14 days → Sprint winner announced 🏆\n\n` +
      `_${logStatus}_`
    );
    return;
  }

  // ── FITNESS QUESTION ─────────────────────────────────────
  if (intent === 'FITNESS_Q') {
    const ctx = existingLog
      ? `${name} logged today: ${existingLog.xp}/100 XP. Done: ${['strength','cardio','diet','nosmoke','steps'].filter(k=>existingLog[k]).join(', ')}.`
      : `${name} has not logged today yet.`;

    // Use high token limit so answers are never cut off mid-sentence
    const reply = await callGeminiDetailed(
      `You are FitCoach, a knowledgeable and friendly personal fitness coach on WhatsApp.\n` +
      `Member: ${name}. Context: ${ctx}\n` +
      `Their question: "${text}"\n\n` +
      `Give a COMPLETE and detailed answer. Do not cut off mid-sentence.\n` +
      `Structure your answer clearly with line breaks if it has multiple points.\n` +
      `Be practical, specific, and use their name.\n` +
      `Only answer fitness, exercise, diet or nutrition questions.\n` +
      `End with one short motivating line.`
    );

    await sendMessage(from, reply
      ? `🏋️ *FitCoach:*\n\n${reply}`
      : `🏋️ *Hey ${name}!*\n\nI can answer any fitness or diet question — just ask! 💪`
    );
    return;
  }

  // ── CASUAL CHAT ──────────────────────────────────────────
  if (intent === 'CASUAL') {
    const ctx = existingLog
      ? `already logged ${existingLog.xp}/100 XP today`
      : `hasn't logged today yet`;

    const t_lower = text.toLowerCase();

    // If they're asking for more/full detail on previous answer, give detailed response
    const wantsMore = t_lower.includes('full') || t_lower.includes('more detail') ||
                      t_lower.includes('elaborate') || t_lower.includes('explain more') ||
                      t_lower.includes('tell me more') || t_lower.includes('full response') ||
                      t_lower.includes('full answer') || t_lower.includes('complete');

    if (wantsMore) {
      const reply = await callGeminiDetailed(
        `You are FitCoach, a knowledgeable personal fitness coach on WhatsApp.\n` +
        `Member: ${name}. Context: ${ctx}.\n` +
        `They asked for a more complete answer to their previous fitness question.\n` +
        `Their message: "${text}"\n\n` +
        `Give a detailed, well-structured, COMPLETE response about fitness or their previous topic.\n` +
        `Use bullet points or numbered steps if listing exercises or a regime.\n` +
        `Do not cut off mid-sentence. Cover the topic thoroughly.`
      );
      await sendMessage(from, reply
        ? `🏋️ *FitCoach (Full Response):*\n\n${reply}`
        : `🏋️ *Hey ${name}!* Ask me your fitness question again and I'll give you the full answer! 💪`
      );
      return;
    }

    const reply = await callGemini(
      `You are FitCoach, a friendly personal fitness coach on WhatsApp.\n` +
      `Member: ${name} (${ctx}).\n` +
      `They said: "${text}"\n\n` +
      `Reply casually and warmly in 1-2 lines max. Use their name.\n` +
      `If it's a greeting, greet back and mention what you can help with (fitness/diet/logging).\n` +
      `Keep it short, friendly, and natural — like a coach texting a friend.\n` +
      `Do NOT show a long list of features unless they ask what you can do.`
    );

    await sendMessage(from, reply
      ? reply
      : `Hey ${name}! 👋 All good here. Ask me anything about fitness or diet anytime! 💪`
    );
    return;
  }

  // ── UNRELATED ────────────────────────────────────────────
  await sendMessage(from,
    `🏋️ *Hey ${name}!*\n\n` +
    `I'm a fitness-only coach — I can't help with that topic. 😅\n\n` +
    `But ask me anything about workouts, diet, or nutrition anytime!\n` +
    `Daily fitness poll at *8 PM IST* every evening. 💪`
  );
});

// ─── CRON: 8 PM IST (= 14:30 UTC) ─────────────────────
// timezone option is unreliable on Railway — using hardcoded UTC equivalents
// IST = UTC + 5:30, so 8 PM IST = 14:30 UTC
cron.schedule('30 14 * * *', () => {
  console.log('📢 8 PM IST poll...');
  const msg =
    `🏋️ *DAILY FITNESS CHECK*\n_${getISTDateString()}_\n\n` +
    `Hey team! Log what you did today 👇\n\n` +
    `💪 *strength*  — Weights / gym      (+25 XP)\n` +
    `🏃 *cardio*    — Run / cycle / HIIT  (+25 XP)\n` +
    `🥗 *diet*      — Ate clean & healthy (+20 XP)\n` +
    `🚭 *nosmoke*   — Smoke-free today    (+20 XP)\n` +
    `👣 *steps*     — 8,000+ steps        (+10 XP)\n\n` +
    `_Just reply with the keywords above_\n` +
    `_Example: "strength cardio diet"_\n\n` +
    `⏰ Deadline: *Midnight IST* · Max: *100 XP* 🏆`;
  MEMBERS.forEach(m => sendMessage(m.number, msg));
});

// ─── CRON: 10 PM IST ───────────────────────────────────
// 10 PM IST = 16:30 UTC
cron.schedule('30 16 * * *', async () => {
  console.log('⏰ 10 PM IST reminder...');
  await readTodayFromSheet();
  const missing = MEMBERS.filter(m => !todayCache[m.number]);
  if (!missing.length) { console.log('✅ Everyone logged!'); return; }
  missing.forEach(m => sendMessage(m.number,
    `⏰ *Hey ${m.name}!*\n\nYou haven't logged today yet!\n` +
    `2 hours left — don't break your streak! 🔥\n\n` +
    `💪 strength  🏃 cardio  🥗 diet  🚭 nosmoke  👣 steps`
  ));
});

// ─── CRON: 12 AM IST (= 18:30 UTC) ────────────────────
cron.schedule('30 18 * * *', async () => {
  console.log('🌙 12 AM IST midnight summary...');
  await readTodayFromSheet();

  const allData = MEMBERS.map(m => {
    const log = todayCache[m.number];
    if (log) {
      const done = ['strength','cardio','diet','nosmoke','steps'].filter(k=>log[k]).join(', ');
      return `${m.name}: ${log.xp} XP (did: ${done||'nothing'})`;
    }
    return `${m.name}: did not log today`;
  }).join('\n');

  const summary = await callGeminiDetailed(
    `You are a strict but friendly personal fitness coach texting your client on WhatsApp.\n\n` +
    `Today's data for ${MY_NAME}:\n${allData}\n\n` +
    `Write a personal midnight fitness summary message:\n` +
    `- Start with "🌙 *DAILY REPORT*"\n` +
    `- Show XP earned today out of 100\n` +
    `- Mention specifically what was completed and what was missed\n` +
    `- Give a genuine motivating comment — if 0 XP, be funny but not harsh\n` +
    `- If perfect day (100 XP), celebrate it properly\n` +
    `- End with one actionable goal for tomorrow\n` +
    `- Under 150 words, casual friendly tone, use their name ${MY_NAME}\n` +
    `- Use emojis but don't overdo it`
  );

  const medals = ['🥇','🥈','🥉','4️⃣','5️⃣'];
  const fallback =
    `🌙 *DAILY REPORT*\n\n` +
    MEMBERS.map(m=>({...m,xp:todayCache[m.number]?.xp||0}))
      .sort((a,b)=>b.xp-a.xp)
      .map((m,i)=>`${medals[i]} *${m.name}* — ${m.xp} XP${m.xp===0?' ⚠️':''}`)
      .join('\n') +
    `\n\n💪 Show up stronger tomorrow, team!`;

  MEMBERS.forEach(m => sendMessage(m.number, summary || fallback));

  todayCache = {};
  console.log('🔄 Cache reset');
});

// ─── CRON: Every 14 days — Sprint Winner (12:05 AM IST = 18:35 UTC) ──
cron.schedule('35 18 */14 * *', async () => {
  console.log('🏆 Sprint winner calculation...');
  const results = await getSprintData();
  if (!results.length) return;

  const medals   = ['🥇','🥈','🥉','4️⃣','5️⃣'];
  const rankList = results.map((r,i)=>
    `${medals[i]} *${r.name}* — ${r.totalXP} XP (${r.daysLogged}/14 days)`
  ).join('\n');

  const sprintResult = results[0]; // solo — only one person
  const announcement = await callGemini(
    `You are a personal fitness coach giving a 14-day sprint review to your client.\n\n` +
    `Client: ${MY_NAME}\n` +
    `Sprint result: ${sprintResult.totalXP} XP earned over ${sprintResult.daysLogged} days out of 14\n\n` +
    `Write a personal sprint summary message:\n` +
    `- Start with "🏆 *14-DAY SPRINT COMPLETE!*"\n` +
    `- Celebrate their total XP and days logged\n` +
    `- Give honest feedback: what was strong, what to improve\n` +
    `- Set a challenge goal for the next sprint\n` +
    `- Under 150 words, motivating and personal, use their name\n` +
    `- Use emojis`
  ) || (
    `🏆 *14-DAY SPRINT COMPLETE!*\n\n${MY_NAME}, you earned *${sprintResult.totalXP} XP* over ${sprintResult.daysLogged}/14 days! 🎉\n\nNew sprint starts tomorrow — let's beat this score! 💪`
  );

  MEMBERS.forEach(m => sendMessage(m.number, announcement));
});

// ─── Start ──────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
  console.log(`
🚀 FitQuest Bot running on port ${PORT}
⏰ IST Schedule: Poll 8PM · Reminder 10PM · Personal Report 12AM · Sprint every 14 days
👥 Members: ${MEMBERS.map(m=>m.name).join(', ')}
🤖 AI: Gemini 2.5 Flash (free)
📊 Database: Google Sheets (persistent memory)
🎯 Mode: Personal (solo)
  `);
  await readTodayFromSheet();
});