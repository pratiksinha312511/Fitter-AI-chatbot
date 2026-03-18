# 🏋️ FitQuest WhatsApp Bot

> **Your personal AI fitness coach that lives inside WhatsApp.**  
> Tracks workouts, answers nutrition questions, and sends an AI-generated report every night at midnight.

![Node.js](https://img.shields.io/badge/Node.js-18+-339933?style=flat-square&logo=node.js&logoColor=white)
![Meta API](https://img.shields.io/badge/Meta%20Cloud%20API-free-0866FF?style=flat-square&logo=whatsapp&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini%202.5%20Flash-free-4285F4?style=flat-square&logo=google&logoColor=white)
![Railway](https://img.shields.io/badge/Deployed%20on-Railway-0B0D0E?style=flat-square&logo=railway&logoColor=white)

---

## 📋 Table of Contents

- [What It Does](#-what-it-does)
- [Daily Flow](#-daily-flow)
- [XP System](#-xp-system)
- [How to Log Activities](#-how-to-log-activities)
- [Smart AI Replies](#-smart-ai-replies)
- [Architecture](#-architecture)
- [Setup Guide](#-setup-guide)
- [Environment Variables](#-environment-variables)
- [Google Sheets Structure](#-google-sheets-structure)
- [Cost Breakdown](#-cost-breakdown)
- [Troubleshooting](#-troubleshooting)

---

## 🤖 What It Does

- **Sends a daily poll at 8 PM IST** asking what activities you completed
- **Records your XP to Google Sheets** — data is permanent, survives server restarts
- **Answers any fitness or diet question** using Gemini AI
- **Sends a personal midnight report** at 12 AM with XP, feedback, and a goal for tomorrow
- **Sends a 14-day sprint review** every 2 weeks with honest performance feedback
- **Runs 24/7 on Railway** — no laptop needed after deployment

---

## ⏰ Daily Flow

```
8:00 PM  →  Daily poll sent to you
8PM–12AM →  Logging window open (reply anytime)
10:00 PM →  Reminder sent if you haven't logged yet
12:00 AM →  AI midnight report generated and sent
Every 14 days → Sprint review with total XP and goals
Anytime  →  Ask any fitness/diet question
```

---

## 🏆 XP System

Every day you can earn up to **100 XP**:

| Activity | Keywords to send | XP |
|---|---|---|
| 💪 Strength Training | `strength`, `weights`, `gym` | +25 XP |
| 🏃 Cardio | `cardio`, `run`, `running` | +25 XP |
| 🥗 Healthy Diet | `diet`, `ate well`, `ate clean` | +20 XP |
| 🚭 No Smoking | `nosmoke`, `smoke`, `no smoke` | +20 XP |
| 👣 8,000+ Steps | `steps`, `walk`, `walked` | +10 XP |
| 🏆 **Perfect Day** | All 5 activities | **100 XP** |

---

## 💬 How to Log Activities

Send a WhatsApp message to the bot number between **8 PM and midnight IST**:

```
You:  strength cardio diet
Bot:  ✅ You're logged for today!
      Completed: 💪 Strength Training, 🏃 Cardio, 🥗 Healthy Diet
      Missed:    🚭 No Smoking, 👣 Steps
      XP Earned: 70/100 🔥
```

**Forgot something? Send another message** — the bot merges it, never overwrites:

```
You:  nosmoke steps
Bot:  ✅ Updated! 100/100 XP 🏆 PERFECT DAY!
```

---

## 🧠 Smart AI Replies

Every message is classified by Gemini into one of 7 intents before the bot responds:

| Intent | Example message | What happens |
|---|---|---|
| `LOG` | "strength cardio" | Records XP to Google Sheets |
| `STATUS` | "have I logged today?" | Shows your exact XP from Sheets |
| `LEADERBOARD` | "show my stats" | Shows today's personal stats |
| `FITNESS_Q` | "how much protein should I eat?" | Full detailed AI coaching answer |
| `CAPABILITIES` | "what can you do?" | Shows full feature list |
| `CASUAL` | "thanks", "ok", "now what" | Short friendly reply |
| `UNRELATED` | "what's the weather?" | Politely redirects to fitness |

> **Answers never cut off** — fitness questions use `callGeminiDetailed()` with 1,500 tokens so full workout plans are always complete.

---

## 🏗️ Architecture

```
Your WhatsApp
     ↓  send message
Meta Cloud API
     ↓  webhook POST to your server
Railway Server (index.js)
     ↓  classify intent via Gemini
Google Gemini 2.5 Flash  ←→  returns label + coaching answer
     ↓  read / write log data
Google Sheets (DailyLog tab)
     ↓  reply via Meta API
Your WhatsApp
```

**Cron jobs (all times UTC = IST−5:30):**

```
30 14 * * *    →  8:00 PM IST  — daily poll
30 16 * * *    →  10:00 PM IST — reminder
30 18 * * *    →  12:00 AM IST — midnight report + cache reset
35 18 */14 * * →  12:05 AM IST — sprint review every 14 days
```

> ⚠️ **Important:** The `{ timezone }` option in node-cron is unreliable on Railway. All times are hardcoded as UTC equivalents.

---

## 🚀 Setup Guide

### Prerequisites

- Node.js v18+
- Google account
- Meta/Facebook developer account
- Railway.app account (sign up with GitHub)
- A phone number **not already on WhatsApp** (for the bot)

---

### Step 1 — Clone and Install

```bash
git clone https://github.com/yourname/fitquest-bot.git
cd fitquest-bot
npm install
```

---

### Step 2 — Meta Cloud API

1. Go to [developers.facebook.com](https://developers.facebook.com) → **Create App** → *"Connect with customers through WhatsApp"*
2. In App Dashboard → **WhatsApp → API Setup** → note your **Phone Number ID**
3. Go to [business.facebook.com](https://business.facebook.com) → **Settings → Users → System Users → Add**
4. Name: `fitquest-admin`, Role: Admin → **Generate Token**
5. Select your app → enable `whatsapp_business_messaging` + `whatsapp_business_management`
6. **Copy the token immediately** — it's shown only once
7. Back in API Setup → **"To" section → Manage phone number list** → add your number → verify OTP

---

### Step 3 — Google Sheets Database

1. Go to [sheets.google.com](https://sheets.google.com) → Create new sheet → name it **FitQuest**
2. Rename the first tab to: **`DailyLog`** *(exact name, case sensitive)*
3. Add these headers in **Row 1**:

```
A: Date   B: Number   C: Name   D: Strength   E: Cardio
F: Diet   G: NoSmoke  H: Steps  I: XP
```

4. Copy the **Sheet ID** from the URL (long string between `/d/` and `/edit`)

---

### Step 4 — Google Service Account

1. Go to [console.cloud.google.com](https://console.cloud.google.com) → **New project**
2. Search for **Google Sheets API** → Enable it
3. **APIs & Services → Credentials → Create Credentials → Service Account**
4. Name: `fitquest-bot` → Create → **Keys tab → Add Key → JSON** → download file
5. Open your Google Sheet → **Share** → paste the `client_email` from the JSON → **Editor** access

---

### Step 5 — Gemini API Key

1. Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
2. Click **Create API key** → **"Create API key in new project"** *(important — new project avoids quota issues)*
3. Copy the key (starts with `AIzaSy...`)

Test it works:
```bash
node -e "
require('dotenv').config();
const axios = require('axios');
axios.post('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + process.env.GEMINI_API_KEY, {
  contents: [{ parts: [{ text: 'Say hello' }] }]
}).then(r => console.log('✅', r.data.candidates[0].content.parts[0].text))
  .catch(e => console.error('❌', e.response?.data?.error?.message));
"
```

---

### Step 6 — Configure .env

Create a `.env` file in your project root:

```env
META_TOKEN=EAAxxxxxxxxxxxxxxx
META_PHONE_ID=12345678901234
VERIFY_TOKEN=fitquest_secret_2024
GEMINI_API_KEY=AIzaSyXXXXXXXXXXXXXXX
GOOGLE_SHEET_ID=1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms
GOOGLE_SERVICE_ACCOUNT_JSON={"type":"service_account","project_id":"...entire JSON on one line..."}
PORT=3000
```

> ⚠️ **Never commit `.env` to GitHub.** The `.gitignore` already excludes it. Paste the entire service account JSON as a single line — no line breaks inside.

---

### Step 7 — Update Your Details in index.js

Open `index.js` and update the MEMBERS array at the top:

```javascript
const MEMBERS = [
  { name: 'YourName', number: '919800123456' },
  // Format: 91 + your 10-digit mobile number, no + sign
  // Example: +91 98001 23456 → 919800123456
];
```

---

### Step 8 — Test Locally

```bash
# Terminal 1 — run the bot
node index.js

# Terminal 2 — expose to internet
npx ngrok http 3000
```

Copy the ngrok HTTPS URL (e.g. `https://abc123.ngrok-free.app`).

Go to **Meta App Dashboard → WhatsApp → Configuration → Edit Webhook:**
- Callback URL: `https://abc123.ngrok-free.app/webhook`
- Verify Token: `fitquest_secret_2024`
- Click **Verify and Save** → Subscribe to `messages`

Send a WhatsApp to your test number `15551574673` — you should get a reply instantly.

---

### Step 9 — Deploy to Railway

```bash
# Push to GitHub
git add .
git commit -m "FitQuest bot initial deploy"
git push

# On railway.app:
# New Project → Deploy from GitHub repo → select your repo
# Add all .env variables in the Variables tab
# Railway gives you a permanent URL like:
# https://fitquest-bot-production.up.railway.app
```

Replace the ngrok URL in Meta webhook settings with your Railway URL. **The bot now runs 24/7.**

---

## 🔑 Environment Variables

| Variable | Where to get it |
|---|---|
| `META_TOKEN` | Meta App → System Users → Generate Token |
| `META_PHONE_ID` | Meta App → WhatsApp → API Setup → Phone Number ID |
| `VERIFY_TOKEN` | Any string you choose — must match Meta webhook settings |
| `GEMINI_API_KEY` | aistudio.google.com/apikey → Create in new project |
| `GOOGLE_SHEET_ID` | Sheet URL — string between `/d/` and `/edit` |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Downloaded JSON file from Google Cloud → paste as one line |
| `PORT` | Set to `3000` (Railway overrides automatically) |

---

## 📊 Google Sheets Structure

Each row in the `DailyLog` tab = one day of activity:

| Column | Header | Example |
|---|---|---|
| A | Date | `2024-03-17` |
| B | Number | `919800123456` |
| C | Name | `Pratik` |
| D | Strength | `TRUE` |
| E | Cardio | `FALSE` |
| F | Diet | `TRUE` |
| G | NoSmoke | `TRUE` |
| H | Steps | `FALSE` |
| I | XP | `65` |

The bot reads Sheets on startup and caches data for 60 seconds. Writes go to Sheets immediately and also update the cache — so the next reply is instant.

---

## 💰 Cost Breakdown

| Service | Cost | Notes |
|---|---|---|
| Meta WhatsApp API | **Free** | User-initiated chats within 24h are free |
| Google Gemini AI | **Free** | 1,500 requests/day on free tier |
| Google Sheets API | **Free** | Completely free |
| Railway Hosting | **~$5/month** | ≈ ₹420/month · Free trial available |
| **Total** | **~$5/month** | Only Railway costs money |

---

## 🔧 Troubleshooting

**Bot not responding to messages**
- Your number must be in Meta's approved test recipients list
- Go to API Setup → "To" → Manage phone number list → add and verify your number via OTP
- Check Railway deploy logs for any startup errors

**Bot calls me "Friend" instead of my name**
- Your number isn't in the `MEMBERS` array
- Format must be: `91` + 10 digits, no `+` sign, no spaces
- Example: `+91 98001 23456` → `919800123456`

**Google Sheets not saving data**
- Tab must be named exactly `DailyLog` — case sensitive
- Service account email must have **Editor** access on the sheet
- `GOOGLE_SERVICE_ACCOUNT_JSON` must be valid JSON on **one single line** in `.env`
- Check Railway logs for `Sheet write error` messages

**Gemini 429 quota error**
- Create a new API key in a **brand new project** at aistudio.google.com
- Using an existing Google Cloud project often has zero free tier quota

**Poll firing at wrong time**
- Do NOT add `{ timezone: 'Asia/Kolkata' }` to cron.schedule — unreliable on Railway
- All times are hardcoded in UTC: 8 PM IST = `30 14 * * *`, 10 PM IST = `30 16 * * *`, 12 AM IST = `30 18 * * *`

**Responses getting cut off mid-sentence**
- Fitness questions use `callGeminiDetailed()` with 1,500 tokens — this is already fixed in the latest code
- If it still happens, check that you're using the latest `index.js`

---

## 📁 Project Structure

```
fitquest-bot/
├── index.js          ← entire bot (700 lines)
├── package.json      ← dependencies and start script
├── .env              ← your secret keys (never commit this)
├── .gitignore        ← excludes node_modules and .env
└── node_modules/     ← installed by npm install
```

---

## 📦 Dependencies

| Package | Purpose |
|---|---|
| `express` | Web server — handles incoming webhook requests from Meta |
| `node-cron` | Scheduler — fires poll, reminder, and report at set times |
| `axios` | HTTP client — calls Meta Graph API and Gemini API |
| `googleapis` | Google Sheets client — reads and writes activity data |
| `dotenv` | Loads `.env` file into `process.env` on startup |

---

## 🧩 Code Structure (index.js)

| Section | Lines | What it does |
|---|---|---|
| Config & Members | 1–31 | Loads env vars, defines your name/number |
| Google Sheets functions | 33–209 | Read today's logs, write/update logs, get sprint data |
| IST Time helpers | 47–74 | Calculate IST time, logging window check |
| WhatsApp & AI helpers | 211–314 | sendMessage, callGemini, parseActivities, classifyIntent |
| Webhook handler | 316–579 | Receives messages, routes to correct intent handler |
| Cron jobs | 581–685 | 8 PM poll, 10 PM reminder, 12 AM report, 14-day sprint |

---

*Built with Node.js · Meta Cloud API · Google Gemini · Google Sheets · Railway*  
*Personal fitness tracking on WhatsApp 🏋️*
