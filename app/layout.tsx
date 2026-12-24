import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Deep Cut Baseball",
  description: "Pick an MLB leaderboard and take turns naming players. The deeper the rank, the bigger the score.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
