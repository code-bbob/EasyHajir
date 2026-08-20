from rest_framework import serializers

from enterprise.models import Employee
from enterprise.serializers import BranchSummarySerializer, DepartmentSummarySerializer

from .models import LeaveBalance, LeaveRequest, LeaveType
from .services import (
    LeaveError,
    compute_leave_days,
    get_or_create_balance,
    overlapping_request,
    parse_leave_date,
)


class LeaveTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = LeaveType
        fields = [
            'id', 'name', 'code', 'description', 'default_days',
            'is_paid', 'max_consecutive_days', 'active', 'created_at',
        ]


class LeaveTypeWriteSerializer(serializers.ModelSerializer):
    class Meta:
        model = LeaveType
        fields = [
            'name', 'code', 'description', 'default_days',
            'is_paid', 'max_consecutive_days', 'active',
        ]


class LeaveBalanceSerializer(serializers.ModelSerializer):
    employee = serializers.SerializerMethodField()
    leave_type = LeaveTypeSerializer(read_only=True)
    available_days = serializers.FloatField(read_only=True)

    class Meta:
        model = LeaveBalance
        fields = [
            'id', 'employee', 'leave_type', 'year',
            'allocated_days', 'used_days', 'available_days', 'updated_at',
        ]

    def get_employee(self, balance):
        emp = balance.employee
        return {
            'id': emp.id,
            'employee_code': emp.employee_code,
            'name': emp.name,
            'branch': BranchSummarySerializer(emp.branch).data if emp.branch_id else None,
            'department': DepartmentSummarySerializer(emp.department).data if emp.department_id else None,
        }


class LeaveRequestSerializer(serializers.ModelSerializer):
    employee = serializers.SerializerMethodField()
    leave_type = LeaveTypeSerializer(read_only=True)
    approved_by = serializers.SerializerMethodField()
    start_date_bs_display = serializers.CharField(source='start_date_bs', read_only=True)
    end_date_bs_display = serializers.CharField(source='end_date_bs', read_only=True)
    leave_paid_amount = serializers.SerializerMethodField()

    class Meta:
        model = LeaveRequest
        fields = [
            'id', 'employee', 'leave_type', 'start_date', 'start_date_bs',
            'start_date_bs_display', 'end_date', 'end_date_bs', 'end_date_bs_display',
            'leave_duration', 'days', 'reason', 'status', 'approved_by',
            'approved_at', 'rejected_reason', 'leave_paid_amount',
            'created_at', 'updated_at',
        ]

    def get_employee(self, request_obj):
        emp = request_obj.employee
        return {
            'id': emp.id,
            'employee_code': emp.employee_code,
            'name': emp.name,
            'branch': BranchSummarySerializer(emp.branch).data if emp.branch_id else None,
            'department': DepartmentSummarySerializer(emp.department).data if emp.department_id else None,
        }

    def get_approved_by(self, request_obj):
        if not request_obj.approved_by_id:
            return None
        return {
            'id': request_obj.approved_by.id,
            'name': request_obj.approved_by.name,
        }

    def get_leave_paid_amount(self, request_obj):
        if request_obj.status != 'approved' or not request_obj.leave_type.is_paid:
            return None
        txn = getattr(request_obj, '_leave_txn', None)
        if txn is None and hasattr(request_obj, 'transactions'):
            txn = request_obj.transactions.first()
        return txn.amount if txn else None


class LeaveRequestCreateSerializer(serializers.Serializer):
    employee_id = serializers.IntegerField(required=True)
    leave_type_id = serializers.IntegerField(required=True)
    start_date = serializers.CharField(required=True)
    end_date = serializers.CharField(required=False, allow_blank=True)
    leave_duration = serializers.ChoiceField(choices=LeaveRequest.DURATION_CHOICES, default='full')
    reason = serializers.CharField(required=False, allow_blank=True, default='')

    def validate(self, attrs):
        request = self.context['request']
        if getattr(request.user, 'employee', None) and request.user.employee.enterprise_id:
            enterprise = request.user.employee.enterprise
        elif getattr(request.user, 'profile', None) and request.user.profile.enterprise_id:
            enterprise = request.user.profile.enterprise
        else:
            raise serializers.ValidationError('No enterprise is mapped to this user.')

        employee = Employee.objects.filter(id=attrs['employee_id'], enterprise=enterprise).first()
        if employee is None:
            raise serializers.ValidationError({'employee_id': 'Employee not found for your enterprise.'})

        leave_type = LeaveType.objects.filter(id=attrs['leave_type_id'], enterprise=enterprise, active=True).first()
        if leave_type is None:
            raise serializers.ValidationError({'leave_type_id': 'Leave type not found for your enterprise.'})

        start = parse_leave_date(attrs['start_date'])
        end = parse_leave_date(attrs.get('end_date') or attrs['start_date'])
        if start is None or end is None:
            raise serializers.ValidationError({'start_date': 'Invalid date format. Use YYYY-MM-DD.'})
        if end < start:
            raise serializers.ValidationError({'end_date': 'end_date must be on or after start_date.'})

        duration = attrs['leave_duration']
        if duration in ('am', 'pm') and start != end:
            raise serializers.ValidationError({'leave_duration': 'Half-day leave must cover a single day.'})

        if leave_type.max_consecutive_days is not None:
            from .services import working_days_in_range

            consecutive = len(working_days_in_range(employee, start, end))
            if duration in ('am', 'pm'):
                consecutive = 1
            if consecutive > leave_type.max_consecutive_days:
                raise serializers.ValidationError(
                    {'leave_duration': f'Maximum {leave_type.max_consecutive_days} consecutive day(s) allowed for {leave_type.name}.'}
                )

        if not employee.enterprise_id:
            raise serializers.ValidationError('Employee has no enterprise.')

        attrs['employee'] = employee
        attrs['enterprise'] = enterprise
        attrs['leave_type'] = leave_type
        attrs['start_date'] = start
        attrs['end_date'] = end
        attrs['days'] = compute_leave_days(employee, start, end, duration)
        return attrs

    def create(self, validated_data):
        employee = validated_data.pop('employee')
        enterprise = validated_data.pop('enterprise')
        leave_type = validated_data.pop('leave_type')

        overlap = overlapping_request(employee, validated_data['start_date'], validated_data['end_date'])
        if overlap is not None:
            raise LeaveError(
                f'Overlaps with an existing {overlap.status} request '
                f'({overlap.leave_type.name} {overlap.start_date}..{overlap.end_date}).'
            )

        return LeaveRequest.objects.create(
            employee=employee,
            enterprise=enterprise,
            leave_type=leave_type,
            **validated_data,
        )


class LeaveRequestActionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=['approve', 'reject', 'cancel'])
    reason = serializers.CharField(required=False, allow_blank=True, default='')
