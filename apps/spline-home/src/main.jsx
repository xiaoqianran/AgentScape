import { StrictMode, lazy, Suspense, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import "./styles/global.css";
import ProductApp from "./product/ProductApp.jsx";

// Keep the historical interface explicitly available for prototype research only.
const Prototype = lazy(() => import("./App.jsx"));
const prototype = new URLSearchParams(location.search).get("prototype") === "1";
function Ready() {
  useLayoutEffect(() => {
    document.getElementById('startup-progress')?.remove();
    window.dispatchEvent(new Event('agentscape-ready'));
  }, []);
  return null;
}

createRoot(document.getElementById("root")).render(
  <StrictMode><Suspense fallback={<p role="status">正在加载界面…</p>}>{prototype ? <Prototype /> : <ProductApp />}<Ready /></Suspense></StrictMode>
);
