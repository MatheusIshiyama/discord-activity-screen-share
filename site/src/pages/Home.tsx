import { APP_NAME } from "../config";

export function Home() {
  return (
    <section className="flex h-full flex-col justify-center py-20">
      <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
        Share your screen, with sound, inside the voice channel.
      </h1>
      <p className="mt-6 max-w-2xl text-lg leading-relaxed text-slate-400">
        {APP_NAME} lets people in a Discord voice channel share their screen
        with sound, right inside the channel. One person shares from their
        browser, everyone else watches in the Activity, no install needed for
        viewers.
      </p>
      <p className="mt-4 max-w-2xl leading-relaxed text-slate-400">
        It is a small open source project, self-hostable by anyone who wants
        to run their own instance for their friends. The developer-operated
        instance is private and limited to invited users and servers.
      </p>
    </section>
  );
}
