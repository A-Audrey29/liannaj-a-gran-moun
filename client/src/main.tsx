import { createRoot } from "react-dom/client";
import App from "./App";
// Police servie par notre propre serveur : aucun appel à Google Fonts, qui
// transmettrait l'adresse IP de chaque visiteur à Google (et que la CSP
// fontSrc 'self' bloque de toute façon).
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);
