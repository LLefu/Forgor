import React from "react";
import ReactDOM from "react-dom/client";
import App from "./app/App";
import { shareDomClasses } from "./app/allWindows";
import "./index.css";
import "@fontsource-variable/inter";

shareDomClasses();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
