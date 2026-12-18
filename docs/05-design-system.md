# 05. Enterprise Design System

## 1. Visual Philosophy
Modeled after **Google Cloud Console**, **Microsoft Azure Portal**, and **AWS Management Console**:
- High information density without clutter.
- Crisp 1px borders (`#E2E8F0` light) over heavy drop shadows.
- Restrained neutral slate surfaces paired with one authoritative primary accent (Cobalt Blue `#1D4ED8`) and semantic status tokens only for data states.
- Zero emoji icons in UI, zero decorative gradients, zero oversized pill cards, zero gratuitous animations.

## 2. Design Tokens

### Color System
| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F8FAFC` | Main workspace background |
| `--bg-surface` | `#FFFFFF` | Cards, tables, drawers, top bar |
| `--bg-subtle` | `#F1F5F9` | Table headers, secondary panels, hover rows |
| `--bg-sidebar` | `#0F172A` | Left navigation rail (dark slate anchor) |
| `--border-default` | `#E2E8F0` | Panel & table dividers (1px solid) |
| `--border-strong` | `#CBD5E1` | Input borders, interactive outlines |
| `--text-primary` | `#0F172A` | Headings, table values, primary labels |
| `--text-secondary` | `#475569` | Descriptions, metadata, table subtext |
| `--text-muted` | `#64748B` | Placeholders, timestamps, captions |
| `--accent-primary` | `#1D4ED8` | Primary actions, active nav indicator, links |
| `--accent-hover` | `#1E40AF` | Primary button hover |
| `--status-success` | `#15803D` / `#DCFCE7` | Active, Connected, Converted, Passed |
| `--status-warning` | `#B45309` / `#FEF3C7` | Pending, Degraded, Needs Review |
| `--status-danger` | `#B91C1C` / `#FEE2E2` | Failed, Revoked, Suspended, Error |
| `--status-info` | `#0369A1` / `#E0F2FE` | In Progress, Scheduled, Syncing |

### Typography
- **UI Font**: `Inter`, system-ui, -apple-system, sans-serif.
- **Monospace**: `JetBrains Mono`, `ui-monospace`, monospace (for IDs, timestamps, API endpoints, logs, currency alignment via `tabular-nums`).
- **Scale**:
  - Page Title: `20px` / `600` (`leading-7`, tight tracking)
  - Section Title: `15px` / `600` (`leading-6`)
  - Body / Table Cell: `13px`–`14px` / `400`–`500`
  - Table Header / Micro Label: `11px`–`12px` / `600` uppercase or medium tracking

### Spacing, Radius & Elevation
- **Base Grid**: `4px` (`4, 8, 12, 16, 20, 24, 32`).
- **Border Radius**: `4px` (`rounded`) for inputs/buttons/badges, `6px` (`rounded-md`) for panels/tables/modals.
- **Shadows**: Flat `border` by default; `shadow-sm` only for popovers/modals/drawers.

## 3. Interaction & Accessibility Standards
- Full keyboard navigation (`Tab`, `Enter`, `Escape` on modals/drawers).
- Visible focus rings (`focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1`).
- Consistent icon library: `lucide-react` at `16px` (`h-4 w-4`) with `1.75` stroke width.
- Every destructive action requires an explicit `ConfirmDialog` stating the exact target resource.
- Every page provides explicit **Loading**, **Empty**, and **Error** states—never blank screens or silent failures.
