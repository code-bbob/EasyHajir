from django.urls import path

from .views import (
    EmployeeAttendanceMonthlyAPIView,
    EmployeeAttendanceReportAPIView,
    EmployeeLeaveBalancesAPIView,
    EmployeeLeaveRequestsAPIView,
    EmployeeProfileAPIView,
    PayrollCurrentDueAPIView,
    PayrollSummaryAPIView,
    PayrollTransactionsAPIView,
)

app_name = 'employee'

urlpatterns = [
    # Profile
    path('api/profile/', EmployeeProfileAPIView.as_view(), name='employee_profile'),
    # Payroll
    path('api/payroll/summary/', PayrollSummaryAPIView.as_view(), name='payroll_summary'),
    path('api/payroll/transactions/', PayrollTransactionsAPIView.as_view(), name='payroll_transactions'),
    path('api/payroll/current-due/', PayrollCurrentDueAPIView.as_view(), name='payroll_current_due'),
    # Leave
    path('api/leave/balances/', EmployeeLeaveBalancesAPIView.as_view(), name='employee_leave_balances'),
    path('api/leave/requests/', EmployeeLeaveRequestsAPIView.as_view(), name='employee_leave_requests'),
    # Attendance
    path('api/attendance/monthly/', EmployeeAttendanceMonthlyAPIView.as_view(), name='employee_attendance_monthly'),
    path('api/attendance/report/', EmployeeAttendanceReportAPIView.as_view(), name='employee_attendance_report'),
]
