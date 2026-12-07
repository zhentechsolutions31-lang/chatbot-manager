import { LeadCategory } from "@prisma/client";

/**
 * Qualification threshold from docs 02 §13 and 08 §4.4:
 * category + a contact method + project/service detail. Per-category question
 * sets guide the conversation; they are not all mandatory before QUALIFIED.
 */
export const CATEGORY_LABELS: Record<LeadCategory, string> = {
  ON_PAGE_SEO: "On-Page SEO",
  OFF_PAGE_SEO: "Off-Page SEO",
  TECHNICAL_SEO: "Technical SEO",
  LOCAL_SEO: "Local SEO",
  MERN_DEVELOPMENT: "MERN development",
  PHP_DEVELOPMENT: "PHP development",
  REACT_DEVELOPMENT: "React development",
  REACT_NATIVE_DEVELOPMENT: "React Native development",
  FLUTTER_DEVELOPMENT: "Flutter development",
  OTHER: "Other",
};

export type QualificationFacts = {
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  businessName?: string | null;
  website?: string | null;
  targetLocation?: string | null;
  hasGoogleBusinessProfile?: boolean | null;
  projectType?: string | null;
  projectDescription?: string | null;
  platforms?: string[] | null;
  budget?: string | null;
  expectedDate?: string | null;
};

export function hasContactMethod(facts: QualificationFacts) {
  return Boolean(facts.email || facts.phone);
}

export function hasProjectDetail(facts: QualificationFacts) {
  return Boolean(facts.projectType || facts.projectDescription);
}

/** Missing facts for the prompt; category-aware but deliberately light. */
export function missingQualificationFields(
  category: LeadCategory | null,
  facts: QualificationFacts,
): string[] {
  const missing: string[] = [];
  if (!facts.projectType && !facts.projectDescription) {
    missing.push("what they need");
  }
  if (!facts.businessName && category === LeadCategory.LOCAL_SEO) {
    missing.push("business name");
  }
  if (!facts.targetLocation) {
    missing.push("city/country");
  }
  if (!hasContactMethod(facts)) {
    missing.push("email or phone");
  }
  if (!facts.budget) {
    missing.push("budget range (only if relevant)");
  }
  if (!facts.expectedDate) {
    missing.push("timeline (only if relevant)");
  }
  if (
    category === LeadCategory.REACT_NATIVE_DEVELOPMENT ||
    category === LeadCategory.FLUTTER_DEVELOPMENT
  ) {
    if (!facts.platforms?.length) {
      missing.push("Android/iOS platform");
    }
  }
  return missing;
}

export function isQualified(
  category: LeadCategory | null,
  facts: QualificationFacts,
) {
  return Boolean(
    category &&
      category !== LeadCategory.OTHER &&
      hasContactMethod(facts) &&
      hasProjectDetail(facts),
  );
}
