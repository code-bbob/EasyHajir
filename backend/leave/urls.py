from django.urls import path

from .views import (
    AdminLeaveBalanceAdjustAPIView,
    AdminLeaveBalanceBulkAdjustAPIView,
    AdminLeaveBalanceListAPIView,
    AdminLeaveRequestListAPIView,
    LeaveRequestActionAPIView,
    LeaveRequestCreateAPIView,
    LeaveTypeCreateAPIView,
    LeaveTypeDetailAPIView,
    LeaveTypeListAPIView,
)

app_name = 'leave'

urlpatterns = [
    path('api/leave/types/', LeaveTypeListAPIView.as_view(), name='leave_types'),
    path('api/leave/types/create/', LeaveTypeCreateAPIView.as_view(), name='leave_type_create'),
    path('api/leave/types/<int:leave_type_id>/', LeaveTypeDetailAPIView.as_view(), name='leave_type_detail'),

    path('api/leave/requests/', LeaveRequestCreateAPIView.as_view(), name='leave_request_create'),
    path('api/leave/requests/admin/', AdminLeaveRequestListAPIView.as_view(), name='admin_leave_requests'),
    path('api/leave/requests/<int:request_id>/action/', LeaveRequestActionAPIView.as_view(), name='leave_request_action'),

    path('api/leave/balances/admin/', AdminLeaveBalanceListAPIView.as_view(), name='admin_leave_balances'),
    path('api/leave/balances/adjust/', AdminLeaveBalanceAdjustAPIView.as_view(), name='admin_leave_balance_adjust'),
    path('api/leave/balances/bulk-adjust/', AdminLeaveBalanceBulkAdjustAPIView.as_view(), name='admin_leave_balance_bulk_adjust'),
]
