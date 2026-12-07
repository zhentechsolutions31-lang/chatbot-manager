import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import { mergeContactsSchema } from "@/modules/contacts/contacts.schemas";
import { mergeContacts } from "@/modules/contacts/contacts.service";

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole("ADMIN");
    const businessId = scopeToBusiness(session);
    const { primaryId, duplicateId } = mergeContactsSchema.parse(
      await readJson(request),
    );
    const merged = await mergeContacts(
      businessId,
      primaryId,
      duplicateId,
      session.user.id,
    );
    return NextResponse.json({ data: merged });
  } catch (error) {
    return apiError(error);
  }
}
