"use client";

import dynamic from "next/dynamic";

// RoomWatch uses Firebase and browser-only APIs (notifications, sound),
// so it only renders in the browser, never on the server.
const RoomWatch = dynamic(() => import("@/components/RoomWatch"), {
  ssr: false,
  loading: () => (
    <div className="center-screen">
      <div className="spinner" aria-label="Loading" />
    </div>
  ),
});

export default function Page() {
  return <RoomWatch />;
}
