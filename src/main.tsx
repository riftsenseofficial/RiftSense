import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { createRoot } from "react-dom/client";
import App from "./App";
import { desktop } from "./backend";
import { CatalogProvider } from "./build/catalog";
import { OverlayWindow } from "./Overlay";
import "./styles.css";

const overlay = desktop && getCurrentWebviewWindow().label === "overlay";
if (overlay) document.documentElement.classList.add("overlay-document");
createRoot(document.getElementById("root")!).render(<CatalogProvider>{overlay ? <OverlayWindow /> : <App />}</CatalogProvider>);
