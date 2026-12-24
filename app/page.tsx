import { GameApplication } from "@/components/deepcut/application";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ game?: string | string[] }>;
}) {
  const { game } = await searchParams;
  return <GameApplication initialGameCode={game} />;
}
