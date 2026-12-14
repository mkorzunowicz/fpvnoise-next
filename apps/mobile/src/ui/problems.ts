import { createContext } from "react";

/** What went wrong while starting (a model that did not load), shown once at the top of the library. */
export const ProblemsContext = createContext<readonly string[]>([]);
