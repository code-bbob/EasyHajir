'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, type EnterpriseHierarchyItem } from '@/lib/api-client';
import { useAuth } from '@/lib/hooks/useAuth';
import { AddDepartmentModal } from '@/components/AddDepartmentModal';
import { DateFormatPreferences } from '@/components/DateFormatPreferences';
import { HolidayManager } from '@/components/HolidayManager';
import { LeaveTypeManager, type LeaveType } from '@/components/LeaveTypeManager';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Building2, CalendarDays, Settings2 } from 'lucide-react';

export default function SettingsPage() {
  const router = useRouter();
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const [hierarchy, setHierarchy] = useState<EnterpriseHierarchyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAddDept, setShowAddDept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingDeptId, setEditingDeptId] = useState<number | null>(null);
  const [deptForm, setDeptForm] = useState<Record<string, any>>({});
  const [activeTab, setActiveTab] = useState('departments');
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    } else if (!authLoading && isAuthenticated && !user?.is_admin) {
      router.push('/employee-dashboard');
    }
  }, [authLoading, isAuthenticated, user, router]);

  useEffect(() => {
    if (isAuthenticated && user?.is_admin) loadData();
  }, [isAuthenticated, user]);

  const loadLeaveTypes = useCallback(async () => {
    try {
      const types = await apiClient.leave.types();
      setLeaveTypes(types.leave_types || []);
    } catch (err) {
      console.error('Failed to load leave types', err);
    }
  }, []);

  useEffect(() => {
    loadLeaveTypes();
  }, [loadLeaveTypes]);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const h = await apiClient.enterprise.hierarchy();
      setHierarchy(h.enterprises || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const userEnterprise = hierarchy.length > 0 ? hierarchy[0] : null;

  const handleDeptEdit = (department: any) => {
    setEditingDeptId(department.id);

    setDeptForm({
      name: department.name,
      arrival_time: department.arrival_time?.slice(0, 5) || '',
      departure_time: department.departure_time?.slice(0, 5) || '',
    });
  };

  const handleDeptSave = async (departmentId: number) => {
    try {
      await apiClient.enterprise.updateDepartment(departmentId, {
        name: deptForm.name,
        arrival_time: deptForm.arrival_time?.slice(0, 5) || null,
        departure_time: deptForm.departure_time?.slice(0, 5) || null,
      });

      setEditingDeptId(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeptDelete = async (departmentId: number) => {
    if (!confirm('Delete this department? This cannot be undone.')) return;
    try {
      await apiClient.enterprise.deleteDepartment(departmentId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your enterprise&apos;s departments, working days, and preferences.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="mb-6 flex w-full items-center justify-start gap-1 overflow-x-auto rounded-xl border bg-muted/50 p-1 sm:w-fit">
          <TabsTrigger value="departments" className="gap-1.5 rounded-lg px-4 py-1.5">
            <Building2 className="size-4" />
            Departments
          </TabsTrigger>
          <TabsTrigger value="holidays" className="gap-1.5 rounded-lg px-4 py-1.5">
            <CalendarDays className="size-4" />
            Working Days &amp; Holidays
          </TabsTrigger>
          <TabsTrigger value="preferences" className="gap-1.5 rounded-lg px-4 py-1.5">
            <CalendarDays className="size-4" />
            Preferences
          </TabsTrigger>
          <TabsTrigger value="leave-types" className="gap-1.5 rounded-lg px-4 py-1.5">
            <Settings2 className="size-4" />
            Leave Types
          </TabsTrigger>
        </TabsList>

        <TabsContent value="departments" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">Departments</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Organize staff into departments with their own working hours.
              </p>
            </div>
            <Button onClick={() => setShowAddDept(true)} variant="outline">Add Department</Button>
          </div>

          {loading && (
            <div className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">Loading departments...</div>
          )}
          {!loading && (!userEnterprise || (userEnterprise.departments || []).length === 0) && (
            <div className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">No departments found.</div>
          )}

          <div className="space-y-3">
            {(userEnterprise?.departments || []).map((dept) => (
              <Card key={dept.id} className="border-border/60">
                <CardContent className="p-4 flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-base truncate">
                      {dept.name}
                    </div>
                    {editingDeptId === dept.id ? (
                      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        <div className='flex flex-col'>
                          <label>Department Name:</label>
                        <input
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                          value={deptForm.name}
                          onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                          placeholder="Department name"
                        />
                        </div>
                        <div className='flex flex-col'>
                          <label>Arrival Time:</label>
                        <input
                          type="time"
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                          value={deptForm.arrival_time || ''}
                          onChange={(e) => setDeptForm({ ...deptForm, arrival_time: e.target.value })}
                        />
                        </div>
                        <div className='flex flex-col'>
                          <label>Departure Time:</label>
                        <input
                          type="time"
                          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                          value={deptForm.departure_time || ''}
                          onChange={(e) => setDeptForm({ ...deptForm, departure_time: e.target.value })}
                        />
                        </div>
                        </div>
                    ) : (
                      <div className="text-sm text-muted-foreground mt-1">
                        Arrival: {(dept as any).arrival_time || '09:00'} — Departure: {(dept as any).departure_time || '18:00'}
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2 shrink-0">
                    {editingDeptId === dept.id ? (
                      <>
                        <Button size="sm" onClick={() => handleDeptSave(dept.id)}>Save</Button>
                        <Button size="sm" variant="outline" onClick={() => setEditingDeptId(null)}>Cancel</Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => handleDeptEdit(dept)}>Edit</Button>
                        <Button size="sm" variant="destructive" onClick={() => handleDeptDelete(dept.id)}>Delete</Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="holidays" className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Working Days &amp; Holidays</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Configure which days count as working days and manage holidays.
            </p>
          </div>
          <HolidayManager />
        </TabsContent>

        <TabsContent value="preferences" className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Preferences</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Configure enterprise-wide date formatting preferences.
            </p>
          </div>
          <DateFormatPreferences />
        </TabsContent>

        <TabsContent value="leave-types" className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Leave Types</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Define the leave categories available to employees — sick, annual, maternity, etc.
            </p>
          </div>
          <LeaveTypeManager leaveTypes={leaveTypes} onUpdate={loadLeaveTypes} />
        </TabsContent>
      </Tabs>

      <AddDepartmentModal isOpen={showAddDept} onClose={() => setShowAddDept(false)} onSuccess={() => { setShowAddDept(false); loadData(); }} />
    </div>
  );
}
