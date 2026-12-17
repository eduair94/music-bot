import { defineManifest } from "../../interfaces/Module";

/** Tickets: /ticket, a panel that opens private threads (or channels), a structured log. */
export default defineManifest({ name: "tickets", toggleable: true, load: () => import(".") });
