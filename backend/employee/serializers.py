from rest_framework import serializers


class PayrollTransactionSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    amount = serializers.FloatField()
    date = serializers.DateField()
    date_ad = serializers.SerializerMethodField()
    date_bs = serializers.SerializerMethodField()
    desc = serializers.CharField(allow_blank=True, default='')
    daily_salary = serializers.BooleanField()
    monthly_salary = serializers.BooleanField()
    running_balance = serializers.SerializerMethodField()

    def get_date_ad(self, obj):
        return str(obj.date)

    def get_date_bs(self, obj):
        try:
            from attendance.date_utils import ad_to_bs, format_bs_date
            y, m, d = ad_to_bs(obj.date)
            return format_bs_date(y, m, d)
        except Exception:
            return None

    def get_running_balance(self, obj):
        balances = self.context.get('running_balances') or {}
        return balances.get(obj.id)


class MonthlySummarySerializer(serializers.Serializer):
    month = serializers.CharField()
    total_earned = serializers.FloatField()
    total_paid = serializers.FloatField()
    net = serializers.FloatField()
    transaction_count = serializers.IntegerField()


class PayrollSummarySerializer(serializers.Serializer):
    employee = serializers.SerializerMethodField()
    current_due = serializers.FloatField()
    monthly_summary = MonthlySummarySerializer(many=True)

    def get_employee(self, obj):
        emp = obj
        return {
            'id': emp.id,
            'name': emp.name,
            'employee_code': emp.employee_code,
            'salary_type': emp.salary_type,
            'hourly_rate': emp.hourly_rate,
            'monthly_salary': emp.monthly_salary,
        }


class CurrentDueSerializer(serializers.Serializer):
    employee_id = serializers.IntegerField()
    name = serializers.CharField()
    employee_code = serializers.CharField()
    due = serializers.FloatField()
    salary_type = serializers.CharField()
    hourly_rate = serializers.FloatField(allow_null=True)
    monthly_salary = serializers.FloatField(allow_null=True)
    last_payment_date = serializers.DateField(allow_null=True)
    last_payment_amount = serializers.FloatField(allow_null=True)
