from django.db import transaction
from django.db.models import Sum
from django.http import HttpRequest
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from attendance.views import _parse_date_param, _parse_optional_int, _resolve_user_enterprise
from enterprise.models import Branch, Department, Employee
from enterprise.permissions import IsAdminRole

from .models import EmployeeTransaction
from .serializers import EmployeeTransactionSerializer
from .services import post_monthly_absence_salary_for_enterprise


class DefaultPagination(PageNumberPagination):
    page_size = 30
    page_size_query_param = None
    max_page_size = 30


def _parse_optional_float(value):
    if value in (None, ''):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


class EmployeeTransactionListAPIView(APIView):
    """List employee transactions with a running balance (statement view).

    Query params:
    - employee_id: filter to a single employee (optional)
    - branch_id: filter by branch (optional)
    - department_id: filter by department (optional)
    - start_date / end_date: date range (AD or BS with date_format=bs)
    - page: pagination
    """
    permission_classes = [IsAuthenticated, IsAdminRole]
    pagination_class = DefaultPagination

    def get(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        employee_id = _parse_optional_int(request.query_params.get('employee_id'))
        branch_id = _parse_optional_int(request.query_params.get('branch_id'))
        department_id = _parse_optional_int(request.query_params.get('department_id'))

        if request.query_params.get('employee_id') and employee_id is None:
            return Response({'error': 'Invalid employee_id'}, status=400)
        if request.query_params.get('branch_id') and branch_id is None:
            return Response({'error': 'Invalid branch_id'}, status=400)
        if request.query_params.get('department_id') and department_id is None:
            return Response({'error': 'Invalid department_id'}, status=400)
        if branch_id and not Branch.objects.filter(id=branch_id, enterprise=enterprise).exists():
            return Response({'error': 'Branch not found for your enterprise'}, status=404)
        if department_id and not Department.objects.filter(id=department_id, enterprise=enterprise).exists():
            return Response({'error': 'Department not found for your enterprise'}, status=404)
        if employee_id and not Employee.objects.filter(id=employee_id, enterprise=enterprise).exists():
            return Response({'error': 'Employee not found for your enterprise'}, status=404)

        date_format = request.query_params.get('dateFormat') or request.query_params.get('date_format')
        start_date = _parse_date_param(request.query_params.get('start_date'), date_format=date_format)
        end_date = _parse_date_param(request.query_params.get('end_date'), date_format=date_format)
        if start_date and end_date and start_date > end_date:
            return Response({'error': 'start_date must be before or equal to end_date'}, status=400)

        qs = (
            EmployeeTransaction.objects
            .filter(enterprise=enterprise)
            .select_related('employee', 'branch', 'department')
        )
        if employee_id:
            qs = qs.filter(employee_id=employee_id)
        if branch_id:
            qs = qs.filter(branch_id=branch_id)
        if department_id:
            qs = qs.filter(department_id=department_id)
        if start_date:
            qs = qs.filter(date__gte=start_date)
        if end_date:
            qs = qs.filter(date__lte=end_date)

        rows = list(qs.order_by('date', 'id'))

        employee_ids = {row.employee_id for row in rows}

        # Opening balances: cumulative amount posted before the range start,
        # so the running balance stays continuous even with a date filter.
        openings = {}
        if start_date and employee_ids:
            openings = dict(
                EmployeeTransaction.objects
                .filter(employee_id__in=employee_ids, date__lt=start_date)
                .values('employee_id')
                .annotate(total=Sum('amount'))
                .values_list('employee_id', 'total')
            )

        running = {}
        running_balances = {}
        for row in rows:
            base = running.get(row.employee_id, openings.get(row.employee_id, 0) or 0)
            running[row.employee_id] = base + (row.amount or 0)
            running_balances[row.id] = round(running[row.employee_id], 2)

        serializer = EmployeeTransactionSerializer(
            rows,
            many=True,
            context={'running_balances': running_balances},
        )

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(serializer.data, request, view=self)

        total_amount = round(sum((row.amount or 0) for row in rows), 2)
        opening_total = round(sum(openings.values() or [0]), 2)

        response_data = {
            'employee': None,
            'start_date': str(start_date) if start_date else None,
            'end_date': str(end_date) if end_date else None,
            'requested_date_format': str(date_format).lower() if date_format else None,
            'summary': {
                'opening_balance': opening_total,
                'total_amount': total_amount,
                'closing_balance': round(opening_total + total_amount, 2),
                'transaction_count': len(rows),
                'employee_count': len(employee_ids),
            },
            'transactions': page,
            'count': paginator.page.paginator.count,
            'next': paginator.get_next_link(),
            'previous': paginator.get_previous_link(),
        }

        if employee_id:
            employee = Employee.objects.filter(id=employee_id, enterprise=enterprise).first()
            if employee:
                response_data['employee'] = {
                    'id': employee.id,
                    'name': employee.name,
                    'employee_code': employee.employee_code,
                    'due': employee.due,
                    'salary_type': employee.salary_type,
                    'hourly_rate': employee.hourly_rate,
                    'monthly_salary': employee.monthly_salary,
                }

        return Response(response_data)

    def post(self, request: HttpRequest):
        """Manually post a transaction (e.g. salary paid, advance paid, bonus).

        Positive amounts increase the employee's due; negative amounts decrease
        it (payments made). The employee's due is adjusted immediately and the
        serialized transaction is returned.
        """
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        employee_id = _parse_optional_int(request.data.get('employee_id'))
        if employee_id is None:
            return Response({'error': 'employee_id is required'}, status=400)

        employee = Employee.objects.filter(id=employee_id, enterprise=enterprise).first()
        if employee is None:
            return Response({'error': 'Employee not found for your enterprise'}, status=404)

        amount = _parse_optional_float(request.data.get('amount'))
        if amount is None:
            return Response({'error': 'amount is required and must be a number'}, status=400)
        if amount == 0:
            return Response({'error': 'amount cannot be zero'}, status=400)

        date_format = request.data.get('date_format') or request.data.get('dateFormat')
        txn_date = _parse_date_param(request.data.get('date'), date_format=date_format)
        if txn_date is None:
            return Response(
                {'error': 'Invalid date. Expected YYYY-MM-DD' + (' in BS' if date_format == 'bs' else '')},
                status=400,
            )

        desc = (request.data.get('desc') or '').strip()

        with transaction.atomic():
            txn = EmployeeTransaction.objects.create(
                employee=employee,
                amount=round(amount, 2),
                date=txn_date,
                desc=desc or None,
                enterprise=employee.enterprise,
                branch=employee.branch,
                department=employee.department,
            )
            employee.due = round((employee.due or 0) + txn.amount, 2)
            employee.save(update_fields=['due'])

        serializer = EmployeeTransactionSerializer(txn)
        return Response(serializer.data, status=201)


class EmployeeTransactionDetailAPIView(APIView):
    """Delete a transaction, restoring the employee's due accordingly."""
    permission_classes = [IsAuthenticated, IsAdminRole]

    def delete(self, request: HttpRequest, transaction_id: int):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        txn = EmployeeTransaction.objects.filter(id=transaction_id, enterprise=enterprise).first()
        if txn is None:
            return Response({'error': 'Transaction not found for your enterprise'}, status=404)

        employee = txn.employee
        txn.delete()
        employee.refresh_from_db()

        return Response({
            'message': 'Transaction deleted',
            'due': employee.due,
            'employee_id': employee.id,
        })


class MonthlySalaryPostAPIView(APIView):
    """Post monthly absence deductions for an enterprise (or one employee).

    POST body: { year, month, employee_id?, date_format? }
    Re-runnable: previous deduction for the same employee+month is replaced.
    """
    permission_classes = [IsAuthenticated, IsAdminRole]

    def post(self, request: HttpRequest):
        enterprise = _resolve_user_enterprise(request.user)
        if enterprise is None:
            return Response({'error': 'No enterprise found for this user'}, status=403)

        year = _parse_optional_int(request.data.get('year'))
        month = _parse_optional_int(request.data.get('month'))
        employee_id = _parse_optional_int(request.data.get('employee_id'))
        date_format = request.data.get('date_format') or request.data.get('dateFormat') or enterprise.date_format_preference or 'ad'

        if year is None or month is None:
            return Response({'error': 'year and month are required'}, status=400)
        if month < 1 or month > 12:
            return Response({'error': 'month must be between 1 and 12'}, status=400)
        if date_format not in ('ad', 'bs'):
            return Response({'error': 'date_format must be "ad" or "bs"'}, status=400)

        if employee_id is not None and not Employee.objects.filter(id=employee_id, enterprise=enterprise).exists():
            return Response({'error': 'Employee not found for your enterprise'}, status=404)

        summary = post_monthly_absence_salary_for_enterprise(
            enterprise, year, month, date_format=date_format, employee_id=employee_id,
        )
        return Response(summary)

