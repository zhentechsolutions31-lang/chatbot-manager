export const CHANNELS = ["TELEGRAM", "FACEBOOK", "WHATSAPP", "WEBSITE"] as const;
export const CONVERSATION_STATUSES = ["OPEN", "PENDING", "RESOLVED"] as const;
export const CONVERSATION_MODES = ["AI", "HUMAN"] as const;
export const LEAD_CATEGORIES = [
  "ON_PAGE_SEO",
  "OFF_PAGE_SEO",
  "TECHNICAL_SEO",
  "LOCAL_SEO",
  "MERN_DEVELOPMENT",
  "PHP_DEVELOPMENT",
  "REACT_DEVELOPMENT",
  "REACT_NATIVE_DEVELOPMENT",
  "FLUTTER_DEVELOPMENT",
  "OTHER",
] as const;
export const LEAD_STATUSES = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "PROPOSAL_SENT",
  "IN_PROGRESS",
  "WON",
  "LOST",
] as const;
export const LEAD_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

export type Channel = (typeof CHANNELS)[number];
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];
export type ConversationMode = (typeof CONVERSATION_MODES)[number];

export function label(value: string) {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
