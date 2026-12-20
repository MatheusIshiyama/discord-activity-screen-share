import { useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { APP_NAME } from "./config";
import { Home } from "./pages/Home";
import { Privacy } from "./pages/Privacy";
import { Terms } from "./pages/Terms";

const TITLES: Record<string, string> = {
  "/": APP_NAME,
  "/privacy": `Privacy Policy for ${APP_NAME}`,
  "/terms": `Terms of Service for ${APP_NAME}`,
};

export function App() {
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = TITLES[pathname] ?? APP_NAME;
    const description = document.querySelector('meta[name="description"]');
    description?.setAttribute(
      "content",
      `${APP_NAME} lets people in a Discord voice channel share their screen with sound, right inside the channel.`,
    );
  }, [pathname]);

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="terms" element={<Terms />} />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  );
}
