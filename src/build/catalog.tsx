import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { desktop, backend } from "../backend";
import catalogJson from "../assets/ddragon-catalog.json";
import bundledFiles from "../assets/ddragon-files.json";
import type { Catalog, CatalogStatus } from "./types";

export const bundledCatalog: Catalog = catalogJson;
const offline: CatalogStatus = { catalog: bundledCatalog, source: "bundled" };
const CatalogContext = createContext(offline);
const staticFiles = new Set(bundledFiles);
type ImageListener = (value: string | undefined) => void;
const requests = new Map<string, Map<string, ImageListener[]>>();
const loaded = new Map<string, string>();

function existingImage(key: string) {
  return staticFiles.has(key) ? `${import.meta.env.BASE_URL}ddragon/${key}` : undefined;
}

function cachedImage(patch: string, image: string): Promise<string | undefined> {
  const cacheKey = `${patch}/${image}`;
  const previous = loaded.get(cacheKey);
  if (previous) return Promise.resolve(previous);
  return new Promise((resolve) => {
    let batch = requests.get(patch);
    if (!batch) {
      const listeners = new Map<string, ImageListener[]>();
      window.setTimeout(async () => {
        requests.delete(patch);
        const keys = [...listeners.keys()];
        for (let index = 0; index < keys.length; index += 32) {
          const group = keys.slice(index, index + 32);
          const values = await backend.dragonImages(patch, group).catch((): Record<string, string> => ({}));
          for (const key of group) {
            const value = values[key];
            if (value) loaded.set(`${patch}/${key}`, value);
            listeners.get(key)?.forEach((listener) => listener(value));
          }
        }
      }, 20);
      batch = listeners;
      requests.set(patch, batch);
    }
    const pending = batch.get(image);
    if (pending) pending.push(resolve);
    else batch.set(image, [resolve]);
  });
}

export function CatalogProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState(offline);
  useEffect(() => {
    if (!desktop) return;
    let mounted = true;
    void (async () => {
      const local = await backend.dragonCatalog(false).catch(() => null);
      if (mounted && local) setStatus(local);
      const refresh = await backend.dragonCatalog(true).catch(() => null);
      if (mounted && refresh) setStatus(refresh);
    })();
    return () => { mounted = false; };
  }, []);
  return <CatalogContext.Provider value={status}>{children}</CatalogContext.Provider>;
}

export function useCatalog() { return useContext(CatalogContext); }

export function useAsset(image: string | undefined) {
  const { catalog } = useCatalog();
  const patch = catalog.patch;
  const [remote, setRemote] = useState<{ key: string; url: string }>();
  const key = image ? `${patch}/${image}` : "";
  const bundled = image ? existingImage(image) : undefined;
  useEffect(() => {
    if (!desktop || !image || (bundled && (patch === bundledCatalog.patch || image.startsWith("perk-images/") || image.startsWith("splash/")))) return;
    let mounted = true;
    void cachedImage(patch, image).then((url) => { if (mounted && url) setRemote({ key, url }); });
    return () => { mounted = false; };
  }, [bundled, image, key, patch]);
  return remote?.key === key ? remote.url : bundled;
}

export function Asset({ image, label, className = "", fallback }: {
  image?: string; label: string; className?: string; fallback?: ReactNode;
}) {
  const source = useAsset(image);
  const [failed, setFailed] = useState<string>();
  return source && failed !== source
    ? <img className={`build-asset ${className}`} src={source} alt={label} title={label} draggable={false} onError={() => setFailed(source)} />
    : <span className={`build-asset build-asset-missing ${className}`} role="img" aria-label={label} title={label}>{fallback ?? "·"}</span>;
}
