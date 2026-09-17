from rest_framework import serializers

from .models import EmployeeTransaction


class EmployeeTransactionSerializer(serializers.ModelSerializer):
    date_ad = serializers.SerializerMethodField()
    date_bs = serializers.SerializerMethodField()
    employee = serializers.SerializerMethodField()
    branch = serializers.SerializerMethodField()
    department = serializers.SerializerMethodField()
    running_balance = serializers.SerializerMethodField()
    leave_request = serializers.SerializerMethodField()

    class Meta:
        model = EmployeeTransaction
        fields = [
            'id',
            'employee',
            'amount',
            'date',
            'date_ad',
            'date_bs',
            'desc',
            'daily_salary',
            'monthly_salary',
            'leave_request',
            'branch',
            'department',
            'running_balance',
        ]

    def get_date_ad(self, obj):
        return str(obj.date)

    def get_date_bs(self, obj):
        try:
            from attendance.date_utils import ad_to_bs, format_bs_date

            y, m, d = ad_to_bs(obj.date)
            return format_bs_date(y, m, d)
        except Exception:
            return None

    def get_employee(self, obj):
        return {
            'id': obj.employee_id,
            'name': obj.employee.name,
            'employee_code': obj.employee.employee_code,
            'due': obj.employee.due,
        }

    def get_branch(self, obj):
        if obj.branch_id is None:
            return None
        return {'id': obj.branch_id, 'name': obj.branch.name}

    def get_department(self, obj):
        if obj.department_id is None:
            return None
        return {'id': obj.department_id, 'name': obj.department.name}

    def get_running_balance(self, obj):
        balances = self.context.get('running_balances') or {}
        return balances.get(obj.id)

    def get_leave_request(self, obj):
        if not obj.leave_request_id:
            return None
        lr = obj.leave_request
        return {
            'id': lr.id,
            'leave_type': lr.leave_type.name if lr.leave_type_id else None,
            'days': lr.days,
            'status': lr.status,
        }
