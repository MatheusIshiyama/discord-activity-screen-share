import { Link, Outlet } from "react-router-dom";
import { APP_NAME, SUPPORT_EMAIL } from "../config";

export function Layout() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 antialiased">
      <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col px-6 py-16">
        <header className="flex items-center justify-between">
          <Link
            className="text-lg font-semibold tracking-tight text-white"
            to="/"
          >
            {APP_NAME}
          </Link>
          <nav className="flex gap-6 text-sm text-slate-400">
            <Link className="transition hover:text-white" to="/privacy">
              Privacy
            </Link>
            <Link className="transition hover:text-white" to="/terms">
              Terms
            </Link>
          </nav>
        </header>

        <div className="flex-1">
          <Outlet />
        </div>

        <footer className="border-t border-slate-800 pt-8 text-sm text-slate-500">
          <p>
            Support:{" "}
            <a
              className="text-indigo-400 transition hover:text-indigo-300"
              href={`mailto:${SUPPORT_EMAIL}`}
            >
              {SUPPORT_EMAIL}
            </a>
          </p>
        </footer>
      </main>
    </div>
  );
}
