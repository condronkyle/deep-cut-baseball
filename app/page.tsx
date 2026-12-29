import { GameApplication } from "@/components/deepcut/application";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ game?: string | string[]; view?: string | string[] }>;
}) {
  const { game, view } = await searchParams;
  return <GameApplication initialGameCode={game} initialMyGames={view === "my-games"} />;
}
