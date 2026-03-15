require('dotenv').config();
const express = require('express');
const cron    = require('node-cron');
const axios   = require('axios');

const app = express();
app.use(express.json());

// ─── Root & Health ────────────────────────────────────
app.get('/',       (req, res) => res.send('🚀 FitQuest Bot is running!'));
app.get('/health', (req, res) => res.json({ status: 'ok', bot: 'FitQuest', time: new Date() }));

// ─── Config ───────────────────────────────────────────
const TOKEN        = process.env.META_TOKEN;
const PHONE_ID     = process.env.META_PHONE_ID;
const VERIFY       = process.env.VERIFY_TOKEN;
const GEMINI_KEY   = process.env.GEMINI_API_KEY;
const GEMINI_URL   = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_KEY}`;

// ─── Members — replace with real names & numbers ──────
// Number format: country code + number, NO + sign
// Example India: 919812345678
const MEMBERS = [
  { name: 'Yash',  number: '919XXXXXXXXX' },
  { name: 'Pratik', number: '919900782253' },
  { name: 'Pramay', number: '919ZZZZZZZZZ' },
  { name: 'Murli',  number: '919AAAAAAAAA' },
  { name: 'Saurav', number: '919BBBBBBBBB' },
];

// ─── In-memory store ──────────────────────────────────
// { "919XXXXXXXXX": { name, activities, xp, loggedAt } }
const todayLogs = {};

// ─── Utility: Get current IST hour (0-23) ─────────────
function getISTHour() {
  // IST = UTC + 5:30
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

// ─── Utility: Is it the logging window? (8 PM – 11:59 PM IST) ──
function isLoggingWindow() {
  const h = getISTHour();
  return h >= 20 && h <= 23;
}

// ─── Helper: Send WhatsApp Message ───────────────────
async function sendMessage(to, text) {
  try {
    await axios.post(
      `https://graph.facebook.com/v19.0/${PHONE_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: text }
      },
      {
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          'Content-Type': 'application/json'
        }
      }
    );
    console.log(`✅ Sent to ${to}`);
  } catch (err) {
    console.error(`❌ Send failed to ${to}:`, err.response?.data || err.message);
  }
}

// ─── Helper: Call Gemini API ──────────────────────────
async function callGemini(prompt) {
  try {
    const res = await axios.post(GEMINI_URL, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 500, temperature: 0.8 }
    });
    return res.data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
  } catch (err) {
    console.error('❌ Gemini error:', err.response?.data || err.message);
    return null;
  }
}

// ─── Helper: Parse activities from message text ───────
function parseActivities(text) {
  const t = text.toLowerCase();
  const activities = {
    strength: t.includes('strength') || t.includes('weights') || t.includes('gym')    || t.includes('💪'),
    cardio:   t.includes('cardio')   || t.includes('run')     || t.includes('running') || t.includes('🏃'),
    diet:     t.includes('diet')     || t.includes('ate well')|| t.includes('clean food') || t.includes('🥗'),
    nosmoke:  t.includes('smoke')    || t.includes('nosmoke') || t.includes('no smoke')|| t.includes('🚭'),
    steps:    t.includes('steps')    || t.includes('walk')    || t.includes('walked')  || t.includes('👣'),
  };
  const xp = (activities.strength ? 25 : 0)
           + (activities.cardio   ? 25 : 0)
           + (activities.diet     ? 20 : 0)
           + (activities.nosmoke  ? 20 : 0)
           + (activities.steps    ? 10 : 0);
  return { activities, xp };
}

// ─── Helper: Is this a fitness-related question? ──────
function isFitnessQuestion(text) {
  const keywords = [
    'workout', 'exercise', 'diet', 'nutrition', 'protein', 'calories', 'calorie',
    'muscle', 'fat', 'weight', 'cardio', 'strength', 'gym', 'run', 'walk', 'steps',
    'food', 'meal', 'sleep', 'recovery', 'stretch', 'yoga', 'plank', 'push', 'pull',
    'squat', 'bench', 'deadlift', 'creatine', 'supplement', 'water', 'hydration',
    'rest day', 'overtraining', 'injury', 'pain', 'sore', 'gains', 'bulk', 'cut',
    'bmi', 'body fat', 'health', 'healthy', 'fitness', 'fit', 'coach', 'tip', 'advice',
    'how to', 'what should', 'should i', 'how many', 'how much', 'best way', 'help me'
  ];
  const t = text.toLowerCase();
  return keywords.some(k => t.includes(k));
}

// ─── Helper: Build activity confirmation message ──────
function buildConfirmationMsg(name, activities, xp) {
  const actLabels = {
    strength: '💪 Strength Training',
    cardio:   '🏃 Cardio',
    diet:     '🥗 Healthy Diet',
    nosmoke:  '🚭 No Smoking',
    steps:    '👣 Steps (8k+)'
  };
  const done = Object.entries(activities)
    .filter(([, v]) => v)
    .map(([k]) => actLabels[k])
    .join('\n  ');

  const missed = Object.entries(activities)
    .filter(([, v]) => !v)
    .map(([k]) => actLabels[k])
    .join('\n  ');

  let motiveLine = '';
  if (xp === 100) motiveLine = '🏆 PERFECT DAY! Absolute beast mode, legend!';
  else if (xp >= 70) motiveLine = '💪 Great effort today! Almost there tomorrow!';
  else if (xp >= 45) motiveLine = '👍 Good start. Push a little harder tomorrow!';
  else motiveLine = '⚡ Every point counts. Show up stronger tomorrow!';

  return (
    `✅ *${name}, you're logged for today!*\n\n` +
    `*Completed:*\n  ${done}\n\n` +
    `${missed ? `*Missed:*\n  ${missed}\n\n` : ''}` +
    `*XP Earned: ${xp}/100* 🔥\n\n` +
    `${motiveLine}`
  );
}

// ─── WEBHOOK: Meta verification ──────────────────────
app.get('/webhook', (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (mode === 'subscribe' && token === VERIFY) {
    console.log('✅ Webhook verified!');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

// ─── WEBHOOK: Receive messages ────────────────────────
app.post('/webhook', async (req, res) => {
  res.sendStatus(200); // Always respond immediately to Meta

  const body    = req.body;
  if (body.object !== 'whatsapp_business_account') return;

  const entry   = body.entry?.[0]?.changes?.[0]?.value;
  const message = entry?.messages?.[0];
  if (!message || message.type !== 'text') return;

  const from = message.from;
  const text = message.text.body.trim();
  console.log(`📩 From ${from}: ${text}`);

  // Find member by number
  const member = MEMBERS.find(m => m.number === from);
  const name   = member ? member.name : 'Friend';

  const hour = getISTHour();

  // ── CASE 1: It's 8 PM–midnight — accept activity logs ──
  if (isLoggingWindow()) {
    const { activities, xp } = parseActivities(text);

    if (xp > 0) {
      // Already logged today?
      if (todayLogs[from]) {
        // Update their log (they might be adding more activities)
        const existing = todayLogs[from];
        const merged = {
          strength: existing.activities.strength || activities.strength,
          cardio:   existing.activities.cardio   || activities.cardio,
          diet:     existing.activities.diet     || activities.diet,
          nosmoke:  existing.activities.nosmoke  || activities.nosmoke,
          steps:    existing.activities.steps    || activities.steps,
        };
        const newXP = (merged.strength ? 25:0)+(merged.cardio ? 25:0)
                    +(merged.diet ? 20:0)+(merged.nosmoke ? 20:0)+(merged.steps ? 10:0);
        todayLogs[from] = { name, activities: merged, xp: newXP };
        await sendMessage(from, buildConfirmationMsg(name, merged, newXP));
      } else {
        todayLogs[from] = { name, activities, xp };
        await sendMessage(from, buildConfirmationMsg(name, activities, xp));
      }
      return;
    }

    // In logging window but didn't mention activities — maybe a fitness question
    if (isFitnessQuestion(text)) {
      const reply = await callGemini(
        `You are FitCoach, a strict but friendly fitness coach for an Indian friend group.\n` +
        `Member name: ${name}\n` +
        `Their question: "${text}"\n\n` +
        `Answer their fitness/diet question helpfully in 3-5 lines max. Use simple language. ` +
        `End with a gentle reminder that they can still log today's activities before midnight. ` +
        `Do NOT answer anything unrelated to fitness, exercise or diet.`
      );
      if (reply) {
        await sendMessage(from, `🏋️ *FitCoach for ${name}:*\n\n${reply}`);
      } else {
        await sendMessage(from,
          `🏋️ *Hey ${name}!*\n\nI can help with fitness and diet questions.\n\n` +
          `Also, don't forget to log today's activities before midnight!\n\n` +
          `Reply with: *strength / cardio / diet / nosmoke / steps*`
        );
      }
      return;
    }

    // In logging window, unrelated message — prompt to log
    await sendMessage(from,
      `👋 *Hey ${name}!*\n\n` +
      `It's time to log today's activities! 💪\n\n` +
      `Reply with what you completed:\n\n` +
      `💪 *strength*  — +25 XP\n` +
      `🏃 *cardio*    — +25 XP\n` +
      `🥗 *diet*      — +20 XP\n` +
      `🚭 *nosmoke*   — +20 XP\n` +
      `👣 *steps*     — +10 XP\n\n` +
      `_Example: "strength cardio diet"_\n` +
      `Max today: *100 XP* 🏆`
    );
    return;
  }

  // ── CASE 2: Outside logging window ──────────────────
  // Check if it's a fitness question — answer as coach
  if (isFitnessQuestion(text)) {
    const reply = await callGemini(
      `You are FitCoach, a strict but friendly fitness coach for an Indian friend group on WhatsApp.\n` +
      `Member name: ${name}\n` +
      `Their message: "${text}"\n\n` +
      `Rules:\n` +
      `- Answer ONLY if the question is about fitness, exercise, diet, nutrition or health\n` +
      `- Keep answer under 5 lines, clear and practical\n` +
      `- Use simple language, add 1-2 relevant emojis\n` +
      `- Address them by name (${name})\n` +
      `- If it's not fitness/diet related, respond ONLY with: "NOT_FITNESS"\n` +
      `- Never discuss topics outside health, fitness and diet`
    );

    if (reply && !reply.includes('NOT_FITNESS')) {
      await sendMessage(from, `🏋️ *FitCoach:*\n\n${reply}`);
    } else {
      await sendMessage(from,
        `🏋️ *Hey ${name}!*\n\n` +
        `I'm your FitCoach — I only answer fitness, exercise and diet questions. 💪\n\n` +
        `The daily activity poll goes out at *8 PM IST* every evening.\n` +
        `Feel free to ask me anything about workouts or nutrition!`
      );
    }
    return;
  }

  // ── CASE 3: Completely unrelated message ─────────────
  await sendMessage(from,
    `🏋️ *Hey ${name}!*\n\n` +
    `I'm your FitCoach — I can help with:\n\n` +
    `• 💪 Workout tips & routines\n` +
    `• 🥗 Diet and nutrition advice\n` +
    `• 🏃 Cardio and training guidance\n\n` +
    `The daily fitness check-in poll goes out at *8 PM IST* every evening.\n\n` +
    `_Ask me anything about fitness or diet!_`
  );
});

// ─── CRON: 8 PM IST — Daily poll ──────────────────────
// IST = UTC+5:30, so 8 PM IST = 14:30 UTC
cron.schedule('30 14 * * *', () => {
  console.log('📢 Sending 8 PM IST daily poll...');
  const today = getISTDateString();

  const pollMsg =
    `🏋️ *DAILY FITNESS CHECK*\n` +
    `_${today}_\n\n` +
    `Hey team! Time to log what you did today 👇\n\n` +
    `Reply with your activities:\n\n` +
    `💪 *strength*  — Weight training / gym\n` +
    `🏃 *cardio*    — Running / cycling / HIIT\n` +
    `🥗 *diet*      — Ate clean & healthy\n` +
    `🚭 *nosmoke*   — Smoke-free today\n` +
    `👣 *steps*     — 8,000+ steps\n\n` +
    `_Just reply with the words above_\n` +
    `_Example: "strength cardio diet"_\n\n` +
    `💯 Max: *100 XP* · Deadline: *Midnight IST* 🏆`;

  MEMBERS.forEach(m => sendMessage(m.number, pollMsg));
}, { timezone: 'Asia/Kolkata' });

// ─── CRON: 10 PM IST — Reminder for non-loggers ───────
// 10 PM IST = 16:30 UTC
cron.schedule('30 16 * * *', () => {
  const loggedNumbers = Object.keys(todayLogs);
  const missing = MEMBERS.filter(m => !loggedNumbers.includes(m.number));

  if (missing.length === 0) {
    console.log('✅ Everyone logged by 10 PM!');
    return;
  }

  console.log(`⏰ Reminding ${missing.length} members...`);
  missing.forEach(m => {
    sendMessage(m.number,
      `⏰ *Hey ${m.name}!*\n\n` +
      `You haven't logged today's activities yet!\n` +
      `2 hours left before midnight — don't break your streak! 🔥\n\n` +
      `Quick reply with what you did:\n` +
      `💪 strength  🏃 cardio  🥗 diet  🚭 nosmoke  👣 steps\n\n` +
      `_Every XP point counts in the sprint!_ 💪`
    );
  });
}, { timezone: 'Asia/Kolkata' });

// ─── CRON: 12 AM IST — AI Midnight Summary ────────────
// 12 AM IST = 18:30 UTC (previous day)
cron.schedule('30 18 * * *', async () => {
  console.log('🌙 Generating midnight summary...');

  const allData = MEMBERS.map(m => {
    const log = todayLogs[m.number];
    if (log) {
      const done = Object.entries(log.activities)
        .filter(([, v]) => v).map(([k]) => k).join(', ');
      return `${m.name}: ${log.xp} XP (completed: ${done || 'nothing'})`;
    }
    return `${m.name}: did not log today`;
  }).join('\n');

  console.log('📊 Today\'s data:\n', allData);

  const prompt =
    `You are a strict but funny fitness coach in an Indian friend group WhatsApp chat.\n\n` +
    `Today's fitness data:\n${allData}\n\n` +
    `Write a midnight WhatsApp summary message following these rules EXACTLY:\n` +
    `- Start with "🌙 *DAILY REPORT*"\n` +
    `- List each person with their XP and a rank emoji (🥇🥈🥉 for top 3)\n` +
    `- Give each person ONE short funny but motivating comment (use their name)\n` +
    `- Gently roast anyone who didn't log — be funny, not harsh\n` +
    `- Crown the day's top scorer\n` +
    `- End with ONE motivating line for tomorrow\n` +
    `- Keep it under 200 words total\n` +
    `- Use emojis generously\n` +
    `- Write like a coach texting friends in a group, casual Indian tone`;

  const summary = await callGemini(prompt);

  if (summary) {
    console.log('🤖 AI Summary generated');
    MEMBERS.forEach(m => sendMessage(m.number, summary));
  } else {
    // Fallback: plain summary if Gemini fails
    const sorted = MEMBERS
      .map(m => ({ ...m, xp: todayLogs[m.number]?.xp || 0 }))
      .sort((a, b) => b.xp - a.xp);

    const fallback =
      `🌙 *DAILY REPORT*\n\n` +
      sorted.map((m, i) => {
        const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '▪️';
        return `${medal} *${m.name}* — ${m.xp} XP${m.xp === 0 ? ' ⚠️ (no update)' : ''}`;
      }).join('\n') +
      `\n\n💪 Show up stronger tomorrow, team!`;

    MEMBERS.forEach(m => sendMessage(m.number, fallback));
  }

  // Reset logs for new day
  Object.keys(todayLogs).forEach(k => delete todayLogs[k]);
  console.log('🔄 Logs reset for new day');
}, { timezone: 'Asia/Kolkata' });

// ─── Start ────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`
🚀 FitQuest Bot running on port ${PORT}
⏰ Timezone: IST (Asia/Kolkata)
📅 Schedule:
   • 8:00 PM IST  → Daily poll sent to all members
   • 10:00 PM IST → Reminder to non-loggers
   • 12:00 AM IST → AI midnight summary + reset
👥 Members: ${MEMBERS.map(m => m.name).join(', ')}
🤖 AI: Google Gemini 2.0 Flash (free)
  `);
});