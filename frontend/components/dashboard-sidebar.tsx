"use client";

import { ChevronRight, ChevronDown, PanelLeftIcon, ListChecks, MapPinned, Users, LayoutDashboard, ArrowLeftRight, Banknote, CalendarOff, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useState, useEffect, useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { apiClient, ORG_DATA_CHANGED_EVENT } from "@/lib/api-client";
import { useAuth } from "@/lib/hooks/useAuth";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

export type DashboardSidebarBranch = {
  id: number;
  name: string;
  stats?: {
    total_employees?: number;
    present_today?: number;
    absent_today?: number;
  };
};

export type DashboardSidebarDepartment = {
  id: number;
  name: string;
  stats?: {
    total_employees?: number;
    present_today?: number;
    absent_today?: number;
  };
};

export type DashboardSidebarEmployee = {
  id: number;
  name: string;
  employee_code?: string;
  is_admin?: boolean;
  stats?: {
    present?: boolean;
    check_in?: string | null;
    check_out?: string | null;
  };
};

export type DashboardSidebarEnterprise = {
  name: string;
  branches?: DashboardSidebarBranch[];
  departments_root?: DashboardSidebarDepartment[];
  stats?: {
    total_employees?: number;
    present_today?: number;
    absent_today?: number;
  };
};

interface DashboardSidebarProps extends React.ComponentProps<typeof Sidebar> {
  enterpriseName?: string;
  selectedBranchName?: string | null;
  attendanceDate?: string | null;
  totalEmployees?: number;
  presentCount?: number;
  absentCount?: number;
  currentLevel?: "enterprise" | "branch" | "department";
  selectedBranchId?: number | null;
  selectedDepartmentId?: number | null;
  selectedDepartmentName?: string | null;
  branches?: DashboardSidebarBranch[];
  departments?: DashboardSidebarDepartment[];
  employees?: DashboardSidebarEmployee[];
  onGoEnterprise?: () => void;
  onClearBranch?: () => void;
  onClearDepartment?: () => void;
  onSelectBranch?: (branchId: number) => void;
  onSelectDepartment?: (departmentId: number) => void;
  onSelectEmployee?: (employeeId: number) => void;
  onViewAttendance?: () => void;
  onViewStaff?: () => void;
  onViewDashboard?: () => void;
  onViewTransactions?: () => void;
}

const AVATAR_COLORS = ["#8B5CF6", "#3A6B52", "#A6782E", "#4C6E8C", "#8C3F30"];

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

export function DashboardSidebar({
  enterpriseName: _enterpriseNameProp,
  selectedBranchName = null,
  attendanceDate,
  totalEmployees = 0,
  presentCount = 0,
  absentCount = 0,
  currentLevel = "enterprise",
  selectedBranchId = null,
  selectedDepartmentId = null,
  selectedDepartmentName = null,
  branches = [],
  departments = [],
  employees = [],
  onGoEnterprise,
  onClearBranch,
  onClearDepartment,
  onSelectBranch,
  onSelectDepartment,
  onSelectEmployee,
  onViewAttendance,
  onViewStaff,
  onViewDashboard,
  onViewTransactions,
  className,
  ...props
}: DashboardSidebarProps) {
  const { state, toggleSidebar, isMobile, setOpenMobile } = useSidebar();
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();
  const isAdmin = Boolean(user?.is_admin);
  // On mobile the sidebar renders inside a Sheet — always show full content
  const collapsed = !isMobile && state === "collapsed";

  // Close the mobile Sheet after navigation so the user sees the page
  const closeMobileNav = () => {
    if (isMobile) setOpenMobile(false);
  };
  const [enterpriseName, setEnterpriseName] = useState("");
  const [expandedSelect, setExpandedSelect] = useState(true);
  const [expandedEmployees, setExpandedEmployees] = useState(true);
  const [totalEmployeeCount, setTotalEmployeeCount] = useState(0);

  // Local state populated from APIs
  const [localBranches, setLocalBranches] = useState<DashboardSidebarBranch[]>(branches || []);
  const [localDepartments, setLocalDepartments] = useState<DashboardSidebarDepartment[]>(departments || []);
  const [localEmployees, setLocalEmployees] = useState<DashboardSidebarEmployee[]>(employees || []);

  // Controlled/uncontrolled selection state (initialize from props)
  const [localSelectedBranchId, setLocalSelectedBranchId] = useState<number | null>(selectedBranchId ?? null);
  const [localSelectedDepartmentId, setLocalSelectedDepartmentId] = useState<number | null>(selectedDepartmentId ?? null);

  // Keep local selection in sync when parent props change
  useEffect(() => setLocalSelectedBranchId(selectedBranchId ?? null), [selectedBranchId]);
  useEffect(() => setLocalSelectedDepartmentId(selectedDepartmentId ?? null), [selectedDepartmentId]);

  // Fetch enterprise hierarchy (branches + departments) once on mount
  const fetchHierarchy = useCallback(async () => {
    try {
      const data = await apiClient.enterprise.hierarchy();
      const ent = Array.isArray(data?.enterprises) ? data.enterprises[0] : null;
      if (!ent) return;
      const fetchedBranches: DashboardSidebarBranch[] = (ent.branches || []).map((b: any) => ({ id: b.id, name: b.name }));
      const fetchedDepartments: DashboardSidebarDepartment[] = (ent.departments || []).map((d: any) => ({ id: d.id, name: d.name }));
      setLocalBranches(fetchedBranches);
      setLocalDepartments(fetchedDepartments);
      setEnterpriseName(ent.name);
    } catch (err) {
      // silent fail - do not change UI classes
    }
  }, []);

  // Fetch employees with optional branch/department filters
  const fetchEmployees = useCallback(async (branchId?: number | null, departmentId?: number | null) => {
    try {
      const data = await apiClient.employees.listWithFilters(branchId, departmentId);
      // DRF paginated response uses `results`
      const items = Array.isArray(data?.results) ? data.results : (Array.isArray(data) ? data : []);
      if (typeof data?.count === 'number') {
        setTotalEmployeeCount(data.count);
      } else {
        setTotalEmployeeCount(items.length);
      }
      const mapped: DashboardSidebarEmployee[] = items.map((e: any) => ({
        id: e.id,
        name: e.name,
        employee_code: e.employee_code,
        is_admin: Boolean(e.user?.is_admin || e.user?.is_superuser),
      }));
      setLocalEmployees(mapped);
    } catch (err) {
      // silent
    }
  }, []);

  useEffect(() => {
    // initial load
    fetchHierarchy();
  }, [fetchHierarchy]);

  useEffect(() => {
    // fetch employees whenever selection changes
    fetchEmployees(localSelectedBranchId, localSelectedDepartmentId);
  }, [localSelectedBranchId, localSelectedDepartmentId, fetchEmployees]);

  // Reload when staff or departments are added, edited or deleted anywhere in the app.
  useEffect(() => {
    const reload = () => {
      fetchHierarchy();
      fetchEmployees(localSelectedBranchId, localSelectedDepartmentId);
    };
    window.addEventListener(ORG_DATA_CHANGED_EVENT, reload);
    return () => window.removeEventListener(ORG_DATA_CHANGED_EVENT, reload);
  }, [fetchHierarchy, fetchEmployees, localSelectedBranchId, localSelectedDepartmentId]);

  // Show up to 30 employees by default
  const displayedEmployees = localEmployees.slice(0, 30);

  const scopeLabel =
    (currentLevel === "department" ? selectedDepartmentName : currentLevel === "branch" ? selectedBranchName : null) ||
    selectedBranchName ||
    "Enterprise";

  const isActive = (path: string, prefix: string) =>
    path === prefix || path.startsWith(`${prefix}/`);

  const ALL_NAV_ITEMS = [
    { key: "dashboard", label: "Dashboard", Icon: LayoutDashboard, active: isActive(pathname, "/dashboard") || pathname === "/" },
    { key: "attendance", label: "Attendance", Icon: ListChecks, active: isActive(pathname, "/attendance") },
    { key: "leave", label: "Leave", Icon: CalendarOff, active: isActive(pathname, "/leave") },
    { key: "staff", label: "Staff Directory", Icon: Users, active: isActive(pathname, "/staff") || isActive(pathname, "/dashboard/staff") },
    { key: "transactions", label: "Transactions", Icon: ArrowLeftRight, active: isActive(pathname, "/transactions") },
    { key: "admin-payroll", label: "Payroll", Icon: Banknote, active: isActive(pathname, "/admin-payroll") },
    { key: "payroll", label: "My Payroll", Icon: Banknote, active: isActive(pathname, "/payroll") },
    { key: "my-attendance", label: "My Attendance", Icon: ListChecks, active: isActive(pathname, "/my-attendance") },
    { key: "my-leave", label: "My Leave", Icon: CalendarOff, active: isActive(pathname, "/my-leave") },
  ] as const;

  const navItems = (ALL_NAV_ITEMS.filter((item) => {
    if (!isAdmin) {
      return item.key === 'payroll' || item.key === 'my-attendance' || item.key === 'my-leave' || item.key === 'staff';
    }
    return item.key !== 'payroll' && item.key !== 'my-attendance' && item.key !== 'my-leave';
  })).map((item) => item.key === 'staff' && !isAdmin ? { ...item, label: 'My Directory' as const } : item);

  const onNav = (key: string) => {
    if (key === "dashboard") onViewDashboard?.();
    if (key === "attendance") onViewAttendance?.();
    if (key === "leave") router.push("/leave");
    if (key === "staff") onViewStaff?.();
    if (key === "transactions") onViewTransactions?.();
    if (key === "admin-payroll") router.push("/admin-payroll");
    if (key === "payroll") router.push("/payroll");
    if (key === "my-attendance") router.push("/my-attendance");
    if (key === "my-leave") router.push("/my-leave");
    closeMobileNav();
  };

  const labelClasses = "px-1 font-mono text-[0.625rem] uppercase tracking-[0.14em] text-sidebar-foreground/40";

  return (
    <Sidebar collapsible="icon" className={cn("w-[16rem]", className)} {...props}>
      {/* Header */}
      <SidebarHeader className={cn("px-4 pt-6 pb-5 border-b border-sidebar-border", collapsed && "px-2 pt-4 pb-4 items-center")}>
        <div className={cn("flex flex-col gap-0.5", collapsed && "items-center gap-2")}>
          <div className={cn("flex items-center justify-between gap-2 w-full", collapsed && "justify-center")}>
            {!collapsed ? (
              <button
                onClick={() => {
                  onGoEnterprise?.();
                  router.push("/");
                }}
                className="flex items-center gap-2.5 min-w-0 rounded-md transition-opacity hover:opacity-80"
                title="Go to dashboard"
              >
                <img
                  src="/cropped.png"
                  alt="EasyHajir"
                  className="size-9 shrink-0 rounded-[7px] object-contain"
                />
                <span className="font-heading text-[1.25rem] italic font-semibold text-white leading-none tracking-tight whitespace-nowrap">
                  EasyHajir
                </span>
              </button>
            ) : (
              <button
                onClick={() => toggleSidebar()}
                className="flex size-8 items-center justify-center rounded-[8px] transition-opacity hover:opacity-80"
                title="Expand sidebar"
              >
                <img
                  src="/cropped.png"
                  alt="EasyHajir"
                  className="size-full object-contain"
                />
              </button>
            )}
            {!collapsed && (
              <button
                onClick={() => toggleSidebar()}
                className="ml-auto p-1.5 -mr-1.5 text-sidebar-foreground/50 hover:text-sidebar-foreground rounded-md transition-colors"
                title="Collapse sidebar"
              >
                <PanelLeftIcon className="size-4" />
              </button>
            )}
          </div>
          {!collapsed && (
            <span className="font-mono text-[0.625rem] uppercase tracking-[0.14em] text-sidebar-foreground/40 mt-1.5">
              {enterpriseName || "Good Day Academy"}
            </span>
          )}
        </div>
      </SidebarHeader>

      <SidebarContent className={cn("px-4", collapsed && "px-2")}>
        {/* Branch chip + selection */}
        <SidebarGroup className={cn("px-0 pt-4", collapsed && "px-0")}>
          {!collapsed && (
            <button
              onClick={() => {
                if (scopeLabel !== "Enterprise") onGoEnterprise?.();
              }}
              title={scopeLabel !== "Enterprise" ? "Back to enterprise" : undefined}
              className="w-full inline-flex items-center gap-2 rounded-full border border-ochre/40 bg-ochre/15 px-3 py-1.5 text-[0.75rem] font-mono text-[#E3B571] hover:border-ochre/60 transition-colors mb-1"
            >
              <span className="size-1.5 rounded-full bg-ochre shrink-0" />
              <span className="truncate">{scopeLabel}</span>
            </button>
          )}

          <button
            onClick={() => {
              setExpandedSelect(!expandedSelect);
              if (collapsed && !isMobile) toggleSidebar();
            }}
            className={cn(
              "w-full flex items-center justify-between py-2 mt-3",
              collapsed && "justify-center"
            )}
            title={collapsed ? "Select" : undefined}
          >
            {!collapsed && (
              <span className={labelClasses}>Select</span>
            )}
            {!collapsed && <ChevronDown
                className={cn(
                  "size-3.5 text-sidebar-foreground/40 transition-transform duration-200",
                  expandedSelect ? "rotate-0" : "-rotate-90"
                )}
              />
            }
            {collapsed && <MapPinned className="size-4 text-sidebar-foreground" />}
          </button>

          {expandedSelect && !collapsed && (
            <SidebarGroupContent>
              <SidebarMenu className="gap-2 mt-2">
                <div className="space-y-2">
                  <div className="space-y-1">
                    <label className="font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-sidebar-foreground/40 ml-0.5 block">
                      Branch
                    </label>
                    <select
                      className="w-full bg-sidebar-accent border-none rounded-md px-2 py-1.5 text-sm text-sidebar-foreground focus:ring-1 focus:ring-ochre outline-none cursor-pointer"
                      value={localSelectedBranchId ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "") {
                          setLocalSelectedBranchId(null);
                          setLocalSelectedDepartmentId(null);
                          onClearBranch?.();
                        } else {
                          const id = Number(val);
                          setLocalSelectedBranchId(id);
                          // clear department when branch changes
                          setLocalSelectedDepartmentId(null);
                          onSelectBranch?.(id);
                        }
                      }}
                    >
                      <option value="" className="bg-sidebar">All Branches</option>
                      {localBranches.map((b) => (
                        <option key={b.id} value={b.id} className="bg-sidebar">
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-mono text-[0.625rem] font-semibold uppercase tracking-wider text-sidebar-foreground/40 ml-0.5 block">
                      Department
                    </label>
                    <select
                      className="w-full bg-sidebar-accent border-none rounded-md px-2 py-1.5 text-sm text-sidebar-foreground focus:ring-1 focus:ring-ochre outline-none cursor-pointer"
                      value={localSelectedDepartmentId ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "") {
                          setLocalSelectedDepartmentId(null);
                          onClearDepartment?.();
                        } else {
                          const id = Number(val);
                          setLocalSelectedDepartmentId(id);
                          onSelectDepartment?.(id);
                        }
                      }}
                    >
                      <option value="" className="bg-sidebar">All Departments</option>
                      {localDepartments.map((d) => (
                        <option key={d.id} value={d.id} className="bg-sidebar">
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </SidebarMenu>
            </SidebarGroupContent>
          )}
        </SidebarGroup>

        {/* Platform Section */}
        <SidebarGroup className={cn("px-0 mt-2", collapsed && "px-0")}>
          <button
            onClick={() => {
              if (collapsed && !isMobile) toggleSidebar();
            }}
            className={cn(
              "w-full flex items-center justify-between py-2",
              collapsed && "justify-center hidden"
            )}
            title={collapsed ? "Platform" : undefined}
          >
            {!collapsed && <span className={labelClasses}>Platform</span>}
          </button>
          <SidebarGroupContent className="mt-1">
            <SidebarMenu className="gap-0.5">
              {navItems.map((item) => (
                <SidebarMenuItem key={item.key}>
                  <button
                    onClick={() => onNav(item.key)}
                    className={cn(
                      "relative w-full flex items-center gap-2.5 px-3 py-2 rounded-[7px] text-[0.84375rem] font-medium transition-colors",
                      item.active
                        ? "bg-white/[0.06] text-white before:absolute before:left-0 before:top-1/2 before:-translate-y-1/2 before:w-[3px] before:h-5 before:rounded-full before:bg-ochre"
                        : "text-sidebar-foreground hover:bg-white/[0.06] hover:text-white",
                      collapsed && "justify-center px-2"
                    )}
                    title={collapsed ? item.label : undefined}
                  >
                    <item.Icon className={cn("size-4 shrink-0", item.active ? "text-ochre" : "opacity-75")} />
                    {!collapsed && <span>{item.label}</span>}
                  </button>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {/* Staff Section — admin only */}
        {isAdmin && (
        <SidebarGroup className={cn("px-0 mt-2", collapsed && "px-0")}>
          <button
            onClick={() => {
              setExpandedEmployees(!expandedEmployees);
              if (collapsed && !isMobile) toggleSidebar();
            }}
            className={cn(
              "w-full flex items-center justify-between py-2",
              collapsed && "justify-center"
            )}
            title={collapsed ? "Staff" : undefined}
          >
            {!collapsed && <span className={labelClasses}>Staff</span>}
            {!collapsed && (
              <ChevronDown
                className={cn(
                  "size-3.5 text-sidebar-foreground/40 transition-transform duration-200",
                  expandedEmployees ? "rotate-0" : "-rotate-90"
                )}
              />
            )}
            {collapsed && <Users className="size-4 text-sidebar-foreground" />}
          </button>
          {expandedEmployees && !collapsed && (
            <SidebarGroupContent className="mt-1">
              <SidebarMenu className="gap-0">
                {displayedEmployees.map((employee, index) => (
                  <SidebarMenuItem key={employee.id}>
                    <button
                      onClick={() => {
                        router.push(`/staff/${employee.id}`);
                        onSelectEmployee?.(employee.id);
                        closeMobileNav();
                      }}
                      className="w-full flex items-center gap-2.5 px-1.5 py-1.5 text-[0.8125rem] rounded-md hover:bg-white/[0.06] transition-colors text-sidebar-foreground hover:text-white"
                    >
                      <span
                        className="flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-[0.625rem] font-semibold text-white"
                        style={{ background: AVATAR_COLORS[index % AVATAR_COLORS.length] }}
                      >
                        {initials(employee.name) || employee.name.charAt(0).toUpperCase()}
                      </span>
                      <span className="truncate">{employee.name}</span>
                      {employee.is_admin && (
                        <span className="ml-auto text-[0.625rem] font-mono text-ochre whitespace-nowrap">(Admin)</span>
                      )}
                    </button>
                  </SidebarMenuItem>
                ))}
                {localEmployees.length === 0 && (
                  <p className="px-3 py-1.5 text-sm text-sidebar-foreground/40">No employees</p>
                )}
                {totalEmployeeCount > 30 && (
                  <button
                    onClick={() => {
                      onViewStaff?.();
                      closeMobileNav();
                    }}
                    className="w-full flex items-center gap-1 px-1.5 py-2 text-[0.6875rem] font-mono font-semibold uppercase tracking-wider text-ochre rounded-md hover:bg-white/[0.06] transition-colors"
                  >
                    Show all {totalEmployeeCount} staff <ChevronRight className="size-3" />
                  </button>
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          )}
        </SidebarGroup>
        )}
      </SidebarContent>
    </Sidebar>
  );
}
