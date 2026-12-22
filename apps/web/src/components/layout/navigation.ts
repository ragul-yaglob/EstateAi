import {
  Activity,
  Bot,
  BrainCircuit,
  CalendarCheck2,
  CalendarDays,
  Contact,
  FileText,
  GitBranch,
  Kanban,
  LayoutDashboard,
  Mail,
  Megaphone,
  MessageSquare,
  PhoneCall,
  Settings,
  Target,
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
    title: "CRM",
    items: [
      {
        label: "Leads",
        href: "/console/crm/leads",
        icon: Target,
        requiredPermission: "leads:write",
      },
      {
        label: "Pipeline",
        href: "/console/crm/pipeline",
        icon: Kanban,
        requiredPermission: "leads:write",
      },
      {
        label: "Customers",
        href: "/console/crm/customers",
        icon: Contact,
        requiredPermission: "leads:write",
      },
      {
        label: "Follow-ups",
        href: "/console/crm/follow-ups",
        icon: CalendarCheck2,
        requiredPermission: "leads:write",
      },
      {
        label: "Appointments",
        href: "/console/appointments",
        icon: CalendarDays,
        requiredPermission: "leads:write",
      },
    ],
  },
  {
    title: "Automation & Channels",
    items: [
      {
        label: "WhatsApp",
        href: "/console/whatsapp",
        icon: MessageSquare,
        requiredPermission: "leads:write",
      },
      {
        label: "Email",
        href: "/console/email",
        icon: Mail,
        requiredPermission: "leads:write",
      },
      {
        label: "AI Voice",
        href: "/console/voice",
        icon: PhoneCall,
        requiredPermission: "leads:write",
      },
      {
        label: "Workflows",
        href: "/console/workflows",
        icon: GitBranch,
        requiredPermission: "workflows:manage",
      },
      {
        label: "Campaigns",
        href: "/console/campaigns",
        icon: Megaphone,
        requiredPermission: "campaigns:manage",
      },
      {
        label: "AI Agents",
        href: "/console/ai-agents",
        icon: Bot,
        requiredPermission: "ai_agents:assist",
      },
      {
        label: "ML Intelligence",
        href: "/console/ml",
        icon: BrainCircuit,
        requiredPermission: "ai_agents:assist",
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
