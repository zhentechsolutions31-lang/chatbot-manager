import { redirect } from "next/navigation";

import { ContactsClient } from "@/components/contacts/contacts-client";
import { getSession } from "@/lib/auth";

export const instant = false;

export default async function ContactsPage() {
  const session = await getSession();
  if (!session?.user?.id || !session.user.businessId) {
    redirect("/login");
  }

  return <ContactsClient isAdmin={session.user.role === "ADMIN"} />;
}
