import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Deep Cut Baseball",
  description: "Pick an MLB leaderboard and take turns naming players. The deeper the rank, the bigger the score.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
        <footer className="shell site-data-credits" aria-label="Data credits">
          <p>
            The information used here was obtained free of charge from and is copyrighted by{" "}
            <a href="https://www.retrosheet.org/downloads/csvoverview.html">Retrosheet</a>.
            {" "}Interested parties may contact Retrosheet at 20 Sunset Rd., Newark, DE 19711.
          </p>
          <p>
            WAR from <a href="https://www.baseball-reference.com/about/war_explained.shtml">Baseball-Reference</a>.
            {" "}Historical home runs from the <a href="https://sabr.org/lahman-database/">SABR Lahman Baseball Database</a>{" "}
            (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</a>).
            {" "}Player identifiers from the <a href="https://github.com/chadwickbureau/register">Chadwick Register</a>{" "}
            (<a href="https://opendatacommons.org/licenses/by/1-0/">ODC-BY 1.0</a>).
          </p>
        </footer>
      </body>
    </html>
  );
}
