import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import TopBar from "./TopBar";
import Sidebar from "./Sidebar";
import DevMenu from "@/components/dev/DevMenu";
import { titleForPath } from "@/config/route-titles";

interface AppLayoutProps {
  children: React.ReactNode;
  hideSidebar?: boolean;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  children,
  hideSidebar = false,
}) => {
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);

  // Hash-routed pages manage their own title via HashTitleSync.
  useEffect(() => {
    if (typeof window !== "undefined" && window.location.hash.startsWith("#/")) return;
    document.title = titleForPath(pathname ?? "/");
  }, [pathname]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  // Escape closes the mobile drawer.
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [navOpen]);

  return (
        <div className="min-h-screen bg-surface font-body-md text-on-surface antialiased flex flex-col">
          <TopBar onMenuClick={hideSidebar ? undefined : () => setNavOpen(true)} />
          <div className="flex-1 flex pt-16">
            {!hideSidebar && (
              <Sidebar open={navOpen} onNavigate={() => setNavOpen(false)} />
            )}
            {!hideSidebar && navOpen && (
              <div
                className="fixed inset-0 top-16 z-30 bg-inverse-surface/40 lg:hidden"
                onClick={() => setNavOpen(false)}
                aria-hidden="true"
              />
            )}
            <main
              className={`flex-1 min-h-[calc(100vh-4rem)] bg-surface ${
                hideSidebar ? "" : "lg:pl-64"
              } overflow-x-hidden`}
            >
              <div className="p-gutter max-w-[1600px] mx-auto w-full">
                {children}
              </div>
            </main>
          </div>
          <DevMenu />
        </div>
  );
};

export default AppLayout;
