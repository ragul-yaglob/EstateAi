# 06. Reusable Component Architecture

## 1. Component Hierarchy
All modules share one centralized UI system located in `apps/web/src/components/`:

```text
src/components/
├── ui/                         # Foundational accessible primitives
│   ├── button.tsx              # Primary, secondary, ghost, danger variants + loading spinner
│   ├── input.tsx               # Text, search, password inputs with error states
│   ├── select.tsx              # Accessible select control
│   ├── badge.tsx               # Restrained status badges (success, warning, danger, info, neutral)
│   ├── card.tsx                # 1px bordered enterprise panel (Header, Content, Footer)
│   ├── dialog.tsx              # Accessible modal & ConfirmDialog
│   └── table.tsx               # Dense enterprise table primitives
├── layout/                     # Console shell shared across all 18 modules
│   ├── app-shell.tsx           # Responsive left sidebar + top bar + main viewport
│   ├── sidebar-nav.tsx         # Collapsible grouped navigation with RBAC filtering
│   ├── top-nav.tsx             # Breadcrumbs, tenant/company badge, global search trigger, user menu
│   └── page-header.tsx         # Consistent title, subtitle, breadcrumb, primary/secondary actions
└── patterns/                   # Reusable enterprise patterns
    ├── data-table.tsx          # Sortable columns, search, filter bar, pagination, row actions
    ├── empty-state.tsx         # Actionable empty view when zero records exist
    ├── error-banner.tsx        # Structured API error alert with retry
    ├── stat-tile.tsx           # Restrained KPI/metric tile with tabular numbers
    └── confirm-dialog.tsx      # Mandatory confirmation gate for destructive actions
```

## 2. Navigation Grouping (18 Modules)
The left navigation rail organizes the 18 platform modules into clear operational domains:
- **Overview**: Dashboard
- **CRM**: Leads, Properties, Customers, Appointments
- **Automation & Channels**: WhatsApp, Email, AI Voice, Workflows, Campaigns
- **Intelligence**: AI Agents, ML Intelligence, Recommendations, Analytics
- **Administration**: Team, Integrations, Billing, Settings

Modules belonging to later stages are declared in the navigation registry with explicit `stage` and `permission` metadata so Stage 1 only enables active routes (`/dashboard`, `/settings`, `/team`, `/audit-logs`, etc.) without dead placeholder buttons.
