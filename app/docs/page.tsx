import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "About RoomWatch",
  description: "What RoomWatch is, how it works and why it helps",
};

const steps = [
  {
    title: "The sensor measures the room",
    text: "An ESP32 board with a DHT11 sensor reads the temperature and humidity every 5 seconds and shows them on its LCD screen.",
  },
  {
    title: "Readings go to the cloud",
    text: "Over Wi-Fi, the board sends each reading to a Firebase database, and saves one point every minute for the history chart.",
  },
  {
    title: "Your team watches live",
    text: "Everyone on the team signs in to RoomWatch and sees the same live numbers and the last hour of history, updating on their own.",
  },
  {
    title: "Everyone is alerted",
    text: "The team sets shared limits. When a reading reaches one, or the sensor goes offline, every open RoomWatch plays a siren and shows a notification.",
  },
];

const advantages = [
  ["Live from anywhere", "Check the room from a phone or computer without being there."],
  ["Team alerts", "One sensor, many people: nobody has to keep watch alone."],
  ["Shared limits", "Change a limit once and the whole team, and the sensor's screen, use it."],
  ["Offline warning", "If the sensor loses power or Wi-Fi, you're told within a minute."],
  ["History at a glance", "Charts of the last hour show trends, not just the current number."],
  ["Low cost", "Cheap hardware and Firebase's free plan; nothing to install, it runs in the browser."],
];

export default function DocsPage() {
  return (
    <div className="page">
      <header className="topbar">
        <div className="brand small">
          <span className="logo" style={{ fontSize: 28 }} aria-hidden="true">
            {"\u{1F321}︎"}
          </span>
          <strong>RoomWatch</strong>
        </div>
        <Link href="/" className="btn ghost">
          Sign in
        </Link>
      </header>

      <main className="container">
        <section className="card">
          <h1>About RoomWatch</h1>
          <p className="muted">
            RoomWatch keeps an eye on a room&apos;s temperature and humidity, such as a server room,
            lab, store room or nursery, and alerts your whole team the moment something goes
            wrong.
          </p>
        </section>

        <section className="card">
          <h2>How it works</h2>
          <ol className="docs-steps">
            {steps.map((s, i) => (
              <li key={s.title}>
                <span className="docs-num" aria-hidden="true">
                  {i + 1}
                </span>
                <div>
                  <strong>{s.title}</strong>
                  <p className="muted">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="card">
          <h2>Why use it</h2>
          <ul className="docs-grid">
            {advantages.map(([title, text]) => (
              <li key={title}>
                <strong>{title}</strong>
                <p className="muted">{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <h2>Getting started</h2>
          <p className="muted">
            Create an account, create a team, then link your sensor by typing its{" "}
            <code>DEVICE_ID</code> (shown in the board&apos;s Serial Monitor). Invite teammates by
            email; they create their own account with that email and accept the invite.
          </p>
          <Link href="/" className="btn primary docs-cta">
            Get started
          </Link>
        </section>
      </main>
    </div>
  );
}
