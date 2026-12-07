"use client";

import {
  BrainCircuit,
  ChevronDown,
  Contact,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  PlugZap,
  Settings,
  Sparkles,
  Users,
  UserRound,
  BriefcaseBusiness,
} from "lucide-react";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";

import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

const navigation = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/contacts", label: "Contacts", icon: Contact },
  { href: "/leads", label: "Leads", icon: UserRound },
  { href: "/services", label: "Services", icon: BriefcaseBusiness },
  { href: "/knowledge-base", label: "Knowledge Base", icon: Sparkles },
  { href: "/settings/ai", label: "AI Engine", icon: BrainCircuit },
  { href: "/integrations/ai-test", label: "AI Test Console", icon: FlaskConical },
  { href: "/integrations", label: "Integrations", icon: PlugZap },
  { href: "/settings", label: "Settings", icon: Settings },
];

type DashboardShellProps = {
  businessName: string;
  user: { name: string; email: string; role: string };
  children: ReactNode;
};

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function DashboardShell({
  businessName,
  user,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const navLinks = (
    <nav className="flex flex-col gap-1" aria-label="Main navigation">
      {navigation.map(({ href, label, icon: Icon }) => {
        // Root sections are exact-only so nested pages highlight just their
        // own entry rather than both links.
        const exactOnly = href === "/settings" || href === "/integrations";
        const active =
          pathname === href ||
          (!exactOnly && pathname.startsWith(`${href}/`));
        return (
          <Link
            key={href}
            href={href}
            onClick={() => setMobileNavOpen(false)}
            aria-current={active ? "page" : undefined}
            className={buttonVariants({
              variant: active ? "secondary" : "ghost",
              className: `w-full justify-start ${active ? "font-medium" : "text-muted-foreground"}`,
            })}
          >
            <Icon aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-background px-3 sm:px-4 lg:h-16">
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetTrigger
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg hover:bg-muted lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="size-5" aria-hidden="true" />
          </SheetTrigger>
          <SheetContent side="left" className="w-[min(20rem,85vw)] p-3">
            <SheetTitle className="px-2 pt-1">{businessName}</SheetTitle>
            <SheetDescription className="px-2">
              Workspace navigation
            </SheetDescription>
            <Separator className="my-3" />
            {navLinks}
          </SheetContent>
        </Sheet>

        <div className="min-w-0 flex-1">
          <p className="text-[0.7rem] tracking-wide text-muted-foreground uppercase">
            Workspace
          </p>
          <p className="truncate text-sm font-medium">{businessName}</p>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger className="flex shrink-0 items-center gap-2 rounded-lg p-1 hover:bg-muted">
            <span className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              {initials(user.name || user.email) || "U"}
            </span>
            <span className="hidden max-w-32 truncate text-sm font-medium sm:block">
              {user.name}
            </span>
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">Open user menu</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="flex flex-col gap-0.5">
              <span className="truncate text-sm font-medium text-foreground">
                {user.name}
              </span>
              <span className="truncate text-xs font-normal text-muted-foreground">
                {user.email}
              </span>
              <span className="text-xs font-normal text-muted-foreground capitalize">
                {user.role.toLowerCase()}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => signOut({ callbackUrl: "/login" })}>
              <LogOut aria-hidden="true" />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div className="flex flex-1 min-h-0">
        <aside className="hidden w-60 shrink-0 border-r bg-sidebar p-3 lg:block">
          <div className="mb-4 flex items-center gap-2 px-2 py-2">
            <Users className="size-5 text-primary" aria-hidden="true" />
            <span className="text-sm font-semibold">Chatbot Manager</span>
          </div>
          {navLinks}
        </aside>

        <main className="min-w-0 flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
