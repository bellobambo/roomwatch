# RoomWatch 🌡︎

Live room temperature and humidity monitoring with team alerts.

An ESP32 sensor sends readings to Firebase, and everyone on your team sees them live in the
browser. When a reading reaches a limit, or the sensor goes offline, every open RoomWatch plays
a siren and shows a notification.

## Features

- **Live readings**: temperature and humidity, updated every 5 seconds.
- **Last-hour charts**: one history point per minute, with the alert limits drawn on the chart.
- **Shared alert limits**: set a minimum and maximum for temperature and humidity once, and the
  whole team (and the sensor's LCD) uses them.
- **Team alerts**: an ambulance-style siren, vibration on phones, and browser notifications.
- **Offline warning**: an alert when the sensor has sent nothing for over a minute.
- **Teams and invites**: create a team, invite people by email, remove members.
- **Docs page** at `/docs` explaining the project for new users.

## How it works

```
ESP32 + DHT11  ──Wi-Fi──▶  Firebase Realtime Database  ◀──live──  RoomWatch web app (team)
 (every 5 s live,                (devices, teams,                  (readings, charts,
  every 60 s history)             users, invites)                   limits, alerts)
```

1. The ESP32 signs in to Firebase with its own device account and writes the latest reading to
   `devices/<DEVICE_ID>/live`, plus one point a minute to `devices/<DEVICE_ID>/history`.
2. The team owner links the sensor in the web app by typing its `DEVICE_ID`.
3. Team members see the same live data. Alerts are worked out in each browser from the latest
   reading and the shared limits.

## Tech stack

- [Next.js](https://nextjs.org) 16 (App Router) and React 19
- [Firebase](https://firebase.google.com): Authentication (email/password) and Realtime Database
- [Recharts](https://recharts.org) for the history charts
- ESP32 with a DHT11 sensor and an LCD (Arduino sketch, kept outside this repo)

## Getting started

### 1. Firebase

1. Create a Firebase project and add a **Web app**.
2. Enable **Authentication → Email/Password**.
3. Create a **Realtime Database** and set security rules that allow team members to read and
   write their team's data (users, teams, invites, devices).
4. Under **Authentication → Users**, add an account for the sensor (used by the ESP32 sketch).
5. Copy the web app config into `firebaseConfig` at the top of `components/RoomWatch.jsx`.
   These values are safe to put in frontend code; your security rules protect the data.

### 2. Run the web app

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### 3. Set up the sensor

In the Arduino sketch, fill in your Wi-Fi details, the Firebase API key and database URL, the
sensor's device account, and a `DEVICE_ID` (6–64 letters, numbers, `-` or `_`). Upload it to
the ESP32. The Serial Monitor prints the device ID when the board starts.

> Don't commit or share the sketch with your Wi-Fi or device passwords in it.

### 4. Use it

1. Create an account and create a team.
2. Click **Link sensor** and type the sensor's `DEVICE_ID`.
3. Set the alert limits and turn on notifications.
4. Invite teammates by email. RoomWatch doesn't send emails: tell them to create an account
   with **exactly** that email, and the invite appears when they sign in.

## Data stored in Firebase

| Path | Contents |
| --- | --- |
| `users/<uid>` | Email and current team |
| `teams/<teamId>` | Name, owner, members, pending invites, linked sensor |
| `invites/<email>` | Pending invites for that email (`.` stored as `,`) |
| `devices/<id>/live` | Latest temperature, humidity and time |
| `devices/<id>/history` | One point per minute (never deleted automatically) |
| `devices/<id>/thresholds` | Alert limits, who changed them and when |

Alerts themselves are not stored; each browser works them out.

## Project structure

```
app/
  layout.tsx        page title, metadata and theme colour
  page.tsx          loads RoomWatch in the browser only
  docs/page.tsx     the /docs page
  globals.css       all styles (theme colours at the top)
components/
  RoomWatch.jsx     the app: sign-in, teams, dashboard, alerts, charts, siren
public/
  sw.js             service worker for notifications on Android
```

## Customising

- **Theme colour**: `--accent`, `--accent-hover` and `--accent-text` at the top of
  `app/globals.css`.
- **Siren**: `SIREN_HIGH_HZ`, `SIREN_LOW_HZ`, `SIREN_NOTE_S` and `SIREN_CYCLES` in
  `components/RoomWatch.jsx`.
- **Offline time**: `OFFLINE_AFTER_MS` (default 60 seconds) in `components/RoomWatch.jsx`.

## Notifications

Alerts reach you while RoomWatch is open, in a tab or installed as an app. On iPhone, add
RoomWatch to the Home Screen (Share → Add to Home Screen) to get notifications.

## Deploy

Push the repo to GitHub, import it on [Vercel](https://vercel.com/new), and click **Deploy**.
Then add your Vercel domain under Firebase **Authentication → Settings → Authorized domains**.
