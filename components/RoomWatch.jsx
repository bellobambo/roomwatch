"use client";

// =====================================================
// RoomWatch - Next.js client component
// Live temperature & humidity, team alerts, shared limits.
// =====================================================
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
} from "firebase/auth";
import {
  getDatabase,
  ref,
  onValue,
  set,
  update,
  push,
  query,
  limitToLast,
  serverTimestamp,
} from "firebase/database";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
} from "recharts";

// =====================================================
// PASTE YOUR FIREBASE CONFIG HERE
// Firebase console -> Project settings (gear icon) -> General
// -> "Your apps" -> Web app -> "SDK setup and configuration" -> Config
// Copy the whole object and replace the one below.
// (These values are safe in frontend code; your Firebase
//  security rules are what protect the data.)
// =====================================================
const firebaseConfig = {
  apiKey: "AIzaSyDgOxLWZDvXH7fGcm-HU4xg29SvCfKAWzM",
  authDomain: "roomwatch-99306.firebaseapp.com",
  databaseURL: "https://roomwatch-99306-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "roomwatch-99306",
  storageBucket: "roomwatch-99306.firebasestorage.app",
  messagingSenderId: "955339360605",
  appId: "1:955339360605:web:4013075cd6399765d340b4",
  measurementId: "G-WH2Y54627C",
};

// =====================================================
// FIREBASE
// =====================================================
const isConfigured =
  Boolean(firebaseConfig.apiKey) && !firebaseConfig.apiKey.startsWith("PASTE");

const app = isConfigured ? initializeApp(firebaseConfig) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getDatabase(app) : null;

// Firebase keys can't contain "." so emails are stored with "," instead.
// Must match the rules: auth.token.email.replace('.', ',')
function emailKey(email) {
  return email.trim().toLowerCase().split(".").join(",");
}

function friendlyError(err) {
  const code = err?.code || "";
  const map = {
    "auth/invalid-email": "That email address doesn't look right.",
    "auth/missing-password": "Enter your password.",
    "auth/weak-password": "Use a password with at least 6 characters.",
    "auth/email-already-in-use": "An account with this email already exists. Sign in instead.",
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "No account found with this email.",
    "auth/too-many-requests": "Too many attempts. Wait a minute and try again.",
    "auth/network-request-failed": "Network error. Check your internet connection.",
    PERMISSION_DENIED: "You don't have permission to do that.",
  };
  if (map[code]) return map[code];
  if (String(err?.message || "").toLowerCase().includes("permission")) return map.PERMISSION_DENIED;
  return err?.message || "Something went wrong.";
}

// =====================================================
// ALERTS
// =====================================================
const OFFLINE_AFTER_MS = 60_000; // device sends every 5 s; 60 s of silence = offline
const RENOTIFY_AFTER_MS = 5 * 60_000; // don't repeat the same alert within 5 minutes

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const fmt = (v, digits = 1) => (isNum(v) ? v.toFixed(digits) : "--");

// Works out which alerts are active right now.
// A limit counts as "reached" when the reading is equal to it or beyond it.
function computeAlerts(live, th = {}, online = true) {
  const alerts = [];
  if (!live) return alerts;
  const t = live.temperature;
  const h = live.humidity;

  if (isNum(t)) {
    if (isNum(th.tempMax) && t >= th.tempMax) {
      alerts.push({
        id: "temp-high",
        level: "danger",
        title: "Temperature too high",
        message: `${fmt(t)}°C reached the ${fmt(th.tempMax)}°C limit`,
      });
    } else if (isNum(th.tempMin) && t <= th.tempMin) {
      alerts.push({
        id: "temp-low",
        level: "cold",
        title: "Temperature too low",
        message: `${fmt(t)}°C reached the ${fmt(th.tempMin)}°C limit`,
      });
    }
  }

  if (isNum(h)) {
    if (isNum(th.humMax) && h >= th.humMax) {
      alerts.push({
        id: "hum-high",
        level: "danger",
        title: "Humidity too high",
        message: `${fmt(h, 0)}% reached the ${fmt(th.humMax, 0)}% limit`,
      });
    } else if (isNum(th.humMin) && h <= th.humMin) {
      alerts.push({
        id: "hum-low",
        level: "cold",
        title: "Humidity too low",
        message: `${fmt(h, 0)}% reached the ${fmt(th.humMin, 0)}% limit`,
      });
    }
  }

  if (!online) {
    alerts.push({
      id: "offline",
      level: "warn",
      title: "Sensor offline",
      message: "No new reading for over a minute. Check the sensor's power and Wi-Fi.",
    });
  }
  return alerts;
}

// ---------- Sound ----------
// Ambulance-style "nee-naw" siren: alternates a high and a low tone.
const SIREN_HIGH_HZ = 960;
const SIREN_LOW_HZ = 770;
const SIREN_NOTE_S = 0.45; // length of each tone
const SIREN_CYCLES = 4; // high+low pairs -> about 3.6 s in total

let audioCtx;
function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();

    const start = audioCtx.currentTime + 0.05;
    const total = SIREN_CYCLES * 2 * SIREN_NOTE_S;

    const osc = audioCtx.createOscillator();
    osc.type = "triangle"; // brighter than a sine, softer than a square
    for (let i = 0; i < SIREN_CYCLES * 2; i++) {
      const at = start + i * SIREN_NOTE_S;
      const hz = i % 2 === 0 ? SIREN_HIGH_HZ : SIREN_LOW_HZ;
      // a very short glide between the two notes, like a real siren
      if (i === 0) osc.frequency.setValueAtTime(hz, at);
      else osc.frequency.exponentialRampToValueAtTime(hz, at + 0.03);
    }

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.35, start + 0.05);
    gain.gain.setValueAtTime(0.35, start + total - 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + total);

    osc.connect(gain).connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + total + 0.05);
  } catch {
    /* sound is optional */
  }
}

// ---------- Browser / phone notification ----------
async function showNotification(title, body, tag) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(title, {
        body,
        tag,
        renotify: true,
      });
      return;
    }
  } catch {
    /* fall through */
  }
  try {
    new Notification(title, { body, tag });
  } catch {
    /* not supported on this browser */
  }
}

// Fires sound + vibration + notification whenever a NEW alert appears.
function useAlertNotifications(alerts, teamName) {
  const active = useRef(new Set());
  const lastSent = useRef({});

  useEffect(() => {
    const now = Date.now();
    const fresh = alerts.filter(
      (a) => !active.current.has(a.id) && now - (lastSent.current[a.id] || 0) > RENOTIFY_AFTER_MS
    );
    active.current = new Set(alerts.map((a) => a.id));
    if (fresh.length === 0) return;

    playBeep();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    fresh.forEach((a) => {
      lastSent.current[a.id] = now;
      showNotification(`${teamName}: ${a.title}`, a.message, a.id);
    });
  }, [alerts, teamName]);
}

// =====================================================
// LOGO
// =====================================================
// Thermometer character (HTML entity &#127777;). The trailing ︎ asks for the
// plain text glyph instead of the colourful emoji.
function Logo({ size = 28 }) {
  return (
    <span className="logo" style={{ fontSize: size }} aria-hidden="true">
      {"\u{1F321}︎"}
    </span>
  );
}

// Eye icon for the password field; `off` draws it crossed out (= click to hide).
function EyeIcon({ off }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <line x1="3" y1="3" x2="21" y2="21" />}
    </svg>
  );
}

// =====================================================
// AUTHSCREEN
// =====================================================
function AuthScreen() {
  const [mode, setMode] = useState("signin"); // "signin" | "signup"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  async function submit(e) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      if (mode === "signup") {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    setError("");
    setInfo("");
    if (!email.trim()) {
      setError("Type your email first, then tap “Forgot password”.");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setInfo("Password reset email sent. Check your inbox.");
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  return (
    <div className="center-screen">
      <div className="card narrow">
        <div className="brand">
          <Logo size={40} />
          <h1>RoomWatch</h1>
        </div>
        <p className="muted center">Live temperature &amp; humidity alerts for your whole team</p>

        <div className="segmented" role="tablist">
          <button
            type="button"
            className={mode === "signin" ? "active" : ""}
            onClick={() => setMode("signin")}
          >
            Sign in
          </button>
          <button
            type="button"
            className={mode === "signup" ? "active" : ""}
            onClick={() => setMode("signup")}
          >
            Create account
          </button>
        </div>

        <form onSubmit={submit} className="stack">
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>Password</span>
            <div className="password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={6}
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                title={showPassword ? "Hide password" : "Show password"}
              >
                <EyeIcon off={showPassword} />
              </button>
            </div>
          </label>
          {error && <p className="msg error">{error}</p>}
          {info && <p className="msg ok">{info}</p>}
          <button className="btn primary" disabled={busy}>
            {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
          </button>
        </form>

        {mode === "signin" && (
          <button type="button" className="btn link" onClick={resetPassword}>
            Forgot password?
          </button>
        )}

        <p className="muted small-text center docs-link">
          New here? <Link href="/docs">Learn how RoomWatch works</Link>
        </p>
      </div>
    </div>
  );
}

// =====================================================
// TEAMSETUP
// =====================================================
function TeamSetup({ user }) {
  const myEmail = user.email.toLowerCase();
  const myKey = emailKey(myEmail);
  const [invites, setInvites] = useState({});
  const [teamName, setTeamName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Invitations sent to my email
  useEffect(() => {
    return onValue(
      ref(db, `invites/${myKey}`),
      (snap) => setInvites(snap.val() || {}),
      (err) => console.error(err)
    );
  }, [myKey]);

  async function createTeam(e) {
    e.preventDefault();
    const name = teamName.trim();
    if (!name) return;
    setBusy(true);
    setError("");
    try {
      const teamId = push(ref(db, "teams")).key;
      await update(ref(db), {
        [`teams/${teamId}`]: {
          name,
          ownerUid: user.uid,
          createdAt: serverTimestamp(),
          members: { [user.uid]: { email: myEmail, role: "owner" } },
        },
        [`users/${user.uid}/teamId`]: teamId,
      });
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  async function acceptInvite(teamId) {
    setBusy(true);
    setError("");
    try {
      await update(ref(db), {
        [`teams/${teamId}/members/${user.uid}`]: { email: myEmail, role: "member" },
        [`teams/${teamId}/pendingInvites/${myKey}`]: null,
        [`invites/${myKey}/${teamId}`]: null,
        [`users/${user.uid}/teamId`]: teamId,
      });
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  async function declineInvite(teamId) {
    try {
      await update(ref(db), {
        [`teams/${teamId}/pendingInvites/${myKey}`]: null,
        [`invites/${myKey}/${teamId}`]: null,
      });
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  const inviteList = Object.entries(invites);

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand small">
          <Logo size={28} />
          <strong>RoomWatch</strong>
        </div>
        <div className="topbar-right">
          <span className="muted small-text">{myEmail}</span>
          <button className="btn ghost" onClick={() => signOut(auth)}>
            Sign out
          </button>
        </div>
      </header>

      <main className="container">
        {error && <p className="msg error">{error}</p>}

        {inviteList.length > 0 && (
          <section className="card">
            <h2>You&apos;ve been invited</h2>
            <ul className="list">
              {inviteList.map(([teamId, inv]) => (
                <li key={teamId} className="list-row">
                  <div>
                    <strong>{inv.teamName}</strong>
                    <div className="muted small-text">Invited by {inv.invitedBy}</div>
                  </div>
                  <div className="row-actions">
                    <button className="btn ghost" onClick={() => declineInvite(teamId)}>
                      Decline
                    </button>
                    <button
                      className="btn primary compact"
                      disabled={busy}
                      onClick={() => acceptInvite(teamId)}
                    >
                      Join
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="card">
          <h2>Create a team</h2>
          <p className="muted">
            A team shares one sensor and its alert limits. Once it&apos;s created, you can invite
            people by email.
          </p>
          <form onSubmit={createTeam} className="inline-form">
            <input
              placeholder="e.g. Server Room, Lab 2, Home"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              maxLength={40}
              required
            />
            <button className="btn primary compact" disabled={busy}>
              Create
            </button>
          </form>
        </section>

        {inviteList.length === 0 && (
          <p className="muted center small-text">
            Waiting for an invite? Ask a team member to invite <strong>{myEmail}</strong>. It
            will show up here automatically.
          </p>
        )}
      </main>
    </div>
  );
}

// =====================================================
// HISTORYCHART
// =====================================================
const AXIS = { fontSize: 11, fill: "#86868b" };

function ChartTooltip({ active, payload, unit, digits }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const value = payload[0].value;
  return (
    <div className="chart-tip">
      <div className="muted small-text">{p.fullLabel}</div>
      <strong>
        {isNum(value) ? value.toFixed(digits) : "--"}
        {unit}
      </strong>
    </div>
  );
}

// One metric per chart (no dual axes): temperature and humidity get their own.
function HistoryChart({ data, dataKey, unit, digits, color, min, max, fixedDomain }) {
  if (!data.length) {
    return <p className="muted small-text chart-empty">No history yet. The first point appears within a minute.</p>;
  }

  const domain = fixedDomain || ["dataMin - 2", "dataMax + 2"];

  return (
    <div className="chart-box">
      {(isNum(max) || isNum(min)) && (
        <div className="chart-key">
          {isNum(max) && (
            <span><i className="dash red" /> max {max}{unit}</span>
          )}
          {isNum(min) && (
            <span><i className="dash blue" /> min {min}{unit}</span>
          )}
        </div>
      )}
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#ececf0" vertical={false} />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false}
            minTickGap={40} interval="preserveEnd" padding={{ left: 12 }} />
          <YAxis
            tick={AXIS}
            tickLine={false}
            axisLine={false}
            width={42}
            domain={domain}
            allowDecimals={false}
            tickFormatter={(v) => `${Math.round(v)}${unit}`}
          />
          <Tooltip
            content={<ChartTooltip unit={unit} digits={digits} />}
            cursor={{ stroke: "#c7c7cc", strokeWidth: 1 }}
          />
          {isNum(max) && (
            <ReferenceLine
              y={max}
              stroke="#ff3b30"
              strokeDasharray="4 4"
              ifOverflow="extendDomain"
            />
          )}
          {isNum(min) && (
            <ReferenceLine
              y={min}
              stroke="#007aff"
              strokeDasharray="4 4"
              ifOverflow="extendDomain"
            />
          )}
          <Line
            type="monotone"
            dataKey={dataKey}
            stroke={color}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// =====================================================
// THRESHOLDFORM
// =====================================================
const FIELDS = ["tempMin", "tempMax", "humMin", "humMax"];

const toForm = (th = {}) =>
  Object.fromEntries(FIELDS.map((k) => [k, isNum(th[k]) ? String(th[k]) : ""]));

function ThresholdForm({ deviceId, thresholds, userEmail }) {
  // draft = your unsaved edits. While it's null the form shows the team's
  // current limits, so changes made by teammates appear straight away.
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const form = draft ?? toForm(thresholds);
  const dirty = draft !== null;

  function change(key, value) {
    setDraft((d) => ({ ...(d ?? toForm(thresholds)), [key]: value }));
    setMsg(null);
  }

  async function save(e) {
    e.preventDefault();
    const parsed = {};
    for (const k of FIELDS) {
      const raw = form[k].trim();
      if (raw === "") {
        parsed[k] = null;
        continue;
      }
      const n = Number(raw);
      if (!Number.isFinite(n)) return setMsg({ type: "error", text: "Limits must be numbers." });
      parsed[k] = Math.round(n * 10) / 10;
    }
    if (isNum(parsed.tempMin) && isNum(parsed.tempMax) && parsed.tempMin >= parsed.tempMax)
      return setMsg({ type: "error", text: "Temperature minimum must be lower than the maximum." });
    if (isNum(parsed.humMin) && isNum(parsed.humMax) && parsed.humMin >= parsed.humMax)
      return setMsg({ type: "error", text: "Humidity minimum must be lower than the maximum." });
    for (const k of ["humMin", "humMax"]) {
      if (isNum(parsed[k]) && (parsed[k] < 0 || parsed[k] > 100))
        return setMsg({ type: "error", text: "Humidity limits must be between 0 and 100%." });
    }

    setBusy(true);
    try {
      await set(ref(db, `devices/${deviceId}/thresholds`), {
        ...parsed,
        updatedBy: userEmail,
        updatedAt: serverTimestamp(),
      });
      setDraft(null);
      setMsg({ type: "ok", text: "Saved. Everyone on the team now uses these limits." });
    } catch (err) {
      setMsg({ type: "error", text: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setDraft(null);
    setMsg(null);
  }

  return (
    <form onSubmit={save}>
      <div className="threshold-grid">
        <fieldset>
          <legend>Temperature (°C)</legend>
          <label className="field">
            <span>Alert at or below</span>
            <input type="number" step="0.1" inputMode="decimal" placeholder="Off"
              value={form.tempMin} onChange={(e) => change("tempMin", e.target.value)} />
          </label>
          <label className="field">
            <span>Alert at or above</span>
            <input type="number" step="0.1" inputMode="decimal" placeholder="Off"
              value={form.tempMax} onChange={(e) => change("tempMax", e.target.value)} />
          </label>
        </fieldset>
        <fieldset>
          <legend>Humidity (%)</legend>
          <label className="field">
            <span>Alert at or below</span>
            <input type="number" step="1" min="0" max="100" inputMode="numeric" placeholder="Off"
              value={form.humMin} onChange={(e) => change("humMin", e.target.value)} />
          </label>
          <label className="field">
            <span>Alert at or above</span>
            <input type="number" step="1" min="0" max="100" inputMode="numeric" placeholder="Off"
              value={form.humMax} onChange={(e) => change("humMax", e.target.value)} />
          </label>
        </fieldset>
      </div>
      <p className="muted small-text">Leave a box empty to switch that alert off.</p>

      {msg && <p className={`msg ${msg.type}`}>{msg.text}</p>}

      <div className="form-actions">
        {dirty && (
          <button type="button" className="btn ghost" onClick={cancel}>
            Cancel
          </button>
        )}
        <button className="btn primary compact" disabled={busy || !dirty}>
          {busy ? "Saving…" : "Save limits"}
        </button>
      </div>

      {thresholds?.updatedBy && (
        <p className="muted small-text">
          Last changed by {thresholds.updatedBy}
          {isNum(thresholds.updatedAt) && ` · ${new Date(thresholds.updatedAt).toLocaleString()}`}
        </p>
      )}
    </form>
  );
}

// =====================================================
// TEAMPANEL
// =====================================================
function TeamPanel({ user, team }) {
  const isOwner = team.ownerUid === user.uid;
  const myEmail = user.email.toLowerCase();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const members = Object.entries(team.members || {}).sort(([, a], [, b]) =>
    a.role === "owner" ? -1 : b.role === "owner" ? 1 : a.email.localeCompare(b.email)
  );
  const pending = Object.entries(team.pendingInvites || {});

  async function invite(e) {
    e.preventDefault();
    const target = email.trim().toLowerCase();
    setMsg(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target))
      return setMsg({ type: "error", text: "Enter a valid email address." });
    if (/[#$[\]/]/.test(target))
      return setMsg({ type: "error", text: "That email has characters we can't store." });
    if (members.some(([, m]) => m.email === target))
      return setMsg({ type: "error", text: "That person is already on the team." });

    const key = emailKey(target);
    setBusy(true);
    try {
      await update(ref(db), {
        [`invites/${key}/${team.id}`]: { teamName: team.name, invitedBy: myEmail },
        [`teams/${team.id}/pendingInvites/${key}`]: {
          email: target,
          invitedBy: myEmail,
          at: serverTimestamp(),
        },
      });
      setEmail("");
      setMsg({
        type: "ok",
        text: `Invite sent. ${target} will see it after signing in to RoomWatch with that email.`,
      });
    } catch (err) {
      setMsg({ type: "error", text: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function cancelInvite(key) {
    try {
      await update(ref(db), {
        [`invites/${key}/${team.id}`]: null,
        [`teams/${team.id}/pendingInvites/${key}`]: null,
      });
    } catch (err) {
      setMsg({ type: "error", text: friendlyError(err) });
    }
  }

  async function removeMember(uid, memberEmail) {
    if (!window.confirm(`Remove ${memberEmail} from ${team.name}?`)) return;
    try {
      await update(ref(db), { [`teams/${team.id}/members/${uid}`]: null });
    } catch (err) {
      setMsg({ type: "error", text: friendlyError(err) });
    }
  }

  // Owner-only: rename the team. Pending invites carry the team name too, so update them as well.
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState("");

  function startRename() {
    setNewName(team.name);
    setRenaming(true);
    setMsg(null);
  }

  async function saveName(e) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return setMsg({ type: "error", text: "Enter a team name." });
    if (name === team.name) return setRenaming(false);
    setBusy(true);
    try {
      const changes = { [`teams/${team.id}/name`]: name };
      pending.forEach(([key]) => {
        changes[`invites/${key}/${team.id}/teamName`] = name;
      });
      await update(ref(db), changes);
      setRenaming(false);
      setMsg({ type: "ok", text: `Team renamed to “${name}”.` });
    } catch (err) {
      setMsg({ type: "error", text: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function leaveTeam() {
    if (!window.confirm(`Leave ${team.name}? You'll stop getting its alerts.`)) return;
    try {
      await update(ref(db), {
        [`teams/${team.id}/members/${user.uid}`]: null,
        [`users/${user.uid}/teamId`]: null,
      });
    } catch (err) {
      setMsg({ type: "error", text: friendlyError(err) });
    }
  }

  return (
    <>
      {renaming ? (
        <form onSubmit={saveName} className="inline-form">
          <input
            aria-label="Team name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={40}
            autoFocus
            required
          />
          <button type="button" className="btn ghost" onClick={() => setRenaming(false)}>
            Cancel
          </button>
          <button className="btn primary compact" disabled={busy}>
            Save
          </button>
        </form>
      ) : (
        <div className="team-name-row">
          <div>
            <div className="muted small-text">Team name</div>
            <strong>{team.name}</strong>
          </div>
          {isOwner && (
            <button className="btn ghost" onClick={startRename}>
              Rename
            </button>
          )}
        </div>
      )}

      <ul className="list">
        {members.map(([uid, m]) => (
          <li key={uid} className="list-row">
            <div className="member">
              <span className="avatar" aria-hidden="true">
                {m.email[0].toUpperCase()}
              </span>
              <div>
                <div>
                  {m.email}
                  {uid === user.uid && <span className="muted"> (you)</span>}
                </div>
                <div className="muted small-text">{m.role === "owner" ? "Owner" : "Member"}</div>
              </div>
            </div>
            {isOwner && uid !== user.uid && (
              <button className="btn ghost danger" onClick={() => removeMember(uid, m.email)}>
                Remove
              </button>
            )}
          </li>
        ))}
        {pending.map(([key, p]) => (
          <li key={key} className="list-row pending">
            <div className="member">
              <span className="avatar muted-avatar" aria-hidden="true">
                ?
              </span>
              <div>
                <div>{p.email}</div>
                <div className="muted small-text">Invited by {p.invitedBy} · waiting</div>
              </div>
            </div>
            <button className="btn ghost" onClick={() => cancelInvite(key)}>
              Cancel
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={invite} className="inline-form">
        <input
          type="email"
          placeholder="teammate@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <button className="btn primary compact" disabled={busy}>
          Invite
        </button>
      </form>
      {msg && <p className={`msg ${msg.type}`}>{msg.text}</p>}

      {!isOwner && (
        <button className="btn link danger" onClick={leaveTeam}>
          Leave team
        </button>
      )}
    </>
  );
}

// =====================================================
// DEVICELINK
// =====================================================
// Owner-only: connect the team to a sensor using the DEVICE_ID from the ESP32 sketch.
function DeviceLink({ team, isOwner }) {
  const [deviceId, setDeviceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!isOwner) {
    return (
      <p className="muted">
        No sensor is linked yet. Ask the team owner to link one from their dashboard.
      </p>
    );
  }

  async function link(e) {
    e.preventDefault();
    const id = deviceId.trim();
    setError("");
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id))
      return setError("Device IDs use 6–64 letters, numbers, - or _ (copy it from the sketch).");
    setBusy(true);
    try {
      await update(ref(db), {
        [`teams/${team.id}/deviceId`]: id,
        [`devices/${id}/teamId`]: team.id,
      });
    } catch (err) {
      setError(
        friendlyError(err) === "You don't have permission to do that."
          ? "That device is already linked to another team."
          : friendlyError(err)
      );
      setBusy(false);
    }
  }

  return (
    <form onSubmit={link}>
      <p className="muted">
        Enter the <code>DEVICE_ID</code> from your ESP32 sketch. It&apos;s also printed in the Serial
        Monitor when the board starts.
      </p>
      <div className="inline-form">
        <input
          placeholder="room-sensor-7f3k9q2m"
          value={deviceId}
          onChange={(e) => setDeviceId(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck="false"
          required
        />
        <button className="btn primary compact" disabled={busy}>
          Link sensor
        </button>
      </div>
      {error && <p className="msg error">{error}</p>}
    </form>
  );
}

async function unlinkDevice(team) {
  await update(ref(db), {
    [`teams/${team.id}/deviceId`]: null,
    [`devices/${team.deviceId}/teamId`]: null,
  });
}

// =====================================================
// NOTIFICATIONSETTINGS
// =====================================================
const supported = typeof window !== "undefined" && "Notification" in window;

function NotificationSettings({ teamName }) {
  const [permission, setPermission] = useState(supported ? Notification.permission : "unsupported");

  async function enable() {
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === "granted") {
        showNotification(`${teamName}: alerts are on`, "You'll be notified when a limit is reached.", "welcome");
      }
    } catch {
      setPermission(Notification.permission);
    }
  }

  function test() {
    playBeep();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    showNotification(`${teamName}: test alert`, "This is what an alert looks like.", "test");
  }

  return (
    <div className="notify-row">
      <div>
        {permission === "granted" && <strong className="ok-text">Notifications on</strong>}
        {permission === "default" && <strong>Notifications off</strong>}
        {permission === "denied" && <strong className="error-text">Notifications blocked</strong>}
        {permission === "unsupported" && <strong>Notifications not supported here</strong>}
        <div className="muted small-text">
          {permission === "denied"
            ? "Allow notifications for this site in your browser settings."
            : permission === "unsupported"
            ? "On iPhone, add RoomWatch to your Home Screen first (Share → Add to Home Screen)."
            : "Alerts arrive while RoomWatch is open, in a tab or as an installed app."}
        </div>
      </div>
      <div className="row-actions">
        {permission === "default" && (
          <button className="btn primary compact" onClick={enable}>
            Turn on
          </button>
        )}
        <button className="btn ghost" onClick={test}>
          Test
        </button>
      </div>
    </div>
  );
}

// =====================================================
// DASHBOARD
// =====================================================
const HISTORY_POINTS = 60; // device saves one point per minute -> last hour
const EMPTY_DEVICE = { id: null, live: null, thresholds: {}, history: [], loaded: false, error: "" };

function Dashboard({ user, team }) {
  const isOwner = team.ownerUid === user.uid;
  const deviceId = team.deviceId;

  // Everything read from the sensor, tagged with its device ID
  const [device, setDevice] = useState(EMPTY_DEVICE);
  const current = device.id === deviceId ? device : EMPTY_DEVICE;
  const { live, thresholds, history, loaded, error: deviceError } = current;

  const [serverOffset, setServerOffset] = useState(0);
  const [now, setNow] = useState(0); // 0 = clock not started yet

  // Tick every 5 s so "offline" and "x seconds ago" stay accurate
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  // Difference between this phone's clock and Firebase's clock
  useEffect(() => onValue(ref(db, ".info/serverTimeOffset"), (s) => setServerOffset(s.val() || 0)), []);

  // Live data from the linked sensor
  useEffect(() => {
    if (!deviceId) return;

    // Merge new values into this device's data (starting fresh if the device changed)
    const patch = (fields) =>
      setDevice((d) => ({ ...(d.id === deviceId ? d : { ...EMPTY_DEVICE, id: deviceId }), ...fields }));
    const onErr = (err) => patch({ error: friendlyError(err) });
    const base = `devices/${deviceId}`;
    const unsubs = [
      onValue(ref(db, `${base}/live`), (s) => patch({ live: s.val(), loaded: true }), onErr),
      onValue(ref(db, `${base}/thresholds`), (s) => patch({ thresholds: s.val() || {} }), onErr),
      onValue(query(ref(db, `${base}/history`), limitToLast(HISTORY_POINTS)), (s) => {
        const rows = [];
        s.forEach((child) => {
          const v = child.val();
          if (!v || !isNum(v.ts)) return;
          const d = new Date(v.ts);
          rows.push({
            t: v.t,
            h: v.h,
            label: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            fullLabel: d.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }),
          });
        });
        patch({ history: rows });
      }, onErr),
    ];
    return () => unsubs.forEach((u) => u());
  }, [deviceId]);

  const ageMs = live?.updatedAt ? now + serverOffset - live.updatedAt : Infinity;
  const online = now === 0 || ageMs < OFFLINE_AFTER_MS;
  const alerts = useMemo(
    () => (deviceId && loaded && live ? computeAlerts(live, thresholds, online) : []),
    [deviceId, loaded, live, thresholds, online]
  );
  useAlertNotifications(alerts, team.name);

  const has = (id) => alerts.some((a) => a.id === id);
  const tempState = has("temp-high") ? "hot" : has("temp-low") ? "cold" : "normal";
  const humState = has("hum-high") ? "hot" : has("hum-low") ? "cold" : "normal";

  async function handleUnlink() {
    if (!window.confirm("Unlink this sensor from the team?")) return;
    try {
      await unlinkDevice(team);
    } catch (err) {
      alert(friendlyError(err));
    }
  }

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand small">
          <Logo size={28} />
          <strong>{team.name}</strong>
        </div>
        <div className="topbar-right">
          <span className="muted small-text hide-sm">{user.email}</span>
          <button className="btn ghost" onClick={() => signOut(auth)}>
            Sign out
          </button>
        </div>
      </header>

      <main className="container">
        {/* ---------- ALERTS ---------- */}
        {alerts.length > 0 && (
          <section className="alerts" aria-live="assertive">
            {alerts.map((a) => (
              <div key={a.id} className={`alert ${a.level}`}>
                <span className="alert-icon" aria-hidden="true">
                  {a.level === "warn" ? "!" : "▲"}
                </span>
                <div>
                  <strong>{a.title}</strong>
                  <div>{a.message}</div>
                </div>
              </div>
            ))}
          </section>
        )}

        {!deviceId ? (
          <section className="card">
            <h2>Link your sensor</h2>
            <DeviceLink team={team} isOwner={isOwner} />
          </section>
        ) : (
          <>
            {deviceError && <p className="msg error">{deviceError}</p>}

            {/* ---------- LIVE READINGS ---------- */}
            <section className="readings">
              <div className="card reading">
                <div className="reading-label">Temperature</div>
                <div className={`reading-value ${live ? tempState : "idle"}`}>
                  {fmt(live?.temperature)}
                  <span className="unit">°C</span>
                </div>
                <div className="reading-sub muted">{rangeText(thresholds.tempMin, thresholds.tempMax, "°C", 1)}</div>
              </div>
              <div className="card reading">
                <div className="reading-label">Humidity</div>
                <div className={`reading-value ${live ? humState : "idle"}`}>
                  {fmt(live?.humidity, 0)}
                  <span className="unit">%</span>
                </div>
                <div className="reading-sub muted">{rangeText(thresholds.humMin, thresholds.humMax, "%", 0)}</div>
              </div>
            </section>
            <p className="status-line muted small-text">
              <span className={`dot ${online ? "on" : "off"}`} />
              {!loaded
                ? "Connecting…"
                : !live
                ? "Waiting for the sensor's first reading…"
                : online
                ? `Live · updated ${Math.max(0, Math.round(ageMs / 1000))}s ago`
                : `Offline · last reading ${new Date(live.updatedAt).toLocaleString()}`}
            </p>

            {/* ---------- NOTIFICATIONS ---------- */}
            <section className="card">
              <h2>Alerts on this device</h2>
              <NotificationSettings teamName={team.name} />
            </section>

            {/* ---------- LIMITS ---------- */}
            <section className="card">
              <h2>Alert limits</h2>
              <p className="muted">Shared by the whole team. When a reading reaches a limit, everyone gets alerted.</p>
              <ThresholdForm deviceId={deviceId} thresholds={thresholds} userEmail={user.email.toLowerCase()} />
            </section>

            {/* ---------- HISTORY ---------- */}
            <section className="card">
              <h2>Last hour</h2>
              <h3 className="chart-title">Temperature (°C)</h3>
              <HistoryChart data={history} dataKey="t" unit="°" digits={1} color="#ff9500"
                min={thresholds.tempMin} max={thresholds.tempMax} />
              <h3 className="chart-title">Humidity (%)</h3>
              <HistoryChart data={history} dataKey="h" unit="%" digits={0} color="#5856d6"
                min={thresholds.humMin} max={thresholds.humMax} fixedDomain={[0, 100]} />
            </section>
          </>
        )}

        {/* ---------- TEAM ---------- */}
        <section className="card">
          <h2>Team</h2>
          <p className="muted">Everyone here sees the same readings and gets the same alerts.</p>
          <TeamPanel user={user} team={team} />
        </section>

        {deviceId && (
          <p className="muted small-text center">
            Sensor <code>{deviceId}</code>
            {isOwner && (
              <>
                {" · "}
                <button className="btn link inline danger" onClick={handleUnlink}>
                  Unlink
                </button>
              </>
            )}
          </p>
        )}
      </main>
    </div>
  );
}

function rangeText(min, max, unit, digits) {
  const lo = isNum(min) ? `${fmt(min, digits)}${unit}` : null;
  const hi = isNum(max) ? `${fmt(max, digits)}${unit}` : null;
  if (lo && hi) return `Alert at ≤ ${lo} or ≥ ${hi}`;
  if (lo) return `Alert at ≤ ${lo}`;
  if (hi) return `Alert at ≥ ${hi}`;
  return "No limits set";
}

// =====================================================
// MAIN COMPONENT
// =====================================================
export default function RoomWatch() {
  const [user, setUser] = useState(undefined); // undefined = still loading
  // Profile and team are tagged with whose/which they are, so stale data is never shown
  const [profileState, setProfileState] = useState({ uid: null, value: undefined });
  const [teamState, setTeamState] = useState({ id: null, value: undefined });

  // Service worker: needed for alert notifications on Android phones
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  // Who is signed in?
  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (u) => setUser(u));
  }, []);

  // Their profile (holds which team they belong to)
  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    const profileRef = ref(db, `users/${uid}`);
    return onValue(
      profileRef,
      (snap) => {
        if (!snap.exists()) {
          const fresh = { email: user.email.toLowerCase() };
          set(profileRef, fresh).catch(console.error);
          setProfileState({ uid, value: fresh });
        } else {
          setProfileState({ uid, value: snap.val() });
        }
      },
      (err) => {
        console.error(err);
        setProfileState({ uid, value: null });
      }
    );
  }, [user]);
  const profile = user && profileState.uid === user.uid ? profileState.value : undefined;

  // Their team
  const teamId = profile?.teamId;
  useEffect(() => {
    if (!user || !teamId) return;
    const clearTeam = () => {
      set(ref(db, `users/${user.uid}/teamId`), null).catch(() => {});
      setTeamState({ id: teamId, value: null });
    };
    return onValue(
      ref(db, `teams/${teamId}`),
      (snap) => {
        const t = snap.val();
        if (!t || !t.members || !t.members[user.uid]) return clearTeam();
        setTeamState({ id: teamId, value: { id: teamId, ...t } });
      },
      // Permission denied = they were removed from the team
      () => clearTeam()
    );
  }, [user, teamId]);
  const team = !teamId ? null : teamState.id === teamId ? teamState.value : undefined;

  if (!isConfigured) return <ConfigMissing />;
  if (user === undefined) return <Splash />;
  if (!user) return <AuthScreen />;
  if (profile === undefined || (teamId && team === undefined)) return <Splash />;
  if (!team) return <TeamSetup user={user} />;
  return <Dashboard user={user} team={team} />;
}

function Splash() {
  return (
    <div className="center-screen">
      <div className="spinner" aria-label="Loading" />
    </div>
  );
}

function ConfigMissing() {
  return (
    <div className="center-screen">
      <div className="card narrow">
        <h1>Almost there</h1>
        <p className="muted">
          Paste your Firebase config at the top of <code>components/RoomWatch.jsx</code>, then reload.
        </p>
      </div>
    </div>
  );
}
