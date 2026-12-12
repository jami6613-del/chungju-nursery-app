import React from "react";
import { useLocation } from "react-router-dom";
import { WinterAtmosphere } from "./WinterScene";

// Keep the existing seasonal slot used by all pages in App.tsx.
// On the menu the landscape belongs inside its header, above the work panels.
export const AutumnAtmosphere = React.memo(function AutumnAtmosphere() {
  const { pathname } = useLocation();
  return <WinterAtmosphere landscape={pathname === "/"} />;
});
