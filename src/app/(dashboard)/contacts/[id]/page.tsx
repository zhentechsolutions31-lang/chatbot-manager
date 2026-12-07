import { redirect } from "next/navigation";

import { ContactDetail } from "@/components/contacts/contact-detail";
import { getSession } from "@/lib/auth";

export const instant = false;

export default async function ContactPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSession();
  if (!session?.user?.id || !session.user.businessId) {
    redirect("/login");
  }
  const { id } = await params;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Contact</h1>
        <p className="text-sm text-muted-foreground">
          Identities, conversation history and linked leads.
        </p>
      </div>
      <div className="rounded-xl border bg-card p-4">
        <ContactDetail id={id} />
      </div>
    </div>
  );
}
