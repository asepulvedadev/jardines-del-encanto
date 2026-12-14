"use client";

import { useEffect } from "react";
import { pasadia } from "../lib/pasadia";
import { LeadCaptureButton } from "./lead-capture";

export function LaunchBanner({ showPasadia }: { showPasadia: boolean }) {
  return (
    <aside className="launch-banner" aria-label="Precio de lanzamiento">
      <div className="container launch-content">
        <p className="launch-offer">
          <span>Precio de lanzamiento</span>
          <strong>
            Lotes desde $13 millones <small>COP</small>
          </strong>
        </p>
        {showPasadia && (
          <a href="#pasadia-acacias" className="launch-clock">
            Pasadía · <time dateTime={pasadia.date}>20 de diciembre</time>
          </a>
        )}
        <LeadCaptureButton className="button button-lime" />
      </div>
    </aside>
  );
}

export function LandingMotion() {
  useEffect(() => {
    const root = document.getElementById("jardines-landing");
    if (
      !root ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !("IntersectionObserver" in window)
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            (entry.target as HTMLElement).dataset.revealed = "true";
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08 },
    );
    const sections = root.querySelectorAll("[data-reveal]");
    sections.forEach((section) => observer.observe(section));
    root.dataset.motionReady = "true";
    return () => {
      observer.disconnect();
      delete root.dataset.motionReady;
    };
  }, []);
  return null;
}
