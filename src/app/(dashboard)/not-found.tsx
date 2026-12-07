import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

export default function DashboardNotFound() {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center gap-4 text-center">
      <div>
        <h2 className="text-lg font-semibold">Page not found</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          That page does not exist in this workspace.
        </p>
      </div>
      <Link href="/dashboard" className={buttonVariants()}>
        Back to overview
      </Link>
    </div>
  );
}
