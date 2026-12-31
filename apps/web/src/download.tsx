import "@fontsource-variable/plus-jakarta-sans";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DownloadPage } from "./DownloadPage.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Elemen #root tidak ada di unduh.html");

createRoot(root).render(
  <StrictMode>
    <DownloadPage />
  </StrictMode>,
);
