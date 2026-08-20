from django.contrib import admin

from .models import LeaveBalance, LeaveRequest, LeaveType


@admin.register(LeaveType)
class LeaveTypeAdmin(admin.ModelAdmin):
    list_display = ['name', 'code', 'enterprise', 'default_days', 'is_paid', 'active']
    list_filter = ['active', 'is_paid', 'enterprise']
    search_fields = ['name', 'code']


@admin.register(LeaveBalance)
class LeaveBalanceAdmin(admin.ModelAdmin):
    list_display = ['employee', 'leave_type', 'year', 'allocated_days', 'used_days']
    list_filter = ['year', 'enterprise', 'leave_type']
    search_fields = ['employee__name', 'employee__employee_code']


@admin.register(LeaveRequest)
class LeaveRequestAdmin(admin.ModelAdmin):
    list_display = ['employee', 'leave_type', 'start_date', 'end_date', 'days', 'status', 'created_at']
    list_filter = ['status', 'enterprise', 'leave_type', 'leave_duration']
    search_fields = ['employee__name', 'employee__employee_code']
