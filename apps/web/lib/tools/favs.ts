"use client";
/** Favori ve son kullanılan araçlar (yalnız bu cihazda saklanır). */
import { useCallback, useEffect, useState } from "react";

const FK = "typdf-tool-favs", RK = "typdf-tool-recent";
const read = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
const write = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* yok say */ } };

export function touchRecent(slug: string) { write(RK, [slug, ...read(RK).filter((x) => x !== slug)].slice(0, 8)); }

export function useToolFavs() {
  const [favs, setFavs] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => { setFavs(read(FK)); setRecent(read(RK)); }, []);
  const toggle = useCallback((slug: string) => {
    setFavs((prev) => { const n = prev.includes(slug) ? prev.filter((x) => x !== slug) : [...prev, slug]; write(FK, n); return n; });
  }, []);
  return { favs, recent, toggle };
}
