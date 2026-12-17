// Settings handlers - organized by functionality
export * from "./types";
export { handleView } from "./viewHandler";
export { handleDJRole, handleAdminRole } from "./rolesHandler";
export { handleVolume, handleQueue, handleBehavior, handleCrossfade } from "./configHandler";
export { handleVoiceChannels, handleTextChannels, handleLogChannel, handlePlayerChannel } from "./channelsHandler";
export { handleBlacklist } from "./usersHandler";
export { handleLanguage, handleEmbedColor } from "./customizationHandler";
export { handleReset, handleStats } from "./systemHandler";
export { handleWeeklyCharts } from "./weeklyChartsHandler";
export { handleModules } from "./modulesHandler";
export { autocompleteCommands, handleCommands } from "./commandsHandler";
export { canManageSettings, settingsVerdict } from "./permissions";
// Registers the persistent `settings:` component handlers.
import "./components";
