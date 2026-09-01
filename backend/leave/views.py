from datetime import timedelta

from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from enterprise.models import Employee
from enterprise.permissions import IsAdminRole

from .models import LeaveBalance, LeaveRequest, LeaveType
from .serializers import (
    LeaveBalanceSerializer,
    LeaveRequestActionSerializer,
    LeaveRequestCreateSerializer,
    LeaveRequestSerializer,
    LeaveTypeSerializer,
    LeaveTypeWriteSerializer,
)
from .services import (
    LeaveError,
    approve_leave_request,
    balance_year_for,
    cancel_leave_request,
    get_or_create_balance,
    reject_leave_request,
)

MIN_YEAR = 2000
MAX_YEAR = 2100


def _resolve_enterprise(user):
    if getattr(user, 'employee', None) and user.employee.enterprise_id:
        return user.employee.enterprise
    if getattr(user, 'profile', None) and user.profile.enterprise_id:
        return user.profile.enterprise
    return None


def _parse_year(value, default):
    try:
        year = int(value) if value not in (None, '') else default
    except (TypeError, ValueError):
        return None
    return year if MIN_YEAR <= year <= MAX_YEAR else None


class LeaveTypeListAPIView(APIView):
    """List leave types for the enterprise (admin only)."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)
        types = LeaveType.objects.filter(enterprise=enterprise)
        return Response({'leave_types': LeaveTypeSerializer(types, many=True).data})


class LeaveTypeCreateAPIView(APIView):
    """Create a leave type (admin only)."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)
        serializer = LeaveTypeWriteSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=400)
        obj = serializer.save(enterprise=enterprise)
        return Response({'leave_type': LeaveTypeSerializer(obj).data}, status=201)


class LeaveTypeDetailAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def _get(self, request, leave_type_id):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return None, Response({'error': 'No enterprise is mapped to this user'}, status=403)
        obj = LeaveType.objects.filter(id=leave_type_id, enterprise=enterprise).first()
        if obj is None:
            return None, Response({'error': 'Leave type not found'}, status=404)
        return obj, None

    def put(self, request, leave_type_id):
        obj, error = self._get(request, leave_type_id)
        if error:
            return error
        serializer = LeaveTypeWriteSerializer(obj, data=request.data, partial=True)
        if not serializer.is_valid():
            return Response(serializer.errors, status=400)
        obj = serializer.save()
        return Response({'leave_type': LeaveTypeSerializer(obj).data})

    def delete(self, request, leave_type_id):
        obj, error = self._get(request, leave_type_id)
        if error:
            return error
        obj.delete()
        return Response({'message': 'Leave type deleted'})


class LeaveRequestCreateAPIView(APIView):
    """Admin creates a leave request on behalf of an employee."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        serializer = LeaveRequestCreateSerializer(data=request.data, context={'request': request})
        if not serializer.is_valid():
            return Response(serializer.errors, status=400)
        try:
            obj = serializer.save()
        except LeaveError as exc:
            return Response({'error': str(exc)}, status=400)
        return Response(
            {'request': LeaveRequestSerializer(obj).data, 'message': 'Leave request created'},
            status=201,
        )


class AdminLeaveRequestListAPIView(APIView):
    """Admin view of all leave requests for the enterprise."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        qs = LeaveRequest.objects.filter(enterprise=enterprise).select_related(
            'employee', 'leave_type', 'approved_by'
        ).prefetch_related('transactions').order_by('-created_at')

        status_filter = request.query_params.get('status')
        if status_filter:
            qs = qs.filter(status=status_filter)

        employee_id = request.query_params.get('employee_id')
        if employee_id:
            qs = qs.filter(employee_id=employee_id)

        leave_type_id = request.query_params.get('leave_type_id')
        if leave_type_id:
            qs = qs.filter(leave_type_id=leave_type_id)

        year = _parse_year(request.query_params.get('year'), None)
        if year is not None:
            qs = qs.filter(start_date__year=year)

        return Response({'requests': LeaveRequestSerializer(qs, many=True).data})


class LeaveRequestActionAPIView(APIView):
    """Admin approve/reject/cancel a leave request."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request, request_id):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        req = LeaveRequest.objects.filter(id=request_id, enterprise=enterprise).select_related(
            'employee', 'leave_type'
        ).first()
        if req is None:
            return Response({'error': 'Leave request not found'}, status=404)

        serializer = LeaveRequestActionSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=400)

        actor = getattr(request.user, 'employee', None)
        action = serializer.validated_data['action']
        try:
            if action == 'approve':
                approve_leave_request(req, actor)
            elif action == 'reject':
                reject_leave_request(req, actor, serializer.validated_data.get('reason', ''))
            else:
                cancel_leave_request(req)
        except LeaveError as exc:
            return Response({'error': str(exc)}, status=400)

        return Response({'request': LeaveRequestSerializer(req).data})


class AdminLeaveBalanceListAPIView(APIView):
    permission_classes = [IsAuthenticated, IsAdminRole]

    def get(self, request):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        qs = LeaveBalance.objects.filter(enterprise=enterprise).select_related(
            'employee', 'leave_type'
        ).order_by('employee__name', 'leave_type__name')

        employee_id = request.query_params.get('employee_id')
        if employee_id:
            qs = qs.filter(employee_id=employee_id)
        leave_type_id = request.query_params.get('leave_type_id')
        if leave_type_id:
            qs = qs.filter(leave_type_id=leave_type_id)
        year = _parse_year(request.query_params.get('year'), timezone.localdate().year)
        if year is None:
            return Response({'error': 'Invalid year'}, status=400)
        qs = qs.filter(year=year)

        return Response({'balances': LeaveBalanceSerializer(qs, many=True).data})


class AdminLeaveBalanceAdjustAPIView(APIView):
    """Admin creates/updates a balance row (set allocated days for a year)."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        employee_id = request.data.get('employee_id')
        leave_type_id = request.data.get('leave_type_id')
        year = _parse_year(request.data.get('year'), None)
        allocated_raw = request.data.get('allocated_days')

        try:
            allocated = float(allocated_raw)
        except (TypeError, ValueError):
            return Response({'error': 'allocated_days must be a number'}, status=400)
        if allocated < 0:
            return Response({'error': 'allocated_days cannot be negative'}, status=400)
        if year is None:
            return Response({'error': 'Invalid year'}, status=400)

        employee = Employee.objects.filter(id=employee_id, enterprise=enterprise).first()
        if employee is None:
            return Response({'error': 'Employee not found for your enterprise'}, status=404)
        leave_type = LeaveType.objects.filter(id=leave_type_id, enterprise=enterprise).first()
        if leave_type is None:
            return Response({'error': 'Leave type not found for your enterprise'}, status=404)

        balance, _ = LeaveBalance.objects.get_or_create(
            employee=employee,
            leave_type=leave_type,
            year=year,
            defaults={'enterprise': enterprise, 'allocated_days': allocated},
        )
        balance.allocated_days = allocated
        balance.save(update_fields=['allocated_days', 'updated_at'])

        return Response({'balance': LeaveBalanceSerializer(balance).data})


class AdminLeaveBalanceBulkAdjustAPIView(APIView):
    """Bulk allocate leave days to multiple employees at once."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request):
        enterprise = _resolve_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise is mapped to this user'}, status=403)

        employee_ids = request.data.get('employee_ids', [])
        leave_type_id = request.data.get('leave_type_id')
        year = _parse_year(request.data.get('year'), None)
        allocated_raw = request.data.get('allocated_days')

        if not isinstance(employee_ids, list) or len(employee_ids) == 0:
            return Response({'error': 'employee_ids must be a non-empty list'}, status=400)

        try:
            allocated = float(allocated_raw)
        except (TypeError, ValueError):
            return Response({'error': 'allocated_days must be a number'}, status=400)
        if allocated < 0:
            return Response({'error': 'allocated_days cannot be negative'}, status=400)
        if year is None:
            return Response({'error': 'Invalid year'}, status=400)

        leave_type = LeaveType.objects.filter(id=leave_type_id, enterprise=enterprise).first()
        if leave_type is None:
            return Response({'error': 'Leave type not found for your enterprise'}, status=404)

        employees = Employee.objects.filter(id__in=employee_ids, enterprise=enterprise)
        if not employees.exists():
            return Response({'error': 'No matching employees found for your enterprise'}, status=404)

        created = 0
        updated = 0
        balances = []
        for employee in employees:
            balance, is_new = LeaveBalance.objects.get_or_create(
                employee=employee,
                leave_type=leave_type,
                year=year,
                defaults={'enterprise': enterprise, 'allocated_days': allocated},
            )
            if not is_new:
                balance.allocated_days = allocated
                balance.save(update_fields=['allocated_days', 'updated_at'])
                updated += 1
            else:
                created += 1
            balances.append(balance)

        return Response({
            'message': f'Allocated {allocated} days of {leave_type.name} to {len(balances)} employee(s)',
            'created': created,
            'updated': updated,
            'balances': LeaveBalanceSerializer(balances, many=True).data,
        })
