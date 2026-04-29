# P.I.N.G. Chat Setup — Supabase (Free, 5 min)

## Why Supabase?
Cross-device real-time chat requires a WebSocket relay. Supabase's free tier gives you
unlimited Realtime channels, 500MB database, and 50k monthly active users — more than enough.

---

## Step 1 — Create a free Supabase project

1. Go to **[supabase.com](https://supabase.com)** and sign up (free)
2. Click **New Project**
3. Name it `ping-community`, choose the **closest region** to Nigeria (e.g. `eu-west-2` London)
4. Wait ~2 minutes for it to spin up

---

## Step 2 — Get your API keys

In your Supabase dashboard:
- Go to **Settings → API**
- Copy:
  - **Project URL** → looks like `https://abcdefgh.supabase.co`
  - **anon / public** key → long string starting with `eyJ...`

---

## Step 3 — Add keys to your project

Create a file called `.env` in the root of your `ping-app` folder:

```env
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

---

## Step 4 — Enable Realtime (takes 30 seconds)

In Supabase dashboard:
- Go to **Realtime** (sidebar)
- Make sure it's **Enabled** (it is by default on new projects)

That's it. The chat uses **Realtime Broadcast** which needs no database table — 
messages flow directly between connected clients over WebSocket.

---

## Step 5 — Add keys to Vercel (for production)

In your Vercel dashboard:
- Go to your project → **Settings → Environment Variables**
- Add both:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
- Redeploy

---

## What works without Supabase (offline / no keys)?

| Feature               | Without Supabase | With Supabase |
|-----------------------|-----------------|---------------|
| Same-tab messages     | ✅               | ✅             |
| Cross-tab (same device)| ✅ BroadcastChannel | ✅          |
| Cross-device          | ❌               | ✅             |
| Message history       | ✅ localStorage  | ✅             |
| Online member count   | ❌               | ✅             |
| Typing indicators     | ❌               | ✅             |
| BLE mesh relay        | ✅               | ✅             |

---

## Village security

Each village's chat is scoped to a **private Realtime channel** named:
`ping-village-{villageId}`

Only users who know the Village Key (and thus have `villageId`) can join that channel.
The Supabase anon key is safe to expose — it can only use Realtime, not read/write database rows
unless you create specific Row Level Security policies.
