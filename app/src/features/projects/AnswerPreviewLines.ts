/** Share the active project’s reply limit across both panes. Null hides the reply. */
import { createContext } from "react";

export const AnswerPreviewLines = createContext<number | null>(null);
