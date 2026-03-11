require('dotenv').config();
const express = require('express');
const cron = require('node-cron');
const axios = require('axios');
const Anthropic = require('@anthropic-ai/sdk');

const app = express();
app.use(express.json());

// ─── Root Route (for browser / ngrok test) ───────────
app.get("/", (req, res) => {
  res.send("🚀 FitQuest WhatsApp Bot is running!");
});

// ─── Health Check (useful for monitoring) ───────────
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    bot: "FitQuest",
    time: new Date()
  });
});

// ─── Setup ───────────────────────────────────────────
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const TOKEN    = process.env.META_TOKEN;
const PHONE_ID = process.env.META_PHONE_ID;
const VERIFY   = process.env.VERIFY_TOKEN;

// Store today's logs in memory
// Format: { "919XXXXXXXXX": { name, xp, activities } }
const todayLogs = {};

// Your group members — add real names and numbers
const MEMBERS = [
  { name: "Akash",  number: "919XXXXXXXXX" },
  { name: "Pratik", number: "919YYYYYYYYY" },
  { name: "Vishal", number: "919ZZZZZZZZZ" },
  { name: "Rohit",  number: "919AAAAAAAAA" },
  { name: "Sameer", number: "919BBBBBBBBB" },
];

// ─── Helper: Send WhatsApp Message ───────────────────
async function sendMessage(to, text) {
  try {
    await axios.post(
      `https://graph.facebook.com/v19.0/${PHONE_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to: to,
        type: 'text',
        text: { body: text }
      },
      {
        headers: {
          'Authorization': `Bearer ${TOKEN}`,
          'Content-Type': 'application/json'
        }
      }
    );
    console.log(`✅ Message sent to ${to}`);
  } catch (err) {
    console.error(`❌ Failed to send to ${to}:`, err.response?.data || err.message);
  }
}

// ─── Helper: Calculate XP from message text ──────────
function parseActivities(text) {
  const t = text.toLowerCase();
  const activities = {
    strength: t.includes('strength') || t.includes('💪'),
    cardio:   t.includes('cardio')   || t.includes('🏃'),
    diet:     t.includes('diet')     || t.includes('🥗'),
    nosmoke:  t.includes('smoke')    || t.includes('🚭'),
    steps:    t.includes('steps')    || t.includes('👣'),
  };
  const xp = (activities.strength ? 25 : 0)
           + (activities.cardio   ? 25 : 0)
           + (activities.diet     ? 20 : 0)
           + (activities.nosmoke  ? 20 : 0)
           + (activities.steps    ? 10 : 0);
  return { activities, xp };
}

// ─── WEBHOOK: Meta verifies your server ──────────────
// Meta calls this once to confirm your server is real
app.get('/webhook', (req, res) => {
  const mode      = req.query['hub.mode'];
  const token     = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY) {
    console.log('✅ Webhook verified by Meta!');
    res.status(200).send(challenge);
  } else {
    console.log('❌ Webhook verification failed');
    res.sendStatus(403);
  }
});

// ─── WEBHOOK: Receive incoming messages ──────────────
// Meta calls this every time someone sends your bot a message
app.post('/webhook', (req, res) => {
  const body = req.body;

  if (body.object === 'whatsapp_business_account') {
    const entry   = body.entry?.[0]?.changes?.[0]?.value;
    const message = entry?.messages?.[0];

    if (message && message.type === 'text') {
      const from = message.from;          // sender's number e.g. "919XXXXXXXXX"
      const text = message.text.body;

      console.log(`📩 Message from ${from}: ${text}`);

      // Find who this is
      const member = MEMBERS.find(m => m.number === from);
      const name   = member ? member.name : from;

      // Parse their activities
      const { activities, xp } = parseActivities(text);

      if (xp > 0) {
        // Save their log
        todayLogs[from] = { name, activities, xp };

        // Send confirmation back to them
        const actList = Object.entries(activities)
          .filter(([k, v]) => v)
          .map(([k]) => ({
            strength: '💪 Strength',
            cardio:   '🏃 Cardio',
            diet:     '🥗 Diet',
            nosmoke:  '🚭 No Smoking',
            steps:    '👣 Steps'
          }[k]))
          .join(', ');

        sendMessage(from,
          `✅ *${name}, you're logged!*\n\n` +
          `Activities: ${actList}\n` +
          `XP Earned: *${xp} XP* 🔥\n\n` +
          `${xp === 100 ? '🏆 PERFECT DAY! Absolute beast mode!' : xp >= 70 ? '💪 Great effort today!' : 'Every point counts. Show up tomorrow too!'}`
        );
      } else {
        // They sent something but didn't list activities
        sendMessage(from,
          `👋 Hey ${name}! Reply with your activities:\n\n` +
          `💪 *strength*\n🏃 *cardio*\n🥗 *diet*\n🚭 *nosmoke*\n👣 *steps*\n\n` +
          `Example: _"strength cardio diet"_`
        );
      }
    }
  }

  res.sendStatus(200); // Always respond 200 to Meta
});

// ─── CRON: 8 PM — Send daily poll to ALL members ─────
cron.schedule('0 20 * * *', () => {
  console.log('📢 Sending 8 PM daily poll...');
  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long'
  });

  const pollMsg =
    `🏋️ *DAILY FITNESS CHECK*\n` +
    `_${today}_\n\n` +
    `Reply with what you did today:\n\n` +
    `💪 strength  (+25 XP)\n` +
    `🏃 cardio    (+25 XP)\n` +
    `🥗 diet      (+20 XP)\n` +
    `🚭 nosmoke   (+20 XP)\n` +
    `👣 steps     (+10 XP)\n\n` +
    `_Example reply: "strength cardio diet"_\n` +
    `Max: 100 XP 🏆`;

  // Send to every member individually
  MEMBERS.forEach(m => sendMessage(m.number, pollMsg));
});

// ─── CRON: 10 PM — Reminder for missing members ──────
cron.schedule('0 22 * * *', () => {
  const loggedNumbers = Object.keys(todayLogs);
  const missing = MEMBERS.filter(m => !loggedNumbers.includes(m.number));

  if (missing.length > 0) {
    console.log(`⏰ Reminding ${missing.length} missing members...`);
    missing.forEach(m => {
      sendMessage(m.number,
        `⏰ *Hey ${m.name}!*\n\n` +
        `You haven't logged today yet.\n` +
        `2 hours left — don't break your streak!\n\n` +
        `Reply with: strength / cardio / diet / nosmoke / steps`
      );
    });
  }
});

// ─── CRON: 12 AM — AI Midnight Summary ───────────────
cron.schedule('0 0 * * *', async () => {
  console.log('🌙 Generating midnight AI summary...');

  // Build a clean summary for Claude
  const allData = MEMBERS.map(m => {
    const log = todayLogs[m.number];
    if (log) {
      const done = Object.entries(log.activities)
        .filter(([k,v]) => v).map(([k]) => k).join(', ');
      return `${m.name}: ${log.xp} XP (did: ${done || 'nothing'})`;
    } else {
      return `${m.name}: did not log today`;
    }
  }).join('\n');

  try {
    const res = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 600,
      messages: [{
        role: 'user',
        content:
          `You are a strict but funny fitness coach in an Indian friend group WhatsApp chat.\n\n` +
          `Today's fitness data:\n${allData}\n\n` +
          `Write a midnight WhatsApp summary message:\n` +
          `- Start with "🌙 DAILY REPORT"\n` +
          `- List each person with their XP and a rank emoji\n` +
          `- Give each person a funny but motivating 1-line comment\n` +
          `- Roast anyone who didn't log (be funny, not mean)\n` +
          `- Crown the top scorer\n` +
          `- End with a motivating line for tomorrow\n` +
          `- Under 250 words, use emojis liberally\n` +
          `- Write like a coach texting in a group, not formal`
      }]
    });

    const summary = res.content[0].text;
    console.log('🤖 AI Summary:', summary);

    // Send to all members
    MEMBERS.forEach(m => sendMessage(m.number, summary));

  } catch (err) {
    console.error('❌ Claude API error:', err.message);
  }

  // Reset today's logs for tomorrow
  Object.keys(todayLogs).forEach(k => delete todayLogs[k]);
  console.log('🔄 Daily logs reset for new day');
});

// ─── Start Server ─────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`
🚀 FitQuest Bot is running!
📡 Webhook: http://localhost:${PORT}/webhook
⏰ Schedule: Poll at 8PM, Reminder 10PM, Report at 12AM
👥 Members: ${MEMBERS.map(m => m.name).join(', ')}
  `);
});