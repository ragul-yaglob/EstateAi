import {
  Activity,
  FileText,
  LayoutDashboard,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  requiredPermission?: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const CONSOLE_NAV_GROUPS: NavGroup[] = [
  {
    title: "Overview",
    items: [
      {
        label: "Dashboard",
        href: "/console/dashboard",
        icon: LayoutDashboard,
        requiredPermission: "reports:read",
      },
      {
        label: "System Overview",
        href: "/console",
        icon: Activity,
      },
    ],
  },
  {
    title: "Administration",
    items: [
      {
        label: "Team & RBAC",
        href: "/console/team",
        icon: Users,
        requiredPermission: "team:users:read",
      },
      {
        label: "Audit Logs",
        href: "/console/audit-logs",
        icon: FileText,
        requiredPermission: "audit_logs:read",
      },
      {
        label: "Company Settings",
        href: "/console/settings",
        icon: Settings,
        requiredPermission: "company:settings:write",
      },
    ],
  },
];
