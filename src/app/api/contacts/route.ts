import { connection, NextResponse } from "next/server";

import { apiError } from "@/lib/http";
import { readJson, readQuery } from "@/lib/route";
import { requireRole, scopeToBusiness } from "@/lib/rbac";
import {
  contactListQuerySchema,
  createContactSchema,
} from "@/modules/contacts/contacts.schemas";
import {
  createContact,
  listContacts,
} from "@/modules/contacts/contacts.service";

export async function GET(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const query = contactListQuerySchema.parse(readQuery(request));
    return NextResponse.json(await listContacts(businessId, query));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const session = await requireRole(["ADMIN", "AGENT"]);
    const businessId = scopeToBusiness(session);
    const input = createContactSchema.parse(await readJson(request));
    const contact = await createContact(businessId, input);
    return NextResponse.json({ data: contact }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
